import {
  galleryReferer,
  isGalleryMediaUrl,
  type GallerySite,
} from "../shared/gallery-sources";

const MESSAGE_TYPE = "QC_GALLERY_TRANSPORT" as const;
const ARCHIVE_MESSAGE_TYPE = "QC_GALLERY_ARCHIVE" as const;
const REQUEST_TIMEOUT_MS = 65_000;
const CLEANUP_TIMEOUT_MS = 5_000;
const ARCHIVE_STAGE_TIMEOUT_MS = 65_000;
const ARCHIVE_PACK_TIMEOUT_MS = 300_000;
const LARGE_ARCHIVE_PACK_TIMEOUT_MS = 15 * 60_000;
export const GALLERY_FETCH_TIMEOUT_MS = 60_000;
const REFERER_RULE_IDS: Record<GallerySite, number> = {
  hitomi: 42_017,
  ehentai: 42_018,
  nhentai: 42_019,
  hentaifox: 42_020,
  nozomi: 42_021,
  danbooru: 42_022,
  gelbooru: 42_023,
  zerochan: 42_024,
};

const IMAGE_URL_PATTERN =
  /^https:\/\/w[12]\.gold-usergeneratedcontent\.net\/\d{1,16}\/\d{1,4}\/[0-9a-f]{64}\.webp$/;

export const MAX_GALLERY_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_WEBP_CHUNKS = 4_096;

export function isSafeGalleryImageUrl(value: unknown): value is string {
  return typeof value === "string" && IMAGE_URL_PATTERN.test(value);
}

function urlOrigin(value: string): string {
  const parsed = new URL(value);
  return `${parsed.protocol}//${parsed.host}`;
}

export function isExtensionBlobUrl(
  value: unknown,
  extensionOrigin: string,
): value is string {
  if (typeof value !== "string") return false;
  try {
    const parsed = new URL(value);
    const normalizedOrigin = urlOrigin(extensionOrigin);
    const prefix = `blob:${normalizedOrigin}/`;
    const token = value.startsWith(prefix) ? value.slice(prefix.length) : "";
    return (
      parsed.protocol === "blob:" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        token,
      )
    );
  } catch {
    return false;
  }
}

export async function readWebpResponse(
  response: Response,
  maxBytes = MAX_GALLERY_IMAGE_BYTES,
): Promise<Blob> {
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`gallery_http_${response.status}`);
  }
  const contentType = response.headers
    .get("content-type")
    ?.split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (contentType !== "image/webp") {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("gallery_invalid_content_type");
  }

  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("gallery_image_too_large");
  }
  if (!response.body) throw new Error("gallery_empty_response");

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error("gallery_image_too_large");
      if (chunks.length < MAX_WEBP_CHUNKS) {
        chunks.push(value);
      } else {
        const combined = new Uint8Array(size);
        let combinedOffset = 0;
        for (const chunk of chunks) {
          combined.set(chunk, combinedOffset);
          combinedOffset += chunk.byteLength;
        }
        combined.set(value, combinedOffset);
        chunks.splice(0, chunks.length, combined);
      }
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error;
  }

  if (size < 12) throw new Error("gallery_invalid_webp");
  const prefix = new Uint8Array(12);
  let offset = 0;
  for (const chunk of chunks) {
    const count = Math.min(chunk.byteLength, 12 - offset);
    prefix.set(chunk.subarray(0, count), offset);
    offset += count;
    if (offset === 12) break;
  }
  if (
    prefix[0] !== 0x52 ||
    prefix[1] !== 0x49 ||
    prefix[2] !== 0x46 ||
    prefix[3] !== 0x46 ||
    prefix[8] !== 0x57 ||
    prefix[9] !== 0x45 ||
    prefix[10] !== 0x42 ||
    prefix[11] !== 0x50
  )
    throw new Error("gallery_invalid_webp");

  return new Blob(
    chunks.map(
      (chunk) =>
        chunk.buffer.slice(
          chunk.byteOffset,
          chunk.byteOffset + chunk.byteLength,
        ) as ArrayBuffer,
    ),
    { type: "image/webp" },
  );
}

