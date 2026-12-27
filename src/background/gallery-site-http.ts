import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";
import type { GallerySource } from "../shared/gallery-sources";
import type { GelbooruCredentials } from "../shared/gelbooru-session";

export interface GalleryHttp {
  text(url: string, init?: RequestInit): Promise<string>;
  json(url: string, init?: RequestInit): Promise<unknown>;
}

export interface GallerySiteAdapter {
  load(
    source: GallerySource,
    http: GalleryHttp,
  ): Promise<{ title: string; pages: string[] }>;
}

const METADATA_HOSTS = new Set([
  "e-hentai.org",
  "hentaifox.com",
  "nozomi.la",
  "j.gold-usergeneratedcontent.net",
  "danbooru.donmai.us",
  "gelbooru.com",
  "www.zerochan.net",
]);
const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
export const EH_READER_REQUEST_INTERVAL_MS = 2_000;
export const EH_READER_MAX_INTERVAL_MS = 8_000;
export const EH_READER_JITTER_MAX_MS = 500;
export const EH_READER_RECOVERY_STEP_MS = 200;
export const EH_READER_RECOVERY_SUCCESS_BATCH = 100;
const EH_RATE_LIMIT_PEEK_BYTES = 8 * 1024;
const EH_RATE_LIMIT_PATTERN =
  /\b(?:bandwidth (?:limit )?exceeded|could not get dispatch for image|quota exceeded|exceeded your image viewing limits|daily limit exceeded|too many requests|rate limited|opening pages too fast|excessive (?:request rate|pageloads)|ip address has been (?:temporarily )?banned|temporarily banned (?:for|due to))\b/i;
let nextEhReaderRequest = 0;
let currentEhIntervalMs = EH_READER_REQUEST_INTERVAL_MS;
let ehSuccessStreak = 0;

export function getEhentaiPacingState(): {
  intervalMs: number;
  successStreak: number;
} {
  return {
    intervalMs: currentEhIntervalMs,
    successStreak: ehSuccessStreak,
  };
}

export function restoreEhentaiPacingState(state?: {
  intervalMs?: number;
  successStreak?: number;
}): void {
  const interval = state?.intervalMs;
  currentEhIntervalMs =
    typeof interval === "number" && Number.isFinite(interval)
      ? Math.max(
          EH_READER_REQUEST_INTERVAL_MS,
          Math.min(EH_READER_MAX_INTERVAL_MS, Math.round(interval)),
        )
      : EH_READER_REQUEST_INTERVAL_MS;
  const streak = state?.successStreak;
  ehSuccessStreak =
    currentEhIntervalMs > EH_READER_REQUEST_INTERVAL_MS &&
    typeof streak === "number" &&
    Number.isFinite(streak) &&
    streak > 0
      ? Math.min(EH_READER_RECOVERY_SUCCESS_BATCH - 1, Math.floor(streak))
      : 0;
}

export function recordEhentaiRateLimit(): {
  intervalMs: number;
  successStreak: number;
} {
  currentEhIntervalMs = Math.min(
    EH_READER_MAX_INTERVAL_MS,
    Math.max(EH_READER_REQUEST_INTERVAL_MS, currentEhIntervalMs * 2),
  );
  ehSuccessStreak = 0;
  return getEhentaiPacingState();
}

export function recordEhentaiSuccess(): {
  intervalMs: number;
  successStreak: number;
} {
  if (currentEhIntervalMs <= EH_READER_REQUEST_INTERVAL_MS) {
    ehSuccessStreak = 0;
    return getEhentaiPacingState();
  }
  ehSuccessStreak += 1;
  if (ehSuccessStreak >= EH_READER_RECOVERY_SUCCESS_BATCH) {
    ehSuccessStreak = 0;
    currentEhIntervalMs = Math.max(
      EH_READER_REQUEST_INTERVAL_MS,
      currentEhIntervalMs - EH_READER_RECOVERY_STEP_MS,
    );
  }
  return getEhentaiPacingState();
}

function nextEhSlotDelayMs(): number {
  const jitter = Math.min(
    EH_READER_JITTER_MAX_MS,
    Math.max(0, Math.floor(Math.random() * (EH_READER_JITTER_MAX_MS + 1))),
  );
  return currentEhIntervalMs + jitter;
}

export function isEhentaiRateLimitText(raw: string): boolean {
  const text = raw
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ");
  return EH_RATE_LIMIT_PATTERN.test(text);
}

export function parseEhentaiBanDurationMs(raw: string): number | undefined {
  const text = raw
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ");
  const clause =
    /\bban\s+expires\s+in\s+([^.!?\n;]{1,120})/i.exec(text)?.[1] ??
    (EH_RATE_LIMIT_PATTERN.test(text)
      ? /\bexpires\s+in\s+([^.!?\n;]{1,120})/i.exec(text)?.[1]
      : undefined);
  if (!clause) return undefined;
  let totalMs = 0;
  let matched = false;
  for (const part of clause.matchAll(
    /(\d+)\s*(days?|hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/gi,
  )) {
    const amount = Number(part[1]);
    if (!Number.isSafeInteger(amount) || amount < 0) continue;
    const unit = part[2].toLowerCase();
    if (unit.startsWith("day")) totalMs += amount * 86_400_000;
    else if (unit.startsWith("h")) totalMs += amount * 3_600_000;
    else if (unit.startsWith("m")) totalMs += amount * 60_000;
    else if (unit.startsWith("s")) totalMs += amount * 1_000;
    matched = true;
  }
  return matched && totalMs > 0 && Number.isSafeInteger(totalMs)
    ? totalMs
    : undefined;
}

export function parseRetryAfterMs(
  header: string | null,
  now = Date.now(),
): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isSafeInteger(seconds) && seconds > 0
      ? seconds * 1_000
      : undefined;
  }
  const timestamp = Date.parse(trimmed);
  if (!Number.isFinite(timestamp)) return undefined;
  const delta = timestamp - now;
  return delta > 0 && Number.isSafeInteger(Math.ceil(delta))
    ? Math.ceil(delta)
    : undefined;
}