export async function fetchGalleryWebp(
  url: string,
  fetcher: (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => Promise<Response> = fetch,
  timeoutMs = GALLERY_FETCH_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<Blob> {
  if (!isSafeGalleryImageUrl(url)) throw new Error("gallery_invalid_image_url");
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const externalCancellation = signal
    ? new Promise<never>((_, reject) => {
        onAbort = () => {
          controller.abort();
          reject(new Error("gallery_request_cancelled"));
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      })
    : undefined;
  try {
    const operations: Array<Promise<Blob>> = [
      (async () => {
        const response = await fetcher(url, {
          credentials: "omit",
          redirect: "error",
          signal: controller.signal,
        });
        return readWebpResponse(response);
      })(),
      new Promise<Blob>((_, reject) => {
        timeout = setTimeout(() => {
          controller.abort();
          reject(new Error("gallery_fetch_timeout"));
        }, timeoutMs);
      }),
    ];
    if (externalCancellation) operations.push(externalCancellation);
    return await Promise.race(operations);
  } finally {
    if (timeout) clearTimeout(timeout);
    if (signal && onAbort) signal.removeEventListener("abort", onAbort);
  }
}

const IMAGE_TYPES = new Set([
  "image/webp",
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/avif",
]);
const MAX_IMAGE_CHUNKS = 4_096;

export async function readGalleryMediaResponse(
  response: Response,
  maxBytes = MAX_GALLERY_IMAGE_BYTES,
): Promise<Blob> {
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`gallery_http_${response.status}`);
  }
  const contentType = response.headers
    .get("content-type")
    ?.split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (!contentType || !IMAGE_TYPES.has(contentType)) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("gallery_invalid_content_type");
  }
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("gallery_image_too_large");
  }
  if (!response.body) throw new Error("gallery_empty_response");

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error("gallery_image_too_large");
      if (chunks.length < MAX_IMAGE_CHUNKS) {
        chunks.push(value);
      } else {
        const combined = new Uint8Array(size);
        let combinedOffset = 0;
        for (const chunk of chunks) {
          combined.set(chunk, combinedOffset);
          combinedOffset += chunk.byteLength;
        }
        combined.set(value, combinedOffset);
        chunks.splice(0, chunks.length, combined);
      }
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (size < 12) throw new Error("gallery_invalid_image");
  const prefix = new Uint8Array(12);
  let offset = 0;
  for (const chunk of chunks) {
    const count = Math.min(chunk.byteLength, 12 - offset);
    prefix.set(chunk.subarray(0, count), offset);
    offset += count;
    if (offset === 12) break;
  }
  const signatureMatches =
    (contentType === "image/webp" &&
      prefix[0] === 0x52 &&
      prefix[1] === 0x49 &&
      prefix[2] === 0x46 &&
      prefix[3] === 0x46 &&
      prefix[8] === 0x57 &&
      prefix[9] === 0x45 &&
      prefix[10] === 0x42 &&
      prefix[11] === 0x50) ||
    (contentType === "image/jpeg" &&
      prefix[0] === 0xff &&
      prefix[1] === 0xd8 &&
      prefix[2] === 0xff) ||
    (contentType === "image/png" &&
      prefix[0] === 0x89 &&
      prefix[1] === 0x50 &&
      prefix[2] === 0x4e &&
      prefix[3] === 0x47 &&
      prefix[4] === 0x0d &&
      prefix[5] === 0x0a &&
      prefix[6] === 0x1a &&
      prefix[7] === 0x0a) ||
    (contentType === "image/gif" &&
      ["GIF87a", "GIF89a"].includes(
        String.fromCharCode(...prefix.subarray(0, 6)),
      )) ||
    (contentType === "image/avif" &&
      String.fromCharCode(...prefix.subarray(4, 8)) === "ftyp" &&
      ["avif", "avis"].includes(
        String.fromCharCode(...prefix.subarray(8, 12)),
      ));
  if (!signatureMatches) throw new Error("gallery_invalid_image");
  return new Blob(
    chunks.map(
      (chunk) =>
        chunk.buffer.slice(
          chunk.byteOffset,
          chunk.byteOffset + chunk.byteLength,
        ) as ArrayBuffer,
    ),
    { type: contentType },
  );
}