async function peekEhentaiRateLimit(
  response: Response,
): Promise<{ rateLimited: boolean; retryAfterMs?: number }> {
  if (!response.body) return { rateLimited: false };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let snippet = "";
  try {
    while (bytes < EH_RATE_LIMIT_PEEK_BYTES) {
      const part = await reader.read();
      if (part.done) {
        snippet += decoder.decode();
        break;
      }
      const remaining = EH_RATE_LIMIT_PEEK_BYTES - bytes;
      const slice =
        part.value.byteLength > remaining
          ? part.value.subarray(0, remaining)
          : part.value;
      bytes += slice.byteLength;
      snippet += decoder.decode(slice, { stream: true });
      if (bytes >= EH_RATE_LIMIT_PEEK_BYTES) {
        snippet += decoder.decode();
        break;
      }
    }
  } catch {
    return { rateLimited: false };
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (!isEhentaiRateLimitText(snippet)) return { rateLimited: false };
  return {
    rateLimited: true,
    retryAfterMs:
      parseEhentaiBanDurationMs(snippet) ??
      parseRetryAfterMs(response.headers.get("retry-after")),
  };
}

/** Share the E-Hentai HTML request schedule across fetch and reader-tab transports. */
export async function waitForEhentaiRequestSlot(
  signal?: AbortSignal,
): Promise<void> {
  while (!signal?.aborted) {
    // Share a monotonic clock across fetch and reader-tab transports. Wall-clock
    // adjustments must not turn a short throttle wait into a long delay.
    const delay = Math.max(0, nextEhReaderRequest - performance.now());
    if (delay) {
      await new Promise<void>((resolve) => {
        const cleanup = () => signal?.removeEventListener("abort", onAbort);
        const finish = () => {
          cleanup();
          resolve();
        };
        const timer = setTimeout(finish, delay);
        const onAbort = () => {
          clearTimeout(timer);
          finish();
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        if (signal?.aborted) onAbort();
      });
      // Timers may wake late together. Recheck the shared deadline so only one
      // waiter is admitted per interval after a delayed callback.
      continue;
    }

    const dispatchedAt = performance.now();
    if (dispatchedAt < nextEhReaderRequest) continue;
    nextEhReaderRequest = dispatchedAt + nextEhSlotDelayMs();
    return;
  }
}

export function gallerySiteError(
  code: string,
  retryAfterMs?: number,
): Error {
  return Object.assign(
    new Error(code),
    { code },
    retryAfterMs !== undefined &&
      Number.isFinite(retryAfterMs) &&
      retryAfterMs > 0
      ? { retryAfterMs: Math.ceil(retryAfterMs) }
      : {},
  );
}

export function extractRetryAfterMs(error: unknown): number | undefined {
  if (error === null || typeof error !== "object" || !("retryAfterMs" in error))
    return undefined;
  const value = (error as { retryAfterMs?: unknown }).retryAfterMs;
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.ceil(value)
    : undefined;
}

export function createGalleryHttp(
  fetcher: typeof fetch = fetch,
  readGelbooruCredentials?: () => Promise<GelbooruCredentials | undefined>,
): GalleryHttp {
  async function text(raw: string, init?: RequestInit): Promise<string> {
    const url = new URL(raw);
    if (
      url.protocol !== "https:" ||
      !METADATA_HOSTS.has(url.hostname) ||
      url.port ||
      url.username ||
      url.password ||
      url.hash
    ) {
      throw gallerySiteError("gallery_invalid_metadata");
    }
    if (url.hostname === "e-hentai.org") {
      const gallery = /^\/g\/[1-9]\d{0,9}\/[a-f0-9]{10}\/$/.test(url.pathname);
      const page = /^\/s\/[a-f0-9]{10}\/[1-9]\d{0,9}-[1-9]\d{0,3}$/.test(url.pathname);
      if (
        (init?.method !== undefined && init.method !== "GET") ||
        !(gallery && /^(?:\?p=[1-9]\d{0,3})?$/.test(url.search) ||
          page && /^(?:\?nl=\d{1,10}-\d{1,10})?$/.test(url.search))
      ) {
        throw gallerySiteError("gallery_invalid_metadata");
      }
      await waitForEhentaiRequestSlot(init?.signal ?? undefined);
      init?.signal?.throwIfAborted();
    }
    if (
      url.hostname === "gelbooru.com" &&
      url.pathname === "/index.php" &&
      url.searchParams.get("page") === "dapi" &&
      url.searchParams.get("s") === "post" &&
      url.searchParams.get("q") === "index" &&
      /^[1-9]\d{0,9}$/.test(url.searchParams.get("id") || "")
    ) {
      const credentials = await readGelbooruCredentials?.();
      if (credentials) {
        url.searchParams.set("api_key", credentials.apiKey);
        url.searchParams.set("user_id", credentials.userId);
      }
    }
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const response = await fetcher(url.href, {
      ...init,
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: init?.signal ? AbortSignal.any([timeout, init.signal]) : timeout,
    });
    if (!response.ok) {
      if (
        url.hostname === "e-hentai.org" &&
        (response.status === 403 || response.status === 503)
      ) {
        const rateLimit = await peekEhentaiRateLimit(response);
        if (rateLimit.rateLimited) {
          throw gallerySiteError("gallery_rate_limited", rateLimit.retryAfterMs);
        }
      }
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 404 || response.status === 410)
        throw gallerySiteError("gallery_unavailable");
      if (response.status === 401 || response.status === 403)
        throw gallerySiteError("gallery_access_required");
      if (response.status === 429 || response.status === 509)
        throw gallerySiteError(
          "gallery_rate_limited",
          parseRetryAfterMs(response.headers.get("retry-after")),
        );
      throw gallerySiteError("gallery_request_failed");
    }
    if (Number(response.headers.get("content-length")) > MAX_DOCUMENT_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      throw gallerySiteError("gallery_invalid_metadata");
    }
    if (!response.body) throw gallerySiteError("gallery_invalid_metadata");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let content = "";
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) return content + decoder.decode();
        bytes += part.value.byteLength;
        if (bytes > MAX_DOCUMENT_BYTES) {
          await reader.cancel().catch(() => undefined);
          throw gallerySiteError("gallery_invalid_metadata");
        }
        content += decoder.decode(part.value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
  }
  return {
    text,
    async json(url, init) {
      const body = await text(url, init);
      try {
        return JSON.parse(body) as unknown;
      } catch {
        throw gallerySiteError("gallery_invalid_metadata");
      }
    },
  };
}

// parse5 builds a data-only tree. It does not run scripts or load subresources.
export function htmlElements(html: string): Html.Element[] {
  const elements: Html.Element[] = [];
  const stack: Html.Node[] = [...parse(html).childNodes].reverse();
  while (stack.length) {
    const node = stack.pop()!;
    if ("tagName" in node) elements.push(node);
    if ("childNodes" in node) {
      for (let index = node.childNodes.length - 1; index >= 0; index--) {
        stack.push(node.childNodes[index]);
      }
    }
  }
  return elements;
}

export function attribute(el: Html.Element, name: string): string | undefined {
  return el.attrs.find((attr) => attr.name === name)?.value;
}

export function elementText(el: Html.Element): string {
  const parts: string[] = [];
  const stack: Html.Node[] = [...el.childNodes].reverse();
  while (stack.length) {
    const node = stack.pop()!;
    if ("value" in node) parts.push(node.value);
    if ("childNodes" in node) {
      for (let index = node.childNodes.length - 1; index >= 0; index--) {
        stack.push(node.childNodes[index]);
      }
    }
  }
  return parts.join("");
}