export async function fetchGalleryMedia(
  site: GallerySite,
  url: string,
  fetcher: (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => Promise<Response> = fetch,
  timeoutMs = GALLERY_FETCH_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<Blob> {
  if (!isGalleryMediaUrl(site, url))
    throw new Error("gallery_invalid_image_url");
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const externalCancellation = signal
    ? new Promise<never>((_, reject) => {
        onAbort = () => {
          controller.abort();
          reject(new Error("gallery_request_cancelled"));
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      })
    : undefined;
  try {
    const operations: Array<Promise<Blob>> = [
      (async () => {
        const response = await fetcher(url, {
          credentials: "omit",
          redirect: "error",
          signal: controller.signal,
        });
        return readGalleryMediaResponse(response);
      })(),
      new Promise<Blob>((_, reject) => {
        timeout = setTimeout(() => {
          controller.abort();
          reject(new Error("gallery_fetch_timeout"));
        }, timeoutMs);
      }),
    ];
    if (externalCancellation) operations.push(externalCancellation);
    return await Promise.race(operations);
  } catch (error) {
    if (site === "ehentai" && error instanceof TypeError)
      throw new Error("gallery_media_network", { cause: error });
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
    if (signal && onAbort) signal.removeEventListener("abort", onAbort);
  }
}

type PrepareMessage = {
  type: typeof MESSAGE_TYPE;
  action: "prepare";
  requestId: string;
  url: string;
};
type ReleaseMessage = {
  type: typeof MESSAGE_TYPE;
  action: "release";
  requestId: string;
  blobUrl: string;
};
type CancelMessage = {
  type: typeof MESSAGE_TYPE;
  action: "cancel";
  requestId: string;
  url: string;
};
type StatusMessage = {
  type: typeof MESSAGE_TYPE;
  action: "status";
  requestId: string;
};
type IdleNotice = { type: typeof MESSAGE_TYPE; action: "idle" };
type OffscreenReply =
  | { ok: true; blobUrl?: string; idle?: boolean }
  | { ok: false; error: string; idle?: boolean };

export interface GalleryTransport {
  prepare(url: string): Promise<string>;
  release(blobUrl: string): Promise<void>;
  archive: {
    stagePage(input: {
      key: string;
      fingerprint: string;
      total: number;
      index: number;
      hash: string;
      url: string;
      site?: GallerySite;
    }): Promise<{ staged: number; bytes: number }>;
    pack(input: {
      key: string;
      fingerprint: string;
      total: number;
      hashes: string[];
      names: string[];
    }, stagedBytes?: number): Promise<{ url: string; bytes: number }>;
    cleanup(key: string): Promise<void>;
  };
}

export function createGalleryTransport(
  timeouts: { requestMs?: number; cleanupMs?: number } = {},
): GalleryTransport {
  const requestTimeoutMs = timeouts.requestMs ?? REQUEST_TIMEOUT_MS;
  const cleanupTimeoutMs = timeouts.cleanupMs ?? CLEANUP_TIMEOUT_MS;
  // Keep only document creation/idle close exclusive. Network work is per site.
  let lifecycleQueue = Promise.resolve<unknown>(undefined);
  let activeDocumentOperations = 0;
  const runLifecycleExclusive = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = lifecycleQueue.then(operation, operation);
    lifecycleQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
  const siteQueues = new Map<GallerySite, Promise<unknown>>();
  const runForSite = <T>(
    site: GallerySite,
    operation: () => Promise<T>,
  ): Promise<T> => {
    const queue = siteQueues.get(site) || Promise.resolve();
    const result = queue.then(operation, operation);
    siteQueues.set(
      site,
      result.then(
        () => undefined,
        () => undefined,
      ),
    );
    return result;
  };

  const extensionOrigin = urlOrigin(chrome.runtime.getURL("/"));
  const documentUrl = chrome.runtime.getURL("gallery-offscreen.html");

  async function documentExists(): Promise<boolean> {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [documentUrl],
    });
    return contexts.length > 0;
  }

  async function ensureDocument(): Promise<void> {
    if (await documentExists()) return;
    try {
      await chrome.offscreen.createDocument({
        url: "gallery-offscreen.html",
        reasons: ["BLOBS"],
        justification:
          "Fetch a validated gallery image and hold its Blob URL for Chrome downloads.",
      });
    } catch (error) {
      // Another extension context may have completed creation between the query and call.
      if (!(await documentExists())) throw error;
    }
  }

  async function closeDocumentIfIdle(): Promise<void> {
    if (activeDocumentOperations || !(await documentExists())) return;
    const result = await messageOffscreen(
      {
        type: MESSAGE_TYPE,
        action: "status",
        requestId: crypto.randomUUID(),
      },
      cleanupTimeoutMs,
    );
    if (result.ok && result.idle) await chrome.offscreen.closeDocument();
  }

  async function withDocument<T>(operation: () => Promise<T>): Promise<T> {
    await runLifecycleExclusive(async () => {
      await ensureDocument();
      activeDocumentOperations++;
    });
    try {
      return await operation();
    } finally {
      await runLifecycleExclusive(async () => {
        activeDocumentOperations--;
        try {
          await closeDocumentIfIdle();
        } catch (error) {
          // Idle cleanup must not replace the transport/archive result.
          console.error("QueueCat 圖庫 offscreen 閒置回收失敗", error);
        }
      });
    }
  }

  async function messageOffscreen(
    message:
      | PrepareMessage
      | ReleaseMessage
      | CancelMessage
      | StatusMessage
      | Record<string, unknown>,
    timeoutMs = requestTimeoutMs,
  ): Promise<OffscreenReply> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        chrome.runtime.sendMessage(message) as Promise<OffscreenReply>,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error("gallery_transport_timeout")),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  async function updateRefererRule(
    url: string,
    site: GallerySite,
    enabled: boolean,
  ): Promise<void> {
    const ruleId = REFERER_RULE_IDS[site];
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ruleId],
      ...(enabled
        ? {
            addRules: [
              {
                id: ruleId,
                priority: 1,
                action: {
                  type: "modifyHeaders" as const,
                  requestHeaders: [
                    {
                      header: "Referer",
                      operation: "set" as const,
                      value: galleryReferer(site),
                    },
                  ],
                },
                condition: {
                  regexFilter: `^${url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
                  initiatorDomains: [chrome.runtime.id],
                  requestMethods: ["get"],
                  resourceTypes: ["xmlhttprequest"],
                },
              },
            ],
          }
        : {}),
    });
  }

  async function clearRefererRule(
    url: string,
    site: GallerySite,
  ): Promise<void> {
    try {
      await updateRefererRule(url, site, false);
    } catch (firstError) {
      try {
        await updateRefererRule(url, site, false);
      } catch (secondError) {
        throw new AggregateError(
          [firstError, secondError],
          "Could not clear the gallery Referer session rule after one retry",
        );
      }
    }
  }

  async function cancelRequest(url: string, requestId: string): Promise<void> {
    if (!(await documentExists())) return;
    const result = await messageOffscreen(
      { type: MESSAGE_TYPE, action: "cancel", requestId, url },
      cleanupTimeoutMs,
    );
    if (!result.ok) throw new Error(result.error || "gallery_cancel_failed");
  }

  async function archiveMessage<T>(
    action: "stagePage" | "pack" | "cleanup",
    data: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<T> {
    return withDocument(async () => {
      // createDocument may resolve before a larger offscreen bundle registers
      // its listener. Probe with a side-effect-free status request; never retry
      // a staging/packing request merely because its response was ambiguous.
      const deadline = Date.now() + cleanupTimeoutMs;
      for (;;) {
        try {
          const ready = await messageOffscreen(
            {
              type: MESSAGE_TYPE,
              action: "status",
              requestId: crypto.randomUUID(),
            },
            cleanupTimeoutMs,
          );
          if (!ready?.ok) throw new Error("gallery_offscreen_not_ready");
          break;
        } catch (error) {
          if (Date.now() >= deadline) throw error;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      }
      const result = await messageOffscreen(
        { type: ARCHIVE_MESSAGE_TYPE, action, ...data },
        timeoutMs,
      );
      if (!result.ok) throw new Error(result.error || "gallery_archive_failed");
      return result as T;
    });
  }

  async function withArchiveSource<T>(
    site: GallerySite,
    url: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    if (
      site === "hitomi"
        ? !isSafeGalleryImageUrl(url)
        : !isGalleryMediaUrl(site, url)
    )
      throw new Error("gallery_archive_failed");
    let result: T | undefined;
    let operationError: unknown;
    try {
      await updateRefererRule(url, site, true);
      result = await operation();
    } catch (error) {
      operationError = error;
    }
    let cleanupError: unknown;
    try {
      await clearRefererRule(url, site);
    } catch (error) {
      cleanupError = error;
    }
    if (operationError) throw operationError;
    if (cleanupError) throw cleanupError;
    return result!;
  }

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (
      !message ||
      typeof message !== "object" ||
      (message as IdleNotice).type !== MESSAGE_TYPE ||
      (message as IdleNotice).action !== "idle" ||
      sender.id !== chrome.runtime.id ||
      sender.url !== documentUrl
    )
      return false;
    void runLifecycleExclusive(closeDocumentIfIdle).catch((error) =>
      console.error("QueueCat 圖庫 offscreen 閒置回收失敗", error),
    );
    return false;
  });

  return {
    prepare(url: string): Promise<string> {
      return runForSite("hitomi", () => withDocument(async () => {
        if (!isSafeGalleryImageUrl(url))
          throw new Error("gallery_invalid_image_url");
        const requestId = crypto.randomUUID();
        let blobUrl: string | undefined;
        let operationError: unknown;
        try {
          await updateRefererRule(url, "hitomi", true);
          const result = await messageOffscreen({
            type: MESSAGE_TYPE,
            action: "prepare",
            requestId,
            url,
          });
          if (!result.ok)
            throw new Error(result.error || "gallery_transport_failed");
          if (!isExtensionBlobUrl(result.blobUrl, extensionOrigin))
            throw new Error("gallery_invalid_blob_url");
          blobUrl = result.blobUrl;
        } catch (error) {
          operationError = error;
        }

        let ruleCleanupError: unknown;
        try {
          await clearRefererRule(url, "hitomi");
        } catch (error) {
          ruleCleanupError = error;
        }

        if (operationError || ruleCleanupError) {
          try {
            await cancelRequest(url, requestId);
          } catch (cleanupError) {
            console.error("QueueCat 圖庫 Blob request 清理失敗", cleanupError);
          }
          if (operationError) {
            if (ruleCleanupError)
              console.error(
                "QueueCat 圖庫 Referer 規則清理失敗",
                ruleCleanupError,
              );
            throw operationError;
          }
          throw ruleCleanupError;
        }
        return blobUrl!;
      }));
    },

    release(blobUrl: string): Promise<void> {
      if (!isExtensionBlobUrl(blobUrl, extensionOrigin))
        return Promise.resolve();
      return (async () => {
        const acquired = await runLifecycleExclusive(async () => {
          if (!(await documentExists())) return false;
          activeDocumentOperations++;
          return true;
        });
        // A stale Blob URL must not create a new offscreen document just to release it.
        if (!acquired) return;
        try {
          const result = await messageOffscreen(
            {
              type: MESSAGE_TYPE,
              action: "release",
              requestId: crypto.randomUUID(),
              blobUrl,
            },
            cleanupTimeoutMs,
          );
          if (!result.ok)
            throw new Error(result.error || "gallery_release_failed");
        } finally {
          await runLifecycleExclusive(async () => {
            activeDocumentOperations--;
            try {
              await closeDocumentIfIdle();
            } catch (error) {
              console.error("QueueCat 圖庫 offscreen 閒置回收失敗", error);
            }
          });
        }
      })();
    },
    archive: {
      stagePage(input): Promise<{ staged: number; bytes: number }> {
        const site = input.site ?? "hitomi";
        return runForSite(site, () =>
          withArchiveSource(input.site ?? "hitomi", input.url, () =>
            archiveMessage("stagePage", { input }, ARCHIVE_STAGE_TIMEOUT_MS),
          ),
        );
      },
      pack(input, stagedBytes = 0): Promise<{ url: string; bytes: number }> {
        const timeout = stagedBytes > 2 * 1024 ** 3
          ? LARGE_ARCHIVE_PACK_TIMEOUT_MS
          : ARCHIVE_PACK_TIMEOUT_MS;
        return archiveMessage("pack", { input }, timeout);
      },
      cleanup(key): Promise<void> {
        return archiveMessage("cleanup", { key }, cleanupTimeoutMs).then(
          () => undefined,
        );
      },
    },
  };
}
