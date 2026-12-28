import {
  isAutomaticRetryCandidate,
  isRetryableChromeError,
} from "../shared/automatic-retry";
import { canRetryEhentaiReaderInTab } from "../shared/ehentai-reader-retry";
import { activeQueueItems, queueLane, type QueueLane } from "../shared/queue-lanes";
import {
  initialState,
  STORAGE_KEY,
  type AppState,
  type Command,
  type DownloadDelta,
  type DownloadCandidate,
  type GalleryImage,
  type GalleryImageRoute,
  type GalleryManifest,
  type PageObservation,
  type QueueItem,
  type Request,
  type Response,
} from "../shared/types";
import {
  isLanguagePreference,
  normalizeLanguagePreference,
} from "../shared/language";
import {
  isKatfileHost,
  migrateLegacyKatfileSource,
  normalizeSource,
  sourceKey,
} from "../shared/urls";
import {
  EH_READER_MAX_INTERVAL_MS,
  EH_READER_REQUEST_INTERVAL_MS,
  extractRetryAfterMs,
} from "./gallery-site-http";
import { isGalleryMediaUrl, parseGallerySource, type GallerySite } from "../shared/gallery-sources";
import {
  ehentaiArchiveUrl,
  isEhentaiArchiveCandidate,
  isEhentaiArchiveDownload,
  isEhentaiArchivePage,
} from "../shared/ehentai-archive";
import {
  planExtractions,
  extractionError,
  type NativeRequest,
  type NativeReply,
} from "../shared/extraction";

export interface DownloadRecord {
  id: number;
  url: string;
  finalUrl?: string;
  referrer?: string;
  filename?: string;
  mime?: string;
  state: "in_progress" | "interrupted" | "complete";
  bytesReceived: number;
  totalBytes: number;
  paused: boolean;
  canResume: boolean;
  error?: string;
  danger?: string;
  byExtensionId?: string;
  startTime?: string;
}
export interface EnginePorts {
  native?: { request(message: NativeRequest): Promise<NativeReply> };
  storage: {
    get(key: string): Promise<unknown>;
    set(value: Record<string, unknown>): Promise<void>;
  };
  tabs: {
    create(url: string, active?: boolean): Promise<{ id?: number }>;
    get(id: number): Promise<{ id?: number; url?: string }>;
    update(
      id: number,
      props: { active?: boolean; url?: string },
    ): Promise<unknown>;
    send(id: number, message: unknown): Promise<unknown>;
  };
  downloads: {
    download(options: {
      url: string;
      conflictAction: "uniquify";
      filename?: string;
    }): Promise<number>;
    search(query: {
      id?: number;
      state?: "in_progress" | "interrupted";
      startedAfter?: string;
      startedBefore?: string;
    }): Promise<DownloadRecord[]>;
    pause(id: number): Promise<void>;
    resume(id: number): Promise<void>;
    cancel(id: number): Promise<void>;
    show(id: number): Promise<void>;
  };
  gallery?: {
    load(id: string, sourceUrl?: string, signal?: AbortSignal, useTab?: true): Promise<GalleryManifest>;
    imageUrl(image: GalleryImage, sourceUrl?: string): Promise<string>;
    ehentaiImageRoute?(image: GalleryImage, sourceUrl: string, useTab?: true): Promise<GalleryImageRoute>;
    prepare?(url: string): Promise<string>;
    release?(blobUrl: string): Promise<void>;
    pacing?: {
      apply(state?: { intervalMs?: number; successStreak?: number }): void;
      onRateLimit(): { intervalMs: number; successStreak: number };
      onSuccess(): { intervalMs: number; successStreak: number };
    };
    archive?: {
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
  };
  alarms: {
    get?(name: string): Promise<{ scheduledTime: number } | undefined>;
    create(
      name: string,
      info: { when?: number; periodInMinutes?: number },
    ): Promise<void> | void;
    clear(name: string): Promise<void> | void;
  };
  notify(
    title: string,
    message: string,
    notificationId?: string,
    language?: AppState["settings"]["language"],
    gallery?: boolean,
  ): Promise<void>;
  setBadge(
    text: string,
    color: string,
    language?: AppState["settings"]["language"],
  ): Promise<void>;
  getUrl(path: string): string;
  now(): number;
  extensionId: string;
}

const ALARM = "queuecat.tick";
const HANDOFF_WINDOW = 60_000;
const UNKNOWN_GRACE = 15_000;
const HOST_GAP = 30_000;
const isTerminal = (s: QueueItem["status"]) =>
  s === "failed" || s === "complete";
const FREE_ACTION_TIMEOUT = 30_000;
const EXTERNAL_WAIT = "Chrome 正在下載其他 Katfile 檔案，完成後繼續";
const MATCHING_DOWNLOAD =
  "Chrome 已有同名下載，請確認是否為同一筆；不會重新下載。";
const EH_ARCHIVE_WAITING = "請在 E-Hentai 選擇原圖 ZIP 並確認點數。";
const EH_ARCHIVE_AMBIGUOUS = "有多筆可能的 E-Hentai ZIP，請核對這一本的下載。";
const HITOMI_IMAGE_HOSTS = new Set([
  "w1.gold-usergeneratedcontent.net",
  "w2.gold-usergeneratedcontent.net",
]);
const GALLERY_COOLDOWN_BUFFER_MS = 3 * 60_000;
const GALLERY_COOLDOWN_MAX_MS = 24 * 60 * 60_000;
const GALLERY_COOLDOWN_MAX_CONSECUTIVE = 2;

type ManifestResult = { manifest: GalleryManifest } | { error: unknown };

function ehentaiReaderNeedsTab(error: unknown): boolean {
  const code = error !== null && typeof error === "object" && "code" in error
    ? error.code
    : error instanceof Error ? error.message : undefined;
  return code === "gallery_unavailable" ||
    code === "gallery_access_required" ||
    code === "gallery_content_warning";
}

/** All state transitions and Chrome side effects pass through one serialized queue. */
export class QueueEngine {
  private tail: Promise<unknown> = Promise.resolve();
  private pauseEpoch = 0;
  private galleryControlRequested = 0;
  private galleryControlApplied = 0;
  private galleryPreparations = new Set<string>();
  private manifestRequests = new Map<string, AbortController>();
  private state?: AppState;
  private transferSamples = new Map<number, { at: number; bytes: number }>();
  private unknownSince = new Map<string, number>();
  private pumping = false;

  constructor(private readonly p: EnginePorts) {}

  private notify(
    s: AppState,
    title: string,
    message: string,
    id?: string,
    gallery = false,
  ) {
    return this.p.notify(title, message, id, s.settings.language, gallery);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(fn, fn);
    this.tail = result.catch(() => undefined);
    return result;
  }
  private async load(): Promise<AppState> {
    if (!this.state) {
      const raw = await this.p.storage.get(STORAGE_KEY);
      const s = raw as AppState | undefined;
      let migrated = false;
      const next =
        s?.version === 1 && Array.isArray(s.items)
          ? {
              ...s,
              settings: {
                ...initialState().settings,
                ...s.settings,
                language: normalizeLanguagePreference(s.settings?.language),
              },
              items: s.items.map((item) => {
                const sourceUrl = migrateLegacyKatfileSource(item.sourceUrl);
                migrated ||= sourceUrl !== item.sourceUrl;
                return {
                  ...item,
                  sourceUrl,
                  events: Array.isArray(item.events) ? item.events : [],
                };
              }),
            }
          : initialState();
      if (next.activeId !== undefined && !next.activeIds) {
        const legacy = next.items.find((item) => item.id === next.activeId && !isTerminal(item.status));
        next.activeIds = legacy ? { [queueLane(legacy)]: legacy.id } : undefined;
        next.activeId = legacy?.id;
        migrated = true;
      }
      // 先持久化才更新快取；保存失敗時下次載入仍會重試遷移。
      if (migrated) await this.p.storage.set({ [STORAGE_KEY]: next });
      this.state = next;
    }
    return structuredClone(this.state);
  }
  private async save(s: AppState): Promise<void> {
    await this.p.storage.set({ [STORAGE_KEY]: s });
    this.state = structuredClone(s);
    await this.updateBadge(s);
  }
  private active(s: AppState, lane: QueueLane): QueueItem | undefined {
    const id = s.activeIds?.[lane];
    return id === undefined ? undefined : s.items.find((item) => item.id === id);
  }
  private isActive(s: AppState, item: QueueItem): boolean {
    return s.activeIds?.[queueLane(item)] === item.id;
  }
  private activate(s: AppState, item: QueueItem): void {
    s.activeIds ??= {};
    s.activeIds[queueLane(item)] = item.id;
    s.activeId = activeQueueItems(s)[0]?.id;
  }
  private deactivate(s: AppState, item: QueueItem): void {
    if (!s.activeIds || !this.isActive(s, item)) return;
    delete s.activeIds[queueLane(item)];
    s.activeId = activeQueueItems(s)[0]?.id;
    if (s.activeId === undefined) s.activeIds = undefined;
  }
  private pauseLane(s: AppState, lane: QueueLane): void {
    if (!s.pausedLanes?.includes(lane)) s.pausedLanes = [...(s.pausedLanes || []), lane];
  }
  private updateTransferSpeed(d: DownloadRecord): number | undefined {
    const now = this.p.now();
    const sample = this.transferSamples.get(d.id);
    if (d.state === "in_progress") this.transferSamples.set(d.id, { at: now, bytes: d.bytesReceived });
    else this.transferSamples.delete(d.id);
    if (sample && now > sample.at)
      return Math.max(0, ((d.bytesReceived - sample.bytes) * 1000) / (now - sample.at));
    return undefined;
  }
  private forgetExternalTransfer(s: AppState, nextId?: number): void {
    const previousId = s.externalDownloadId;
    if (
      previousId !== undefined &&
      previousId !== nextId &&
      !s.items.some((item) => item.downloadId === previousId)
    )
      this.transferSamples.delete(previousId);
  }
  private async updateBadge(s: AppState): Promise<void> {
    const active = activeQueueItems(s);
    const remaining = s.items.filter(
      (x) => !["complete", "failed"].includes(x.status),
    ).length;
    let text = remaining > 99 ? "99+" : remaining ? String(remaining) : "";
    let color = "#8273a8";
    if (
      active.some((item) => item.status === "verification" || item.status === "blocked") ||
      s.pausedLanes?.length ||
      s.extractions?.some((g) => g.status === "failed" || !!g.errorCode)
    ) {
      text = "!";
      color = "#bd6158";
    } else if (active.some((item) => item.status === "waiting")) {
      color = "#b18843";
    }
    try {
      await this.p.setBadge(text, color, s.settings.language);
    } catch {
      /* badge 不影響已保存的佇列狀態 */
    }
  }
  private event(item: QueueItem, message: string): void {
    item.updatedAt = this.p.now();
    item.events.push({ at: item.updatedAt, message });
    if (item.events.length > 60) item.events.splice(0, item.events.length - 60);
  }
  private galleryFolder(id: string, title: string, itemId: string, site: GallerySite): string {
    const safeTitle =
      Array.from(
        title
          .normalize("NFC")
          .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
          .replace(/[. ]+$/g, "")
          .replace(/^\.+/g, "")
          .trim(),
      )
        .slice(0, 80)
        .join("")
        .replace(/[. ]+$/g, "") || "Gallery";
    // A new queue entry gets a separate folder, so re-adding changed metadata
    // cannot mix an old completed prefix with pages from a different revision.
    const run = itemId.replace(/[^a-z0-9]/gi, "").slice(0, 12);
    const prefix = site === "hitomi" ? "Hitomi" : site;
    return `QueueCat/${prefix}-${id}-${run}-${safeTitle}`;
  }
  private validGalleryImageUrl(raw: string, image: GalleryImage, site: GallerySite = "hitomi"): boolean {
    if (site !== "hitomi") return !!image.source && isGalleryMediaUrl(site, raw);
    try {
      const url = new URL(raw);
      const segments = url.pathname.split("/").filter(Boolean);
      return (
        url.protocol === "https:" &&
        HITOMI_IMAGE_HOSTS.has(url.hostname) &&
        !url.username &&
        !url.password &&
        !url.port &&
        !url.search &&
        !url.hash &&
        segments.length === 3 &&
        /^[1-9]\d{0,15}$/.test(segments[0]) &&
        /^(?:0|[1-9]\d{0,3})$/.test(segments[1]) &&
        Number(segments[1]) ===
          Number.parseInt(
            `${image.hash.at(-1)}${image.hash.slice(-3, -1)}`,
            16,
          ) &&
        segments.every(
          (segment) =>
            segment !== "." &&
            segment !== ".." &&
            /^[a-z0-9._-]+$/i.test(segment),
        ) &&
        segments.at(-1)?.toLowerCase() === `${image.hash.toLowerCase()}.webp`
      );
    } catch {
      return false;
    }
  }
  private validGalleryHandoff(item: QueueItem, image: GalleryImage): boolean {
    const action = item.action;
    if (!action?.expectedUrl) return false;
    if (!action.sourceImageUrl)
      return this.validGalleryImageUrl(action.expectedUrl, image);
    const prefix = `blob:chrome-extension://${this.p.extensionId}/`;
    return (
      this.validGalleryImageUrl(action.sourceImageUrl, image) &&
      action.expectedUrl.startsWith(prefix) &&
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
        action.expectedUrl.slice(prefix.length),
      )
    );
  }
  private async validGalleryArchiveHandoff(item: QueueItem): Promise<boolean> {
    const action = item.action;
    const gallery = item.gallery;
    const archive = gallery?.archive;
    const fingerprint = archive?.fingerprint;
    const prefix = `blob:chrome-extension://${this.p.extensionId}/`;
    if (
      action?.kind === "download" &&
      action.archiveFingerprint &&
      action.archiveFingerprint === fingerprint &&
      action.expectedUrl?.startsWith(prefix) &&
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
        action.expectedUrl.slice(prefix.length),
      )
    ) {
      if (
        !gallery?.images ||
        gallery.images.length !== (gallery.total || gallery.images.length) ||
        !gallery.title ||
        !gallery.id
      )
        return false;
      return (
        (await this.galleryFingerprint(
          gallery.id,
          gallery.title,
          gallery.images,
        )) === fingerprint
      );
    }
    return false;
  }
  private async galleryFingerprint(
    id: string,
    title: string,
    images: GalleryImage[],
  ): Promise<string> {
    const snapshot = images.map(({ hash, name, source }) => ({ hash, name, source }));
    const bytes = new TextEncoder().encode(
      JSON.stringify({ id, title, images: snapshot }),
    );
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  }
  private galleryArchiveFailureCode(error: unknown): string {
    const code =
      error !== null && typeof error === "object" && "code" in error
        ? error.code
        : undefined;
    const message =
      error instanceof Error ? error.message : String(error || "");
    const details =
      `${typeof code === "string" ? code : ""} ${message}`.toLowerCase();
    if (details.includes("gallery_content_warning"))
      return "gallery_content_warning";
    if (details.includes("gallery_reader_tab_required"))
      return "gallery_reader_tab_required";
    if (details.includes("gallery_reader_tab_unavailable"))
      return "gallery_reader_tab_unavailable";
    if (details.includes("gallery_rate_limited") || /gallery_http_(?:429|509)\b/.test(details))
      return "gallery_rate_limited";
    if (
      /gallery_archive_(?:stage_missing|receipt_mismatch|receipt_invalid)/.test(
        details,
      )
    )
      return "gallery_archive_missing";
    if (details.includes("gallery_archive_storage_full"))
      return "gallery_archive_storage_full";
    if (details.includes("gallery_archive_size_limit"))
      return "gallery_archive_size_limit";
    if (details.includes("gallery_archive_quota"))
      return "gallery_archive_quota";
    if (details.includes("gallery_archive_limit"))
      return "gallery_archive_failed";
    if (details.includes("gallery_archive_failed"))
      return "gallery_archive_failed";
    if (details.includes("gallery_archive_missing"))
      return "gallery_archive_missing";
    if (details.includes("gallery_access_required") || /gallery_http_(?:401|403)\b/.test(details))
      return "gallery_access_required";
    if (details.includes("gallery_invalid_metadata"))
      return "gallery_invalid_metadata";
    return "gallery_request_failed";
  }
  private async releaseGalleryBlob(item: QueueItem): Promise<void> {
    const url = item.action?.expectedUrl;
    if (item.action?.sourceImageUrl && url && this.p.gallery?.release) {
      // A cleanup failure must not turn a completed Chrome download into a retry.
      await this.p.gallery.release(url).catch(() => undefined);
    }
  }
  private async refreshGalleryManifest(
    s: AppState,
    item: QueueItem,
    result?: ManifestResult,
  ): Promise<boolean> {
    const gallery = item.gallery;
    if (!gallery) return false;
    const source = parseGallerySource(item.sourceUrl);
    if (!source || source.id !== gallery.id) {
      await this.block(s, item, "invalid_gallery");
      return false;
    }
    if (source.site === "nhentai") {
      await this.block(s, item, "gallery_manual_archive");
      return false;
    }
    if (!this.p.gallery) {
      await this.failGallery(s, item, "gallery_request_failed");
      return false;
    }
    let manifest: GalleryManifest;
    try {
      if (result && "error" in result) throw result.error;
      manifest = result?.manifest ?? await (source.site === "hitomi"
        ? this.p.gallery.load(gallery.id)
        : this.p.gallery.load(gallery.id, source.url));
    } catch (error) {
      const code =
        error !== null && typeof error === "object" && "code" in error
          ? error.code
          : undefined;
      await this.failGallery(
        s,
        item,
        typeof code === "string" &&
          [
            "gallery_unavailable",
            "gallery_invalid_metadata",
            "gallery_invalid_routing",
            "gallery_access_required",
            "gallery_content_warning",
            "gallery_reader_tab_required",
            "gallery_reader_tab_unavailable",
            "gallery_rate_limited",
            "gallery_unsupported_media",
          ].includes(code)
          ? code
          : "gallery_request_failed",
      );
      return false;
    }
    const valid =
      manifest?.id === gallery.id &&
      typeof manifest.title === "string" &&
      !!manifest.title.trim() &&
      manifest.title.length <= 300 &&
      Array.isArray(manifest.images) &&
      manifest.images.length > 0 &&
      manifest.images.length <= 2_000 &&
      manifest.images.every(
        (image) =>
          image &&
          typeof image.hash === "string" &&
          /^[a-f0-9]{64}$/i.test(image.hash) &&
          typeof image.name === "string" &&
          image.name.length > 0 &&
          image.name.length <= 512 &&
          !/[\0\r\n]/.test(image.name) &&
          (source.site === "hitomi"
            ? image.source === undefined
            : typeof image.source === "string" && image.source.length > 0 && image.source.length <= 2048),
      );
    if (!valid) {
      await this.block(s, item, "gallery_invalid_metadata");
      return false;
    }
    if (!gallery.images && gallery.completed > 0) {
      await this.block(
        s,
        item,
        "缺少已下載圖庫頁面的核對快照；為避免混冊，請重新加入圖庫",
      );
      return false;
    }
    const snapshot = manifest.images.map(({ hash, name, source }) => ({
      hash, name, ...(source === undefined ? {} : { source }),
    }));
    if (new TextEncoder().encode(JSON.stringify(snapshot)).length > 3_000_000) {
      await this.block(s, item, "gallery_invalid_metadata");
      return false;
    }
    const changed =
      (gallery.images !== undefined &&
        (!gallery.title ||
          !gallery.folder ||
          gallery.title !== manifest.title ||
          gallery.total !== snapshot.length ||
          gallery.images.length !== snapshot.length ||
          gallery.images.some(
            (image, index) =>
              image.hash !== snapshot[index].hash ||
              image.name !== snapshot[index].name ||
              image.source !== snapshot[index].source,
          ))) ||
      (gallery.folder !== undefined &&
        gallery.folder !==
          this.galleryFolder(gallery.id, manifest.title, item.id, source.site));
    if (changed) {
      item.title = manifest.title;
      await this.block(
        s,
        item,
        source.site === "hitomi"
          ? "Hitomi 圖庫內容或標題已變更；為避免混入不同版本，請重新加入圖庫"
          : "gallery_metadata_changed",
      );
      return false;
    }
    const titleChanged = item.title !== manifest.title;
    item.title = manifest.title;
    if (!gallery.images) {
      gallery.images = snapshot;
      gallery.total = snapshot.length;
      gallery.title = manifest.title;
      gallery.folder = this.galleryFolder(gallery.id, manifest.title, item.id, source.site);
      this.event(
        item,
        `已讀取圖庫「${manifest.title}」，共 ${snapshot.length} 張`,
      );
      await this.save(s);
    } else if (titleChanged) await this.save(s);
    return true;
  }
  private async failGallery(
    s: AppState,
    item: QueueItem,
    reason: string,
    continueQueue = true,
  ): Promise<void> {
    if (isTerminal(item.status)) return;
    await this.releaseGalleryBlob(item);
    item.status =
      reason === "gallery_content_warning" ||
      reason === "gallery_reader_tab_required" ||
      reason === "gallery_reader_tab_unavailable"
        ? "blocked"
        : "failed";
    item.reason = reason;
    if (reason === "gallery_rate_limited") this.pauseLane(s, queueLane(item));
    this.event(item, item.status === "blocked" ? `已暫停：${reason}` : `圖庫下載失敗：${reason}`);
    this.deactivate(s, item);
    await this.save(s);
    if (continueQueue && s.running) await this.pump(s);
  }
  private syncEhentaiPacing(s: AppState): void {
    this.p.gallery?.pacing?.apply(s.ehPacing);
  }
  private noteEhentaiRateLimit(s: AppState): number {
    this.syncEhentaiPacing(s);
    const updated = this.p.gallery?.pacing?.onRateLimit();
    const fallbackInterval = Math.min(
      EH_READER_MAX_INTERVAL_MS,
      Math.max(
        EH_READER_REQUEST_INTERVAL_MS,
        (s.ehPacing?.intervalMs || EH_READER_REQUEST_INTERVAL_MS) * 2,
      ),
    );
    const consecutiveBans = (s.ehPacing?.consecutiveBans || 0) + 1;
    s.ehPacing = {
      intervalMs: updated?.intervalMs ?? fallbackInterval,
      successStreak: updated?.successStreak ?? 0,
      consecutiveBans,
    };
    return consecutiveBans;
  }
  private noteEhentaiSuccess(s: AppState): void {
    this.syncEhentaiPacing(s);
    const updated = this.p.gallery?.pacing?.onSuccess();
    if (updated) {
      if (
        updated.intervalMs <= EH_READER_REQUEST_INTERVAL_MS &&
        updated.successStreak === 0
      ) {
        s.ehPacing = undefined;
      } else {
        s.ehPacing = {
          intervalMs: updated.intervalMs,
          successStreak: updated.successStreak,
          consecutiveBans: 0,
        };
      }
    } else if (s.ehPacing?.consecutiveBans) {
      s.ehPacing = { ...s.ehPacing, consecutiveBans: 0 };
    }
  }
  private async handleGalleryRateLimit(
    s: AppState,
    item: QueueItem,
    error: unknown,
    continueQueue = true,
  ): Promise<void> {
    if (isTerminal(item.status)) return;
    const isEhentai = queueLane(item) === "ehentai";
    const consecutiveBans = isEhentai ? this.noteEhentaiRateLimit(s) : 1;
    const retryAfterMs = extractRetryAfterMs(error);
    if (
      s.running &&
      retryAfterMs !== undefined &&
      retryAfterMs > 0 &&
      retryAfterMs <= GALLERY_COOLDOWN_MAX_MS &&
      consecutiveBans <= GALLERY_COOLDOWN_MAX_CONSECUTIVE
    ) {
      await this.releaseGalleryBlob(item);
      this.activate(s, item);
      item.status = "waiting";
      item.reason = "gallery_rate_limited_waiting";
      item.waitUntil = this.p.now() + retryAfterMs + GALLERY_COOLDOWN_BUFFER_MS;
      const waitMinutes = Math.max(
        1,
        Math.ceil((item.waitUntil - this.p.now()) / 60_000),
      );
      const intervalSeconds = (
        (s.ehPacing?.intervalMs || EH_READER_REQUEST_INTERVAL_MS) / 1000
      )
        .toFixed(1)
        .replace(/\.0$/, "");
      this.event(
        item,
        isEhentai
          ? `網站暫時限流，約 ${waitMinutes} 分鐘後自動繼續（含緩衝，恢復後降速至 ${intervalSeconds} 秒／頁）`
          : `網站暫時限流，約 ${waitMinutes} 分鐘後自動繼續（含緩衝）`,
      );
      await this.save(s);
      await this.arm(s);
      return;
    }
    await this.failGallery(s, item, "gallery_rate_limited", continueQueue);
  }
  private async resumeWaitingGallery(s: AppState, item: QueueItem): Promise<void> {
    if (!item.gallery || item.status !== "waiting") return;
    if (!s.running || (item.waitUntil || 0) > this.p.now()) return;
    this.syncEhentaiPacing(s);
    item.waitUntil = undefined;
    item.reason = undefined;
    this.event(item, "限流冷卻結束，自動繼續下載");
    await this.save(s);
    await this.startGalleryPage(s, item, !item.gallery.images);
  }
  private async failGalleryArchive(
    s: AppState,
    item: QueueItem,
    reason: string,
  ): Promise<void> {
    const canContinue = this.galleryArchiveControlCurrent(s);
    await this.failGallery(s, item, reason, false);
    if (canContinue && this.galleryArchiveControlCurrent(s)) await this.pump(s);
  }
  private async prepareGalleryManifest(
    id: string,
    galleryId: string,
    site: GallerySite,
    url: string,
    controller: AbortController,
    allowReaderTab?: true,
    readerTab?: true,
    mode: "start" | "recheck" = "start",
  ): Promise<void> {
    const gallery = this.p.gallery!;
    let result: ManifestResult;
    let usedTab = readerTab;
    const load = () => {
      if (site === "hitomi") return gallery.load(galleryId, undefined, controller.signal);
      if (site !== "ehentai") return gallery.load(galleryId, url, controller.signal);
      return usedTab
        ? gallery.load(galleryId, url, controller.signal, usedTab)
        : gallery.load(galleryId, url, controller.signal);
    };
    try {
      try {
        result = { manifest: await load() };
      } catch (error) {
        if (!allowReaderTab || usedTab ||
            controller.signal.aborted || !ehentaiReaderNeedsTab(error)) throw error;
        usedTab = true;
        result = { manifest: await load() };
      }
    } catch (error) {
      result = { error };
    }
    await this.serial(async () => {
      if (this.manifestRequests.get(id) !== controller) return;
      if (mode === "start") this.galleryPreparations.delete(id);
      this.manifestRequests.delete(id);
      const s = await this.load();
      const item = s.items.find((candidate) => candidate.id === id);
      if (mode === "recheck") {
        // Leave the original block intact until the read succeeds. A late
        // result must not overwrite a retry, removal, or handoff.
        if (controller.signal.aborted || !item?.gallery || item.status !== "blocked" ||
            item.downloadId !== undefined || item.action?.kind === "download") return;
        if ("error" in result) {
          // A failed manual read must not turn a block into an automatic retry.
          const code = this.galleryArchiveFailureCode(result.error);
          if (code === "gallery_rate_limited") {
            this.pauseLane(s, queueLane(item));
            this.deactivate(s, item);
            item.reason = code;
          } else if (code === "gallery_content_warning" ||
                     code === "gallery_reader_tab_required" ||
                     code === "gallery_reader_tab_unavailable") {
            item.reason = code;
          }
          this.event(item, code);
          await this.save(s);
          await this.arm(s);
          return;
        }
        if (usedTab) item.gallery.readerTab = true;
        if (!(await this.refreshGalleryManifest(s, item, result))) return;
        this.requeueDownload(s, item);
        this.event(item, "已重新核對");
        await this.save(s);
        if (this.galleryArchiveControlCurrent(s)) await this.pump(s);
        else await this.arm(s);
        return;
      }
      if (!item || !this.isActive(s, item) || item.status !== "preparing") return;
      if ("error" in result && this.galleryArchiveFailureCode(result.error) === "gallery_rate_limited") {
        await this.handleGalleryRateLimit(s, item, result.error);
        return;
      }
      if (controller.signal.aborted || !this.galleryArchiveControlCurrent(s)) {
        await this.suspendGalleryArchive(s, item);
        if (this.galleryArchiveControlCurrent(s)) await this.pump(s);
        return;
      }
      if (usedTab && item.gallery)
        item.gallery.readerTab = true;
      if (!(await this.refreshGalleryManifest(s, item, result))) return;
      if (!this.galleryArchiveControlCurrent(s)) {
        await this.suspendGalleryArchive(s, item);
        return;
      }
      await this.startGalleryPage(s, item, false);
    }).catch((error) => console.error("QueueCat gallery manifest callback", error));
  }
  private async startGalleryPage(
    s: AppState,
    item: QueueItem,
    revalidate: boolean,
  ): Promise<void> {
    const pauseEpoch = this.pauseEpoch;
    const gallery = item.gallery;
    if (
      !gallery ||
      this.galleryPreparations.has(item.id) ||
      !s.running ||
      (this.active(s, queueLane(item)) !== undefined && !this.isActive(s, item)) ||
      item.downloadId !== undefined ||
      ["blocked", "failed", "complete"].includes(item.status) ||
      (item.status === "waiting" && (item.waitUntil || 0) > this.p.now())
    )
      return;
    if (queueLane(item) === "ehentai") this.syncEhentaiPacing(s);
    if (item.action?.kind === "download") {
      await this.recoverGalleryHandoff(s, item);
      return;
    }
    this.activate(s, item);
    if (revalidate || !gallery.images) {
      item.status = "preparing";
      await this.save(s);
      const source = parseGallerySource(item.sourceUrl);
      if (
        source && source.id === gallery.id && this.p.gallery &&
        source.site !== "nhentai" &&
        (source.site === "ehentai" || gallery.output === "zip")
      ) {
        await this.arm(s);
        if (this.galleryPauseRequested(s, pauseEpoch)) {
          await this.suspendGalleryArchive(s, item);
          return;
        }
        const controller = new AbortController();
        this.manifestRequests.set(item.id, controller);
        this.galleryPreparations.add(item.id);
        void this.prepareGalleryManifest(
          item.id, gallery.id, source.site, source.url, controller, gallery.allowReaderTab, gallery.readerTab,
        );
        return;
      }
      if (!(await this.refreshGalleryManifest(s, item))) return;
    }
    const images = gallery.images;
    if (!images) {
      await this.block(s, item, "Hitomi 圖庫圖片清單遺失，請重新核對");
      return;
    }
    if (gallery.output === "zip") {
      if (this.pauseEpoch !== pauseEpoch || !s.running) {
        this.deactivate(s, item);
        item.status = "queued";
        await this.save(s);
        return;
      }
      await this.startGalleryArchive(s, item, images, pauseEpoch);
      return;
    }
    if (gallery.completed >= (gallery.total || images.length)) {
      item.status = "complete";
      item.reason = undefined;
      gallery.images = undefined;
      this.deactivate(s, item);
      this.event(item, "圖庫全部下載完成");
      await this.save(s);
      if (s.running) await this.pump(s);
      else await this.arm(s);
      return;
    }
    const image = images[gallery.completed];
    if (!image || !this.p.gallery) {
      await this.block(s, item, "圖庫進度與圖片清單不一致，請重新核對");
      return;
    }
    let url: string;
    try {
      url = await this.p.gallery.imageUrl(image);
    } catch (error) {
      await this.failGallery(
        s,
        item,
        this.galleryArchiveFailureCode(error) === "gallery_rate_limited"
          ? "gallery_rate_limited"
          : `無法取得第 ${gallery.completed + 1} 張圖片網址：${this.message(error)}`,
      );
      return;
    }
    if (!this.validGalleryImageUrl(url, image)) {
      await this.block(s, item, "Hitomi 圖片網址未通過 HTTPS 網域與 hash 檢查");
      return;
    }
    if (this.pauseEpoch !== pauseEpoch) {
      this.deactivate(s, item);
      item.status = "queued";
      await this.save(s);
      return;
    }
    if (this.p.gallery.prepare && this.pauseEpoch === pauseEpoch) {
      // Network transfer must not hold the state writer: GET/pause remain
      // responsive. Only the serialized callback below may create a download.
      item.status = "preparing";
      await this.save(s);
      this.galleryPreparations.add(item.id);
      const finish = (downloadUrl?: string, error?: unknown) =>
        this.serial(async () => {
          this.galleryPreparations.delete(item.id);
          const current = await this.load();
          const target = current.items.find(
            (candidate) => candidate.id === item.id,
          );
          const currentImage =
            target?.gallery?.images?.[target.gallery.completed];
          if (
            !target ||
            !this.isActive(current, target) ||
            target.status !== "preparing" ||
            !currentImage ||
            !this.validGalleryImageUrl(url, currentImage)
          ) {
            if (downloadUrl)
              await this.p.gallery
                ?.release?.(downloadUrl)
                .catch(() => undefined);
            return;
          }
          if (!current.running || this.pauseEpoch !== pauseEpoch) {
            if (downloadUrl)
              await this.p.gallery
                ?.release?.(downloadUrl)
                .catch(() => undefined);
            target.status = "queued";
            this.deactivate(current, target);
            await this.save(current);
            // A later explicit start may already be queued behind the pause.
            if (current.running) await this.pump(current);
            return;
          }
          if (!downloadUrl) {
            const limited = this.galleryArchiveFailureCode(error) === "gallery_rate_limited";
            await this.failGallery(current, target, limited ? "gallery_rate_limited" : "gallery_request_failed");
            return;
          }
          await this.handoffGalleryImage(
            current,
            target,
            currentImage,
            url,
            downloadUrl,
          );
        });
      void this.p.gallery
        .prepare(url)
        .then(
          (downloadUrl) => finish(downloadUrl),
          (error) => finish(undefined, error),
        )
        .catch((error) =>
          console.error("QueueCat gallery preparation callback", error),
        );
      await this.arm(s);
      return;
    }
    await this.handoffGalleryImage(s, item, image, url, url);
  }
  private safeGalleryTitle(title: string): string {
    return (
      Array.from(
        title
          .normalize("NFC")
          .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
          .replace(/[. ]+$/g, "")
          .replace(/^\.+/g, "")
          .trim(),
      )
        .slice(0, 80)
        .join("")
        .replace(/[. ]+$/g, "") || "Gallery"
    );
  }
  private galleryPauseRequested(s: AppState, pauseEpoch: number): boolean {
    return !s.running || this.pauseEpoch !== pauseEpoch;
  }
  private galleryArchiveControlCurrent(s: AppState): boolean {
    return (
      s.running && this.galleryControlRequested === this.galleryControlApplied
    );
  }
  private async suspendGalleryArchive(
    s: AppState,
    item: QueueItem,
    clearAction = false,
  ): Promise<void> {
    this.deactivate(s, item);
    item.status = "queued";
    if (clearAction) item.action = undefined;
    await this.save(s);
    await this.arm(s);
  }
  private async startGalleryArchive(
    s: AppState,
    item: QueueItem,
    images: GalleryImage[],
    pauseEpoch: number,
  ): Promise<void> {
    const archivePort = this.p.gallery?.archive;
    const gallery = item.gallery!;
    if (!archivePort) {
      await this.failGalleryArchive(s, item, "gallery_archive_missing");
      return;
    }
    const fingerprint = await this.galleryFingerprint(
      gallery.id,
      gallery.title || item.title,
      images,
    );
    if (this.galleryPauseRequested(s, pauseEpoch)) {
      await this.suspendGalleryArchive(s, item);
      return;
    }
    const total = gallery.total || images.length;
    if (
      gallery.archive &&
      (gallery.archive.key !== item.id ||
        gallery.archive.fingerprint !== fingerprint ||
        !Number.isSafeInteger(gallery.archive.staged) ||
        gallery.archive.staged < 0 ||
        gallery.archive.staged > total ||
        !Number.isSafeInteger(gallery.archive.bytes) ||
        gallery.archive.bytes < 0 ||
        !["collecting", "packing", "ready"].includes(gallery.archive.phase))
    ) {
      await this.block(s, item, "ZIP 圖庫暫存與目前快照不符，請人工核對");
      return;
    }
    gallery.archive ??= {
      key: item.id,
      fingerprint,
      staged: 0,
      bytes: 0,
      phase: "collecting",
    };
    this.activate(s, item);
    if (gallery.archive.staged === total) {
      gallery.archive.phase = "packing";
      item.status = "preparing";
      await this.save(s);
      if (this.galleryPauseRequested(s, pauseEpoch)) {
        await this.suspendGalleryArchive(s, item);
        return;
      }
      this.galleryPreparations.add(item.id);
      void this.packGalleryArchive(item.id, fingerprint, images, gallery.archive.bytes);
      return;
    }
    const index = gallery.archive.staged;
    const image = images[index];
    if (!image) {
      await this.block(s, item, "ZIP 圖庫暫存進度與快照不一致");
      return;
    }
    item.status = "preparing";
    await this.save(s);
    if (this.galleryPauseRequested(s, pauseEpoch)) {
      await this.suspendGalleryArchive(s, item);
      return;
    }
    this.galleryPreparations.add(item.id);
    void this.stageGalleryArchivePage(
      item.id,
      item.sourceUrl,
      fingerprint,
      total,
      index,
      image,
      gallery.allowReaderTab,
      gallery.readerTab,
    );
  }
  private async stageGalleryArchivePage(
    itemId: string,
    sourceUrl: string,
    fingerprint: string,
    total: number,
    index: number,
    image: GalleryImage,
    allowReaderTab?: true,
    readerTab?: true,
  ): Promise<void> {
    let receipt: { staged: number; bytes: number } | undefined;
    let error: unknown;
    let usedTab = readerTab;
    const pauseEpoch = this.pauseEpoch;
    try {
      const source = parseGallerySource(sourceUrl);
      if (!source) throw new Error("gallery_archive_failed");
      const gallery = this.p.gallery!;
      let route: GalleryImageRoute;
      if (source.site === "ehentai" && gallery.ehentaiImageRoute) {
        try {
          route = usedTab
            ? await gallery.ehentaiImageRoute(image, source.url, usedTab)
            : await gallery.ehentaiImageRoute(image, source.url);
        } catch (error) {
          if (!allowReaderTab || usedTab ||
              this.pauseEpoch !== pauseEpoch || !ehentaiReaderNeedsTab(error)) throw error;
          usedTab = true;
          route = await gallery.ehentaiImageRoute(image, source.url, usedTab);
        }
      } else {
        route = { url: await (source.site === "hitomi"
          ? gallery.imageUrl(image)
          : gallery.imageUrl(image, source.url)) };
      }
      const stage = (url: string) => {
        if (!this.validGalleryImageUrl(url, image, source.site))
          throw new Error("gallery_archive_failed");
        return gallery.archive!.stagePage({
          key: itemId,
          fingerprint,
          total,
          index,
          hash: image.hash,
          url,
          ...(source.site !== "hitomi" ? { site: source.site } : {}),
        });
      };
      try {
        receipt = await stage(route.url);
      } catch (firstError) {
        // Retry only explicit media failures, never an unknown OPFS/Chrome response.
        if (
          !route.retry ||
          this.pauseEpoch !== pauseEpoch ||
          !(firstError instanceof Error) ||
          !/^(?:gallery_media_network|gallery_fetch_timeout|gallery_http_(?:404|410|500|502|503|504))$/.test(firstError.message)
        ) throw firstError;
        const alternate = await route.retry();
        if (!alternate || this.pauseEpoch !== pauseEpoch) throw firstError;
        receipt = await stage(alternate);
      }
    } catch (caught) {
      error = caught;
    }
    await this.serial(async () => {
      this.galleryPreparations.delete(itemId);
      const current = await this.load();
      const target = current.items.find((candidate) => candidate.id === itemId);
      const archive = target?.gallery?.archive;
      if (
        !target ||
        !archive ||
        archive.fingerprint !== fingerprint ||
        !this.isActive(current, target) ||
        target.status !== "preparing" ||
        target.gallery?.images?.[index]?.hash !== image.hash ||
        !target.gallery?.title ||
        (await this.galleryFingerprint(
          target.gallery.id,
          target.gallery.title,
          target.gallery.images || [],
        )) !== fingerprint
      )
        return;
      if (error !== undefined) {
        const code = this.galleryArchiveFailureCode(error);
        if (code === "gallery_rate_limited") {
          const canContinue = this.galleryArchiveControlCurrent(current);
          await this.handleGalleryRateLimit(current, target, error, false);
          if (canContinue && this.galleryArchiveControlCurrent(current))
            await this.pump(current);
          return;
        }
        if (usedTab && target.gallery) target.gallery.readerTab = true;
        await this.failGalleryArchive(current, target, code);
        return;
      }
      if (usedTab && target.gallery) target.gallery.readerTab = true;
      if (parseGallerySource(target.sourceUrl)?.site === "ehentai")
        this.noteEhentaiSuccess(current);
      if (
        !receipt ||
        !Number.isSafeInteger(receipt.staged) ||
        receipt.staged <= archive.staged ||
        receipt.staged > Math.min(total, index + 1) ||
        !Number.isSafeInteger(receipt.bytes) ||
        receipt.bytes < archive.bytes
      ) {
        await this.failGalleryArchive(
          current,
          target,
          "gallery_archive_failed",
        );
        return;
      }
      archive.staged = receipt.staged;
      archive.bytes = receipt.bytes;
      archive.phase = "collecting";
      target.status = "queued";
      await this.save(current);
      if (!this.galleryArchiveControlCurrent(current)) {
        await this.suspendGalleryArchive(current, target);
        return;
      }
      await this.startGalleryPage(current, target, false);
    }).catch((caught) =>
      console.error("QueueCat gallery archive stage callback", caught),
    );
  }
  private async packGalleryArchive(
    itemId: string,
    fingerprint: string,
    images: GalleryImage[],
    stagedBytes: number,
  ): Promise<void> {
    let result: { url: string; bytes: number } | undefined;
    let error: unknown;
    try {
      result = await this.p.gallery!.archive!.pack({
        key: itemId,
        fingerprint,
        total: images.length,
        hashes: images.map((image) => image.hash),
        names: images.map((image) => image.name),
      }, stagedBytes);
    } catch (caught) {
      error = caught;
    }
    await this.serial(async () => {
      this.galleryPreparations.delete(itemId);
      const current = await this.load();
      const target = current.items.find((candidate) => candidate.id === itemId);
      const archive = target?.gallery?.archive;
      if (
        !target ||
        !archive ||
        archive.fingerprint !== fingerprint ||
        archive.phase !== "packing" ||
        !this.isActive(current, target) ||
        target.status !== "preparing" ||
        !target.gallery?.title ||
        (await this.galleryFingerprint(
          target.gallery.id,
          target.gallery.title,
          target.gallery.images || [],
        )) !== fingerprint
      )
        return;
      if (error !== undefined) {
        await this.failGalleryArchive(
          current,
          target,
          this.galleryArchiveFailureCode(error),
        );
        return;
      }
      const prefix = `blob:chrome-extension://${this.p.extensionId}/`;
      if (
        !result ||
        !result.url.startsWith(prefix) ||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
          result.url.slice(prefix.length),
        ) ||
        !Number.isSafeInteger(result.bytes) ||
        result.bytes < 0
      ) {
        await this.failGalleryArchive(
          current,
          target,
          "gallery_archive_failed",
        );
        return;
      }
      archive.phase = "ready";
      archive.zipBytes = result.bytes;
      const filenamePrefix = parseGallerySource(target.sourceUrl)?.site === "ehentai" ? "E-Hentai-" : "";
      archive.filename = `QueueCat/${filenamePrefix}${target.gallery!.id}-${this.safeGalleryTitle(
        target.gallery!.title || target.title,
      )}.zip`;
      await this.save(current);
      if (
        !this.galleryArchiveControlCurrent(current) ||
        !this.isActive(current, target)
      ) {
        await this.suspendGalleryArchive(current, target);
        return;
      }
      await this.handoffGalleryArchive(current, target, result.url);
    }).catch((caught) =>
      console.error("QueueCat gallery archive pack callback", caught),
    );
  }
  private async handoffGalleryArchive(
    s: AppState,
    item: QueueItem,
    preparedUrl?: string,
  ): Promise<void> {
    const gallery = item.gallery!;
    const archive = gallery.archive!;
    const expectedUrl = preparedUrl || item.action?.expectedUrl;
    if (!expectedUrl) {
      // A ready URL is kept in the handoff intent; never repack to guess it.
      await this.block(s, item, "ZIP 圖庫交接網址遺失，請人工核對");
      return;
    }
    if (!this.galleryArchiveControlCurrent(s)) {
      await this.suspendGalleryArchive(s, item);
      return;
    }
    item.reason = undefined;
    item.status = "handoff";
    item.action = {
      id: crypto.randomUUID(),
      kind: "download",
      at: this.p.now(),
      expectedUrl,
      archiveFingerprint: archive.fingerprint,
    };
    const valid = await this.validGalleryArchiveHandoff(item);
    if (!this.galleryArchiveControlCurrent(s)) {
      await this.suspendGalleryArchive(s, item, true);
      return;
    }
    if (!valid) {
      await this.block(s, item, "ZIP 圖庫交接記錄不完整，請人工核對");
      return;
    }
    this.event(item, "已保存整本 ZIP 交接，交由 Chrome 下載");
    await this.save(s);
    if (!this.galleryArchiveControlCurrent(s)) {
      await this.suspendGalleryArchive(s, item, true);
      return;
    }
    try {
      const id = await this.p.downloads.download({
        url: expectedUrl,
        filename: archive.filename,
        conflictAction: "uniquify",
      });
      item.downloadId = id;
      item.status = "downloading";
      this.event(item, `Chrome 已接手圖庫 ZIP 下載 #${id}`);
      await this.save(s);
      await this.syncGalleryDownload(s, item);
    } catch (error) {
      await this.block(
        s,
        item,
        `Chrome 圖庫 ZIP 交接結果不明：${this.message(error)}；不會自動重送`,
      );
    }
    await this.arm(await this.load());
  }
  private async handoffGalleryImage(
    s: AppState,
    item: QueueItem,
    image: GalleryImage,
    url: string,
    downloadUrl: string,
  ): Promise<void> {
    const gallery = item.gallery!;
    const filename = `${gallery.folder}/${String(gallery.completed + 1).padStart(4, "0")}.webp`;
    item.reason = undefined;
    item.status = "handoff";
    item.action = {
      id: crypto.randomUUID(),
      kind: "download",
      at: this.p.now(),
      expectedUrl: downloadUrl,
      ...(downloadUrl !== url ? { sourceImageUrl: url } : {}),
    };
    if (!this.validGalleryHandoff(item, image)) {
      await this.releaseGalleryBlob(item);
      await this.block(s, item, "圖庫圖片交接記錄不完整，請人工核對");
      return;
    }
    this.event(
      item,
      `已保存第 ${gallery.completed + 1} 張圖片交接，交由 Chrome 下載`,
    );
    await this.save(s);
    try {
      const id = await this.p.downloads.download({
        url: downloadUrl,
        filename,
        conflictAction: "uniquify",
      });
      item.downloadId = id;
      item.status = "downloading";
      this.event(item, `Chrome 已接手圖庫圖片下載 #${id}`);
      await this.save(s);
      await this.syncGalleryDownload(s, item);
    } catch (error) {
      await this.block(
        s,
        item,
        `Chrome 圖庫下載交接結果不明：${this.message(error)}；不會自動重送`,
      );
    }
    await this.arm(await this.load());
  }
  private async recoverGalleryHandoff(
    s: AppState,
    item: QueueItem,
  ): Promise<void> {
    const action = item.action;
    const image = item.gallery?.images?.[item.gallery.completed];
    const zip = item.gallery?.output === "zip";
    if (
      !action?.expectedUrl ||
      (zip
        ? !(await this.validGalleryArchiveHandoff(item))
        : !image || !this.validGalleryHandoff(item, image)) ||
      !Number.isFinite(action.at)
    ) {
      await this.block(
        s,
        item,
        zip
          ? "ZIP 圖庫交接記錄不完整，請人工核對"
          : "圖庫圖片交接記錄不完整，請人工核對",
      );
      return;
    }
    const candidates = (
      await this.p.downloads.search({
        startedAfter: new Date(action.at - 1).toISOString(),
        startedBefore: new Date(action.at + HANDOFF_WINDOW + 1).toISOString(),
      })
    ).filter((download) => this.matchesHandoff(item, download));
    if (candidates.length !== 1 || !this.canClaimHandoff(s, item, candidates[0])) {
      await this.block(
        s,
        item,
        candidates.length > 1
          ? `找到多筆可能的圖庫${zip ? " ZIP" : "圖片"}下載，請人工核對`
          : candidates.length === 1
            ? "找到的 Chrome 下載已與其他佇列項目連結，請人工核對"
            : `圖庫${zip ? " ZIP" : "圖片"} Chrome 交接結果未知，為避免重複下載已暫停`,
      );
      return;
    }
    item.downloadId = candidates[0].id;
    item.status = "downloading";
    this.event(item, `已核對圖庫圖片 Chrome 下載 #${item.downloadId}`);
    await this.save(s);
    await this.syncGalleryDownload(s, item);
  }
  private async syncGalleryDownload(
    s: AppState,
    item: QueueItem,
  ): Promise<void> {
    if (
      item.downloadId === undefined ||
      !item.gallery ||
      isTerminal(item.status)
    )
      return;
    const [download] = await this.p.downloads.search({ id: item.downloadId });
    if (!download) {
      await this.block(
        s,
        item,
        "Chrome 找不到已保存的圖庫圖片下載紀錄，請人工核對",
      );
      return;
    }
    const zip = item.gallery.output === "zip";
    const expectedImage = item.gallery.images?.[item.gallery.completed];
    if (
      !item.action?.expectedUrl ||
      (zip
        ? !(await this.validGalleryArchiveHandoff(item))
        : !expectedImage || !this.validGalleryHandoff(item, expectedImage)) ||
      download.url !== item.action.expectedUrl ||
      download.byExtensionId !== this.p.extensionId
    ) {
      await this.block(s, item, "圖庫圖片交接記錄不完整，請人工核對");
      return;
    }
    item.bytesReceived = download.bytesReceived;
    item.totalBytes = download.totalBytes;
    item.downloadPaused = download.paused;
    item.canResume = download.canResume;
    item.speed = this.updateTransferSpeed(download) ?? item.speed;
    if (
      download.state !== "interrupted" &&
      download.danger &&
      !["safe", "accepted"].includes(download.danger)
    ) {
      await this.block(s, item, `Chrome 安全性阻擋：${download.danger}`);
      return;
    }
    if (download.state === "complete") {
      if (zip) {
        const gallery = item.gallery;
        gallery.lastDownloadId = download.id;
        gallery.completed = gallery.total || gallery.images?.length || 0;
        item.downloadId = undefined;
        item.action = undefined;
        item.bytesReceived = undefined;
        item.totalBytes = undefined;
        item.speed = undefined;
        item.downloadPaused = undefined;
        item.canResume = undefined;
        item.reason = undefined;
        item.status = "complete";
        gallery.images = undefined;
        this.deactivate(s, item);
        this.event(item, "圖庫 ZIP 下載完成");
        await this.save(s);
        await this.p.gallery?.archive
          ?.cleanup(gallery.archive?.key || item.id)
          .catch(() => undefined);
        if (this.galleryArchiveControlCurrent(s)) await this.pump(s);
        else await this.arm(s);
        return;
      }
      await this.releaseGalleryBlob(item);
      const gallery = item.gallery;
      gallery.lastDownloadId = download.id;
      gallery.completed = Math.min(
        gallery.completed + 1,
        gallery.total || gallery.completed + 1,
      );
      item.downloadId = undefined;
      item.action = undefined;
      item.bytesReceived = undefined;
      item.totalBytes = undefined;
      item.speed = undefined;
      item.downloadPaused = undefined;
      item.canResume = undefined;
      item.reason = undefined;
      if (gallery.completed >= (gallery.total || gallery.images?.length || 0)) {
        item.status = "complete";
        gallery.images = undefined;
        this.deactivate(s, item);
        this.event(item, "圖庫全部下載完成");
        await this.save(s);
        if (s.running) await this.pump(s);
        else await this.arm(s);
      } else {
        item.status = "queued";
        if (!s.running) this.deactivate(s, item);
        this.event(item, `第 ${gallery.completed} 張圖片完成`);
        await this.save(s);
        if (s.running) await this.startGalleryPage(s, item, false);
        else await this.arm(s);
      }
      return;
    }
    if (download.state === "interrupted") {
      if (zip && download.error === "FILE_NO_SPACE") {
        if (download.canResume) await this.block(s, item, "gallery_archive_destination_full");
        else await this.failGallery(s, item, "gallery_archive_destination_full");
        return;
      }
      if (
        download.canResume ||
        /USER_SHUTDOWN|CRASH/i.test(download.error || "")
      )
        await this.block(
          s,
          item,
          `Chrome 圖庫圖片下載中斷（${download.error || "可續傳"}），請先在 Chrome 核對`,
        );
      else
        await this.failGallery(
          s,
          item,
          `Chrome 明確中止圖庫圖片下載：${download.error || "未知原因"}`,
        );
      return;
    }
    item.status = "downloading";
    await this.save(s);
  }
  private async arm(s: AppState, preserveEarlier = false): Promise<void> {
    const now = this.p.now();
    const tick = now + 30_000;
    let when = Infinity;
    if (s.pendingSecretDeletes?.length)
      when = Math.min(when, Math.max(s.nextSecretCleanupAt || 0, tick));
    if (s.extractions?.some((g) => g.status === "queued" || g.status === "extracting"))
      when = Math.min(when, tick);
    if (s.running && (s.externalDownloadId !== undefined || s.detachedEhentaiDownloadIds?.length))
      when = Math.min(when, tick);
    const active = activeQueueItems(s);
    for (const item of active) {
      if (item.status === "blocked" || (!s.running && item.status !== "downloading"))
        continue;
      if (item.status === "waiting") {
        const waitUntil = item.waitUntil ?? now;
        if (item.gallery) {
          when = Math.min(when, Math.max(waitUntil, now + 1_000));
        } else {
          const waitingOnChrome = queueLane(item) === "katfile" && s.externalDownloadId !== undefined;
          when = Math.min(when, waitingOnChrome && waitUntil <= now ? tick : waitUntil, tick);
        }
      }
      else {
        const unknownAt = this.unknownSince.get(item.id);
        when = Math.min(when, unknownAt === undefined ? tick : unknownAt + UNKNOWN_GRACE);
      }
    }
    if (s.running) {
      for (const item of s.items) {
        if (item.status !== "queued" && (active.length || !isAutomaticRetryCandidate(item))) continue;
        const lane = queueLane(item);
        if (!this.laneAvailable(s, lane)) continue;
        const cooldown = lane === "katfile" ? s.hostNotBefore : undefined;
        when = Math.min(when, cooldown && cooldown > now ? cooldown : tick);
      }
    }
    if (when === Infinity) {
      if (!preserveEarlier) await this.p.alarms.clear(ALARM);
      return;
    }
    if (preserveEarlier) {
      if (!this.p.alarms.get) return;
      const existing = await this.p.alarms.get(ALARM);
      if (existing && existing.scheduledTime > now && existing.scheduledTime <= when)
        return;
    }
    await this.p.alarms.create(ALARM, { when });
  }
  private async mutate(
    fn: (s: AppState) => Promise<void> | void,
  ): Promise<AppState> {
    const s = await this.load();
    await fn(s);
    await this.save(s);
    await this.arm(s);
    return s;
  }
  getState(): Promise<AppState> {
    return this.serial(async () => structuredClone(await this.load()));
  }

  private async native(message: NativeRequest): Promise<NativeReply> {
    if (!this.p.native) throw new Error("helper_unavailable");
    try {
      const reply = await this.p.native.request(message);
      if (!reply || typeof reply.ok !== "boolean") throw new Error();
      return reply;
    } catch {
      throw new Error("helper_unavailable");
    }
  }

  private async extractionPaths(s: AppState, ids: string[]): Promise<string[]> {
    const paths: string[] = [];
    for (const id of ids) {
      const item = s.items.find((i) => i.id === id);
      if (item?.status !== "complete" || item.downloadId === undefined)
        throw new Error("source_unavailable");
      const [download] = await this.p.downloads.search({ id: item.downloadId });
      if (
        !download ||
        download.state !== "complete" ||
        !download.filename ||
        (download.danger && !["safe", "accepted"].includes(download.danger))
      )
        throw new Error("source_unavailable");
      paths.push(download.filename);
    }
    return paths;
  }

  private queueSecretCleanup(s: AppState, ids: string[]): void {
    const needed = new Set(
      (s.extractions || [])
        .filter((g) => g.status !== "complete")
        .map((g) => g.secretId || g.id),
    );
    s.pendingSecretDeletes = [
      ...new Set([...(s.pendingSecretDeletes || []), ...ids]),
    ].filter((id) => !needed.has(id));
  }

  private async cleanSecrets(s: AppState): Promise<void> {
    if (
      !s.pendingSecretDeletes?.length ||
      (s.nextSecretCleanupAt || 0) > this.p.now()
    )
      return;
    for (const id of [...s.pendingSecretDeletes]) {
      try {
        const reply = await this.native({ op: "forget-secret", id });
        if (!reply.ok) throw new Error();
        s.pendingSecretDeletes = s.pendingSecretDeletes.filter(
          (value) => value !== id,
        );
      } catch {
        s.nextSecretCleanupAt = this.p.now() + 300_000;
        await this.save(s);
        return;
      }
    }
    s.nextSecretCleanupAt = undefined;
    await this.save(s);
  }

  /** Native starts/status are quick RPCs; extraction runs in its detached worker. */
  private async syncExtractions(s: AppState): Promise<void> {
    await this.cleanSecrets(s);
    let changed = false;
    const completedSecrets: string[] = [];
    const resolved = [] as NonNullable<AppState["extractions"]>;
    for (const group of s.extractions || []) {
      if (
        group.unresolved &&
        group.status === "waiting" &&
        group.itemIds.every((id) =>
          s.items.some((i) => i.id === id && i.status === "complete"),
        )
      ) {
        try {
          const paths = await this.extractionPaths(s, group.itemIds);
          const names = new Map(
            group.itemIds.map((id, i) => [id, paths[i].split(/[\\/]/).pop()!]),
          );
          const items = group.itemIds.map((id) =>
            s.items.find((i) => i.id === id)!,
          );
          resolved.push(
            ...planExtractions(items, (item) => names.get(item.id)!).map(
              (g) => ({ ...g, secretId: group.secretId || group.id }),
            ),
          );
        } catch {
          group.status = "failed";
          group.errorCode = "invalid_archive";
          resolved.push(group);
        }
        changed = true;
      } else resolved.push(group);
    }
    if (changed) {
      s.extractions = resolved;
      await this.save(s);
    }
    for (const group of s.extractions || []) {
      if (group.status === "complete" || group.status === "failed") continue;
      if (
        group.status === "waiting" &&
        !group.itemIds.every((id) =>
          s.items.some((i) => i.id === id && i.status === "complete"),
        )
      )
        continue;
      let reply: NativeReply;
      try {
        if (!group.jobId) {
          group.jobId = crypto.randomUUID();
          group.status = "queued";
          // Persist the operation ID before any native side effect.
          await this.save(s);
        }
        reply = await this.native({ op: "status", id: group.jobId });
        if (!reply.ok && reply.errorCode === "job-not-found") {
          const paths = await this.extractionPaths(s, group.itemIds);
          reply = await this.native({
            op: "start",
            id: group.jobId,
            secretId: group.secretId || group.id,
            paths,
          });
        }
        if (
          !reply.ok &&
          ["job-busy", "worker-capacity"].includes(reply.errorCode || "")
        ) {
          group.errorCode = undefined;
        } else if (
          !reply.ok &&
          [
            "job-state-invalid",
            "job-state-failed",
            "job-conflict",
            "internal-error",
          ].includes(reply.errorCode || "")
        ) {
          group.errorCode = "unknown_job"; // Preserve the operation ID; its outcome is ambiguous.
        } else if (
          !reply.ok ||
          !reply.status ||
          !["queued", "extracting", "complete", "failed"].includes(reply.status)
        ) {
          group.status = "failed";
          group.errorCode = extractionError(reply.errorCode);
        } else {
          group.status = reply.status;
          group.errorCode = reply.errorCode
            ? extractionError(reply.errorCode)
            : undefined;
          group.outputDir =
            reply.status === "complete" && typeof reply.outputDir === "string"
              ? reply.outputDir
              : undefined;
          if (group.status === "complete")
            completedSecrets.push(group.secretId || group.id);
        }
      } catch (error) {
        const code =
          error instanceof Error ? error.message : "helper_unavailable";
        // A lost start reply may already have launched a worker. Keep the same ID.
        if (code === "helper_unavailable") {
          group.errorCode = code;
          changed = true;
          break; // One unreachable host must not stall the queue once per archive.
        } else {
          group.status = "failed";
          group.errorCode =
            code === "source_unavailable" ? code : "extraction_failed";
        }
      }
      changed = true;
    }
    if (changed) {
      this.queueSecretCleanup(s, completedSecrets);
      await this.save(s);
      await this.cleanSecrets(s);
    }
  }

  handleRequest(request: Request, senderTabId?: number): Promise<Response> {
    if (request.type === "QC_COMMAND")
      return this.command(request.command).then(
        (state) => ({ ok: true, state: structuredClone(state) }),
        async (error) => ({
          ok: false,
          state: structuredClone(await this.load().catch(() => initialState())),
          error: error instanceof Error ? error.message : "背景處理失敗",
        }),
      );
    return this.serial(async () => {
      try {
        if (request.type === "QC_GET") {
          const s = await this.load();
          if (s.externalDownloadId !== undefined || s.externalWaitReason) {
            const external = await this.findExternal(
              new Set(
                s.items.flatMap((i) =>
                  i.downloadId === undefined ? [] : [i.downloadId],
                ),
              ),
              s.externalDownloadId,
              s.detachedDownloadIds,
            );
            if (external) await this.waitForExternal(s, external);
            else {
              this.forgetExternalTransfer(s);
              s.externalDownloadId = undefined;
              s.externalWaitReason = undefined;
              s.externalTransfer = undefined;
              s.detachedDownloadIds = [];
              await this.save(s);
              if (s.running && !this.active(s, "katfile")) await this.pump(s);
            }
          }
          for (const item of activeQueueItems(s)) {
            if (item.status === "downloading" && item.downloadId !== undefined)
              await (item.gallery
                ? this.syncGalleryDownload(s, item)
                : this.syncDownload(s, item));
          }
          await this.syncExtractions(await this.load());
          await this.arm(await this.load(), true);
          return { ok: true, state: structuredClone(await this.load()) };
        }
        if (request.type === "QC_FIND_DOWNLOADS") {
          const s = await this.load();
          const item = this.manualDownloadItem(s, request.id);
          return { ok: true, downloads: await this.manualDownloads(s, item) };
        }
        return {
          ok: true,
          state: await this.observe(request.observation, senderTabId),
        };
      } catch (e) {
        return {
          ok: false,
          state: structuredClone(await this.load().catch(() => initialState())),
          error: e instanceof Error ? e.message : "背景處理失敗",
        };
      }
    });
  }
  command(command: Command): Promise<AppState> {
    const requestedPauseEpoch = this.pauseEpoch;
    const galleryControl = command.kind === "pause" || command.kind === "start";
    if (command.kind === "pause") {
      this.pauseEpoch++;
      for (const controller of this.manifestRequests.values()) controller.abort();
    }
    const controlGeneration = galleryControl
      ? ++this.galleryControlRequested
      : this.galleryControlRequested;
    return this.serial(() => {
      if (galleryControl) this.galleryControlApplied = controlGeneration;
      return this.doCommand(command, requestedPauseEpoch);
    });
  }
  private async doCommand(c: Command, requestedPauseEpoch: number): Promise<AppState> {
    let s = await this.load();
    switch (c.kind) {
      case "add": {
        if (
          c.extraction &&
          (typeof c.extraction.password !== "string" ||
            c.extraction.password.length > 1024 ||
            /[\0\r\n]/.test(c.extraction.password))
        )
          throw new Error("invalid_archive");
        if (c.extraction && c.urls.some((raw) => parseGallerySource(raw)))
          throw new Error("gallery_extraction_not_supported");
        const sources = c.urls.map((raw) => {
          const url = normalizeSource(raw);
          return { url, key: sourceKey(url ?? "") };
        });
        const missing = new Set(sources.filter(({ url }) => url).map(({ key }) => key));
        const existingByKey = new Map<string, QueueItem>();
        const officialMode = c.ehentaiMode !== "reader";
        for (const item of s.items) {
          if (!missing.size) break;
          const key = sourceKey(item.sourceUrl);
          if (!missing.has(key)) continue;
          if (key.startsWith("ehentai:") && Boolean(item.ehArchive) !== officialMode)
            continue;
          missing.delete(key);
          existingByKey.set(key, item);
        }

        const additions: QueueItem[] = [];
        let requeuedReader = false;
        for (const { url, key } of sources) {
          if (!url) continue;
          const gallery = parseGallerySource(url);
          const ehentai = gallery?.site === "ehentai";
          const officialArchive = ehentai && officialMode;
          const existing = existingByKey.get(key);
          if (existing) {
            if (
              ehentai &&
              !officialArchive &&
              c.ehentaiBrowserFallback === true &&
              existing.sourceUrl === url &&
              this.p.gallery?.ehentaiImageRoute &&
              canRetryEhentaiReaderInTab(existing)
            ) {
              this.requeueEhentaiReaderInTab(s, existing);
              requeuedReader = true;
            }
            continue;
          }
          if (!missing.delete(key)) continue;
          const at = this.p.now();
          const suppliedTitle = ehentai ? c.titles?.[url] : undefined;
          const title = typeof suppliedTitle === "string"
            ? suppliedTitle.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 300)
            : "";
          const manualArchive = gallery?.site === "nhentai";
          additions.push({
            id: crypto.randomUUID(),
            sourceUrl: url,
            title: title || (ehentai ? `E-Hentai #${gallery.id}` : url),
            status: manualArchive ? "blocked" : "queued",
            reason: manualArchive ? "gallery_manual_archive" : undefined,
            ...(officialArchive
              ? { ehArchive: {} }
              : gallery
              ? {
                  gallery: {
                    id: gallery.id,
                    completed: 0,
                    ...(ehentai && c.ehentaiBrowserFallback === true ? { allowReaderTab: true as const } : {}),
                    output: manualArchive
                      ? undefined
                      : this.p.gallery?.archive || gallery.site !== "hitomi" ? "zip" : "pages",
                  },
                }
              : {}),
            createdAt: at,
            updatedAt: at,
            events: [{ at, message: "已加入佇列" }],
          });
        }
        if (c.extraction) {
          const keys = new Set(sources.map(({ key }) => key));
          const selected = [...s.items, ...additions].filter((i) =>
            keys.has(sourceKey(i.sourceUrl)),
          );
          const groups = selected.some(
            (item) =>
              new URL(item.sourceUrl).pathname.split("/").filter(Boolean)
                .length < 2,
          )
            ? [
                {
                  id: crypto.randomUUID(),
                  itemIds: selected.map((i) => i.id),
                  status: "waiting" as const,
                  unresolved: true,
                  secretId: undefined as string | undefined,
                },
              ]
            : planExtractions(selected);
          if (!groups.length || groups.length > 100) throw new Error("invalid_archive");
          const selectedIds = new Set(groups.flatMap((group) => group.itemIds));
          const superseded = new Set(
            (s.extractions || []).filter((old) => old.itemIds.some((id) => selectedIds.has(id))),
          );
          for (const old of superseded) {
            if (old.status !== "failed" && old.status !== "complete")
              throw new Error("invalid_archive");
          }
          const ping = await this.native({ op: "ping" });
          if (!ping.ok || !ping.sevenZipAvailable)
            throw new Error("engine_unavailable");
          const stored: string[] = [];
          try {
            for (const group of groups) {
              const reply = await this.native({
                op: "store-secret",
                id: group.id,
                password: c.extraction.password,
              });
              if (!reply.ok) throw new Error("extraction_failed");
              stored.push(group.id);
              group.secretId = group.id;
            }
          } catch (error) {
            for (const id of stored)
              try {
                await this.native({ op: "forget-secret", id });
              } catch {
                /* encrypted orphan only */
              }
            throw error;
          }
          s.extractions = [
            ...(s.extractions || []).filter((old) => !superseded.has(old)),
            ...groups,
          ];
          this.queueSecretCleanup(s, Array.from(superseded, (g) => g.secretId || g.id));
          s.nativeHelper = { available: true, engineAvailable: true };
        }
        s.items.push(...additions);
        if ((additions.length || requeuedReader) && !s.running && !s.activeId) {
          s.cycleStartedAt = undefined;
          s.cycleNotifiedAt = undefined;
        }
        await this.save(s);
        if (c.extraction) await this.syncExtractions(s);
        if ((additions.length || requeuedReader) && s.running) await this.pump(s);
        else await this.arm(s);
        return structuredClone(await this.load());
      }
      case "start": {
        if (
          !s.running &&
          !s.activeId &&
          s.items.some((item) => item.status === "queued")
        ) {
          s.cycleStartedAt = this.p.now();
          s.cycleNotifiedAt = undefined;
        }
        s.running = true;
        if (s.pausedLanes?.length) {
          const limited = new Set(s.items.filter((item) => item.reason === "gallery_rate_limited").map(queueLane));
          s.pausedLanes = s.pausedLanes.filter((lane) => limited.has(lane));
        }
        if (!s.cycleStartedAt) s.cycleStartedAt = this.p.now();
        await this.save(s);
        for (const item of activeQueueItems(s)) {
          if (item.ehArchive && item.downloadId === undefined)
            await this.recoverEhentaiDownload(s, item);
          else if (item.gallery && item.downloadId === undefined) {
            if (item.status === "waiting")
              await this.resumeWaitingGallery(s, item);
            else await this.startGalleryPage(s, item, true);
          }
        }
        await this.pump(s);
        return structuredClone(await this.load());
      }
      case "pause":
        s.running = false;
        await this.save(s);
        await this.arm(s);
        return structuredClone(s);
      case "move": {
        const i = s.items.findIndex((x) => x.id === c.id);
        if (i < 0 || s.items[i].status !== "queued")
          throw new Error("只能重排待執行項目");
        const pending = s.items
          .map((item, index) => ({ item, index }))
          .filter((x) => x.item.status === "queued" && queueLane(x.item) === queueLane(s.items[i]));
        const position = pending.findIndex((x) => x.index === i);
        const j = pending[position + c.direction]?.index;
        if (j !== undefined)
          [s.items[i], s.items[j]] = [s.items[j], s.items[i]];
        await this.save(s);
        return structuredClone(s);
      }
      case "remove": {
        const item = s.items.find((x) => x.id === c.id);
        const forgetUncertain =
          c.confirmUncertain === true &&
          !!item?.gallery &&
          item.status === "blocked" &&
          item.downloadId === undefined &&
          item.action?.kind === "download";
        const removableGallery =
          !!item?.gallery &&
          item.status === "blocked" &&
          item.downloadId === undefined &&
          (item.action?.kind !== "download" || forgetUncertain);
        const removedActiveGallery =
          removableGallery && !!item && this.isActive(s, item);
        const removableSource = !!item && !item.gallery;
        const removedActiveSource = removableSource && !!item && this.isActive(s, item);
        if (
          !item ||
          (this.isActive(s, item) && !removableGallery && !removableSource) ||
          s.extractions?.some(
            (g) =>
              g.itemIds.includes(c.id) &&
              ["queued", "extracting"].includes(g.status),
          )
        )
          throw new Error("無法移除目前執行項目");
        if (removableSource) {
          // Removing a reminder never controls the actual Chrome download.
          // Keep only its ID to prevent the next queued source running in parallel.
          if (item.downloadId !== undefined && item.status !== "complete") {
            const key = item.ehArchive ? "detachedEhentaiDownloadIds" : "detachedDownloadIds";
            s[key] = [...new Set([...(s[key] || []), item.downloadId])];
          }
          if (
            removedActiveSource &&
            s.externalDownloadId !== undefined &&
            (await this.manualDownloads(s, item)).some(
              (d) => d.id === s.externalDownloadId,
            )
          )
            s.detachedDownloadIds = [
              ...new Set([
                ...(s.detachedDownloadIds || []),
                s.externalDownloadId,
              ]),
            ];
          if (
            s.externalDownloadId !== undefined &&
            s.detachedDownloadIds?.includes(s.externalDownloadId)
          )
            s.externalTransfer = undefined;
          if (
            removedActiveSource &&
            (item.action?.kind === "download" || item.ehArchive?.openedAt !== undefined) &&
            item.downloadId === undefined
          )
            this.pauseLane(s, queueLane(item));
        }
        this.deactivate(s, item);
        // Forgetting uncertain bookkeeping never retries, cancels, deletes files,
        // or starts the following item. The user must inspect Chrome first.
        if (forgetUncertain) this.pauseLane(s, queueLane(item));
        if (item.gallery) await this.releaseGalleryBlob(item);
        const archiveKey = item.gallery?.archive?.key || item.id;
        const cleanupArchive =
          item.gallery?.output === "zip" && !forgetUncertain
            ? this.p.gallery?.archive
                ?.cleanup(archiveKey)
                .catch(() => undefined)
            : undefined;
        s.items = s.items.filter((x) => x.id !== c.id);
        const canceled = (s.extractions || []).filter(
          (g) => g.itemIds.includes(c.id) && g.status !== "complete",
        );
        s.extractions = s.extractions
          ?.filter((g) => !canceled.includes(g))
          .map((g) => ({
            ...g,
            itemIds: g.itemIds.filter((id) => id !== c.id),
          }))
          .filter((g) => g.itemIds.length);
        this.queueSecretCleanup(
          s,
          canceled.map((g) => g.secretId || g.id),
        );
        await this.save(s);
        await cleanupArchive;
        await this.cleanSecrets(s);
        if ((removedActiveGallery || removedActiveSource) && s.running)
          await this.pump(s);
        else await this.arm(s);
        return structuredClone(await this.load());
      }
      case "use-ehentai-tab": {
        const item = s.items.find((candidate) => candidate.id === c.id);
        if (!item || !canRetryEhentaiReaderInTab(item) || !this.p.gallery?.ehentaiImageRoute)
          throw new Error("gallery_reader_tab_required");
        return this.retryEhentaiReaderInTab(s, item);
      }
      case "retry": {
        let item = s.items.find((x) => x.id === c.id);
        if (!item || !["failed", "blocked"].includes(item.status))
          throw new Error("只能重試失敗或暫停項目");
        if (canRetryEhentaiReaderInTab(item) && this.p.gallery?.ehentaiImageRoute)
          return this.retryEhentaiReaderInTab(s, item);
        if (item.reason === "gallery_manual_archive" ||
            item.reason === "gallery_content_warning" ||
            item.reason === "gallery_reader_tab_required")
          return this.focusItem(s, item.id);
        if (this.awaitingEhentaiDownload(s, item)) {
          await this.recoverEhentaiDownload(s, item);
          const current = await this.load();
          const pending = current.items.find((x) => x.id === item!.id)!;
          if (this.awaitingEhentaiDownload(current, pending))
            await this.openEhentaiArchive(current, pending);
          return structuredClone(await this.load());
        }
        if (
          item.gallery &&
          item.action?.kind === "download" &&
          item.downloadId === undefined
        ) {
          await this.recoverGalleryHandoff(s, item);
          s = await this.load();
          item = s.items.find((x) => x.id === c.id)!;
          if (item.status !== "blocked" || item.downloadId !== undefined)
            throw new Error(
              "已找到交接中的圖庫圖片下載，請先核對其狀態後再操作",
            );
          throw new Error("圖庫圖片交接結果仍未知；不會重新發起下載");
        }
        if (item.action?.kind === "download" && item.downloadId === undefined) {
          await this.recoverHandoff(s, item);
          s = await this.load();
          item = s.items.find((x) => x.id === c.id)!;
          if (item.status !== "blocked" || item.downloadId !== undefined)
            throw new Error(
              "已找到交接中的 Chrome 下載，請先核對其狀態後再操作",
            );
          throw new Error("交接結果仍未知，請先重新核對；不會重新發起下載");
        }
        if (item.downloadId !== undefined) {
          const [d] = await this.p.downloads.search({ id: item.downloadId });
          if (!d)
            throw new Error(
              "Chrome 找不到原下載紀錄，結果仍未知；請先人工核對，不會重新下載",
            );
          if (d.state === "complete") {
            // An interrupted transfer may have finished in Chrome since our last snapshot.
            if (item.status === "failed") item.status = "blocked";
            if (item.gallery) await this.syncGalleryDownload(s, item);
            else await this.syncDownload(s, item);
            return structuredClone(await this.load());
          }
          if (
            d.state === "in_progress" ||
            (d.state === "interrupted" && d.canResume)
          )
            throw new Error(
              "Chrome 仍保留可續傳下載；請先在 Chrome 取消舊下載，或恢復並等它完成，再重新核對",
            );
        }
        if (
          item.gallery?.output === "zip" &&
          item.reason === "gallery_archive_missing" &&
          item.downloadId === undefined &&
          item.action?.kind !== "download" &&
          item.gallery.archive
        ) {
          await this.p.gallery?.archive
            ?.cleanup(item.gallery.archive.key)
            .catch(() => undefined);
          item.gallery.archive = undefined;
        }
        this.requeueDownload(s, item);
        if (item.ehArchive) item.ehArchive.openedAt = undefined;
        this.event(item, "已重新排入佇列");
        await this.save(s);
        if (s.running) await this.pump(s);
        else await this.arm(s);
        return structuredClone(await this.load());
      }
      case "recheck": {
        const item = s.items.find((x) => x.id === c.id);
        if (!item || item.status !== "blocked")
          throw new Error("項目目前不是暫停狀態");
        if (item.reason === "gallery_content_warning" || item.reason === "gallery_reader_tab_required")
          return this.focusItem(s, item.id);
        if (this.awaitingEhentaiDownload(s, item)) {
          await this.recoverEhentaiDownload(s, item);
          await this.arm(await this.load());
          return structuredClone(await this.load());
        }
        if (item.gallery && item.downloadId === undefined && item.action?.kind !== "download") {
          const source = parseGallerySource(item.sourceUrl);
          if (source && source.id === item.gallery.id && source.site !== "nhentai" && this.p.gallery) {
            if (requestedPauseEpoch !== this.pauseEpoch) return structuredClone(s);
            const pending = this.manifestRequests.get(item.id);
            if (!pending || pending.signal.aborted) {
              const controller = new AbortController();
              this.manifestRequests.set(item.id, controller);
              void this.prepareGalleryManifest(
                item.id, item.gallery.id, source.site, source.url, controller,
                item.gallery.allowReaderTab, item.gallery.readerTab, "recheck",
              );
            }
            return structuredClone(s);
          }
        }
        item.reason = undefined;
        if (item.gallery && item.downloadId !== undefined)
          await this.syncGalleryDownload(s, item);
        else if (item.gallery && item.action?.kind === "download")
          await this.recoverGalleryHandoff(s, item);
        else if (item.gallery) {
          // Invalid, manual-only, or unavailable sources cannot start a request.
          await this.refreshGalleryManifest(s, item, { error: new Error("gallery_request_failed") });
          return structuredClone(await this.load());
        } else if (item.downloadId !== undefined)
          await this.syncDownload(s, item);
        else if (item.action?.kind === "download")
          await this.recoverHandoff(s, item);
        else if (item.tabId !== undefined) {
          try {
            const tab = await this.p.tabs.get(item.tabId);
            if (!tab.url || !this.isSourceFor(item, tab.url)) throw new Error();
            item.status = "preparing";
            await this.save(s);
            await this.p.tabs.send(item.tabId, { type: "QC_OBSERVE" });
          } catch {
            item.status = "blocked";
            item.reason = "無法重新觀察來源分頁，請人工檢查";
          }
        }
        this.event(item, "已重新核對");
        await this.save(s);
        if (s.running) await this.pump(s);
        else await this.arm(s);
        return structuredClone(await this.load());
      }
      case "adopt-download": {
        const item = this.manualDownloadItem(s, c.id);
        const candidates = await this.manualDownloads(s, item);
        if (
          !Number.isSafeInteger(c.downloadId) ||
          !candidates.some((d) => d.id === c.downloadId)
        )
          throw new Error("這筆下載已不符合核對條件，請重新檢查");
        item.downloadId = c.downloadId;
        item.status = "downloading";
        item.reason = undefined;
        if (s.externalDownloadId === c.downloadId) {
          s.externalDownloadId = undefined;
          s.externalWaitReason = undefined;
          s.externalTransfer = undefined;
        }
        this.event(item, `已由你確認並連結 Chrome 下載 #${c.downloadId}`);
        await this.save(s);
        if (item.gallery) await this.syncGalleryDownload(s, item);
        else await this.syncDownload(s, item);
        await this.arm(await this.load());
        return structuredClone(await this.load());
      }
      case "clear-complete": {
        // A completed download may still be needed by an unfinished extraction.
        const completedSecrets: string[] = [];
        const required = new Set<string>();
        for (const group of s.extractions || []) {
          if (group.status === "complete") completedSecrets.push(group.secretId || group.id);
          else for (const id of group.itemIds) required.add(id);
        }
        s.items = s.items.filter((item) => item.status !== "complete" || required.has(item.id));
        const retained = new Set(s.items.map((item) => item.id));
        s.extractions = s.extractions?.filter((group) => group.itemIds.some((id) => retained.has(id)));
        this.queueSecretCleanup(s, completedSecrets);
        await this.save(s);
        await this.cleanSecrets(s);
        await this.arm(s);
        return structuredClone(s);
      }
      case "check-helper": {
        try {
          const r = await this.native({ op: "ping" });
          s.nativeHelper = {
            available: r.ok,
            engineAvailable: !!r.sevenZipAvailable,
          };
        } catch {
          s.nativeHelper = { available: false };
        }
        await this.save(s);
        return structuredClone(s);
      }
      case "retry-extraction": {
        const group = s.extractions?.find((g) => g.id === c.id);
        if (!group || group.status !== "failed")
          throw new Error("extraction_failed");
        const oldSecret = group.secretId || group.id;
        if (c.password !== undefined) {
          if (
            typeof c.password !== "string" ||
            c.password.length > 1024 ||
            /[\0\r\n]/.test(c.password)
          )
            throw new Error("invalid_archive");
          const secretId = crypto.randomUUID();
          const reply = await this.native({
            op: "store-secret",
            id: secretId,
            password: c.password,
          });
          if (!reply.ok) throw new Error("extraction_failed");
          group.secretId = secretId;
        }
        group.status = "waiting";
        group.jobId = undefined;
        group.errorCode = undefined;
        group.outputDir = undefined;
        this.queueSecretCleanup(s, c.password !== undefined ? [oldSecret] : []);
        await this.save(s);
        await this.cleanSecrets(s);
        await this.syncExtractions(s);
        await this.arm(s);
        return structuredClone(s);
      }
      case "settings":
        if (
          c.settings.language !== undefined &&
          !isLanguagePreference(c.settings.language)
        )
          throw new Error("語言設定無效");
        s.settings = { ...s.settings, ...c.settings };
        await this.save(s);
        return structuredClone(s);
      case "focus":
        return this.focusItem(s, c.id);
      case "open-manager": {
        const hash = c.section === "reconcile" && typeof c.itemId === "string" && c.itemId
          ? `#reconcile=${encodeURIComponent(c.itemId)}`
          : c.section ? `#${c.section}` : "";
        await this.p.tabs.create(this.p.getUrl(`manager.html${hash}`));
        return structuredClone(s);
      }
      case "open-downloads":
        await this.p.tabs.create("chrome://downloads/");
        return structuredClone(s);
      case "show-file": {
        const item = s.items.find((x) => x.id === c.id);
        const downloadId = item?.gallery
          ? item.gallery.lastDownloadId
          : item?.downloadId;
        if (downloadId !== undefined) await this.p.downloads.show(downloadId);
        return structuredClone(s);
      }
      case "test-notification":
        await this.notify(s, "QueueCat 測試通知", "通知設定正常。");
        return structuredClone(s);
    }
  }
  private async focusItem(s: AppState, id: string): Promise<AppState> {
    const item = s.items.find((x) => x.id === id);
    if (!item) throw new Error("找不到佇列項目");
    if (item.reason === "gallery_manual_archive" ||
        item.reason === "gallery_content_warning" ||
        item.reason === "gallery_reader_tab_required") {
      const source = parseGallerySource(item.sourceUrl);
      const expectedSite = item.reason === "gallery_manual_archive" ? "nhentai" : "ehentai";
      if (source?.site !== expectedSite) throw new Error("invalid_gallery");
      await this.p.tabs.create(source.url);
      return structuredClone(s);
    }
    if (item.ehArchive) {
      if (item.downloadId !== undefined) await this.p.tabs.create("chrome://downloads/");
      else if (this.awaitingEhentaiDownload(s, item)) await this.openEhentaiArchive(s, item);
      else await this.p.tabs.create(item.sourceUrl);
      return structuredClone(await this.load());
    }
    const reconnect =
      s.running &&
      !item.gallery &&
      this.isActive(s, item) &&
      ["preparing", "waiting", "verification", "blocked"].includes(
        item.status,
      ) &&
      item.downloadId === undefined &&
      item.action?.kind !== "download";
    if (
      item.gallery &&
      item.status === "blocked" &&
      (item.action?.kind === "download" || item.downloadId !== undefined)
    ) {
      await this.p.tabs.create("chrome://downloads/");
      return structuredClone(s);
    }
    if (item.tabId !== undefined) {
      let tab: { url?: string } | undefined;
      try {
        tab = await this.p.tabs.get(item.tabId);
      } catch {
        /* 原分頁已關閉，重新建立來源分頁供使用者查看。 */
      }
      if (tab?.url && this.isSourceFor(item, tab.url)) {
        if (reconnect && this.shouldMigrateSourceTab(item, tab.url)) {
          await this.reconnectSource(s, item, undefined, true);
          await this.p.tabs.update(item.tabId, {
            url: item.sourceUrl,
            active: true,
          });
          return structuredClone(s);
        }
        await this.p.tabs.update(item.tabId, { active: true });
        if (reconnect) await this.reconnectSource(s, item, tab.url);
        return structuredClone(s);
      }
    }
    if (
      !reconnect &&
      !item.gallery &&
      this.isActive(s, item) &&
      !["downloading", "handoff", "blocked", "failed", "complete"].includes(
        item.status,
      )
    ) {
      await this.block(
        s,
        item,
        "原工作分頁已關閉；重新開啟後請使用「重新核對」",
      );
    }
    let tab: { id?: number };
    try {
      tab = await this.p.tabs.create(item.sourceUrl, false);
    } catch {
      throw new Error("無法重新開啟原始 Katfile 分頁");
    }
    if (tab.id === undefined) throw new Error("Chrome 未回傳新分頁識別碼");
    item.tabId = tab.id;
    await this.save(s);
    await this.p.tabs.update(tab.id, { active: true });
    if (reconnect) await this.reconnectSource(s, item);
    return structuredClone(s);
  }
  private async reconnectSource(
    s: AppState,
    item: QueueItem,
    existingUrl?: string,
    waitForLoad = false,
  ): Promise<void> {
    // 呼叫端已核對來源與交接狀態；保留免費步驟 action，避免重新送出同一步驟。
    item.status = "preparing";
    item.reason = undefined;
    item.waitUntil = undefined;
    this.unknownSince.delete(item.id);
    item.events = item.events.filter(
      (e) => e.message !== "頁面狀態尚未辨識（等待判定）",
    );
    this.event(item, "已重新核對");
    await this.save(s);
    await this.arm(s);
    if (waitForLoad) return;
    try {
      await this.p.tabs.send(item.tabId!, { type: "QC_OBSERVE" });
    } catch {
      // 新頁面載入後會主動回報。既有頁面的舊腳本可能因外掛重載而失效，
      // 僅在訊息無法送達時重載已核對的來源網址，讓 Chrome 載入新版腳本。
      if (existingUrl) {
        try {
          await this.p.tabs.update(item.tabId!, { url: existingUrl });
        } catch {
          await this.block(s, item, "無法重新觀察來源分頁，請人工檢查");
        }
      }
    }
  }
  private requeueEhentaiReaderInTab(s: AppState, item: QueueItem): void {
    item.gallery!.allowReaderTab = true;
    item.gallery!.readerTab = true;
    this.requeueDownload(s, item);
    this.event(item, "已排入作品分頁重試");
  }
  private async retryEhentaiReaderInTab(s: AppState, item: QueueItem): Promise<AppState> {
    this.requeueEhentaiReaderInTab(s, item);
    await this.save(s);
    if (s.running) await this.pump(s);
    else await this.arm(s);
    return structuredClone(await this.load());
  }
  private requeueDownload(s: AppState, item: QueueItem): void {
    this.manifestRequests.get(item.id)?.abort();
    if (item.reason === "gallery_rate_limited") {
      s.pausedLanes = s.pausedLanes?.filter((lane) => lane !== queueLane(item));
      if (queueLane(item) === "ehentai" && s.ehPacing?.consecutiveBans) {
        s.ehPacing = { ...s.ehPacing, consecutiveBans: 0 };
      }
    }
    this.deactivate(s, item);
    this.unknownSince.delete(item.id);
    item.status = "queued";
    item.reason = undefined;
    item.tabId = undefined;
    item.downloadId = undefined;
    item.action = undefined;
    item.waitUntil = undefined;
    item.bytesReceived = undefined;
    item.totalBytes = undefined;
    item.speed = undefined;
    item.downloadPaused = undefined;
    item.canResume = undefined;
  }
  private async canRetryAutomatically(item: QueueItem): Promise<boolean> {
    if (item.downloadId === undefined) return true;
    // 確認先前交接的檔案已明確中斷，且 Chrome 無法續傳。
    const [download] = await this.p.downloads
      .search({ id: item.downloadId })
      .catch(() => []);
    return (
      download?.id === item.downloadId &&
      download.byExtensionId === this.p.extensionId &&
      download.url === item.action?.expectedUrl &&
      download.state === "interrupted" &&
      download.canResume === false &&
      (!download.danger || ["safe", "accepted"].includes(download.danger)) &&
      isRetryableChromeError(download.error)
    );
  }
  private laneAvailable(s: AppState, lane: QueueLane): boolean {
    return !s.activeIds?.[lane] && !s.pausedLanes?.includes(lane);
  }
  private async pump(s: AppState): Promise<void> {
    if (this.pumping) return;
    if (!s.running) {
      await this.arm(s);
      return;
    }

    this.pumping = true;
    try {
      let mayScheduleRetries = true;
      const waiting = new Set<QueueLane>();
      while (this.galleryArchiveControlCurrent(s)) {
        const next = s.items.find((item) => {
          const lane = queueLane(item);
          return item.status === "queued" && !waiting.has(lane) && this.laneAvailable(s, lane);
        });
        if (next) {
          await this.startQueuedItem(s, next);
          // Cooldowns and external downloads leave the next item queued.
          if (next.status === "queued") waiting.add(queueLane(next));
          continue;
        }

        const ordinaryWork = s.items.some(
          (item) => item.status === "queued" && !s.pausedLanes?.includes(queueLane(item)),
        ) || activeQueueItems(s).some((item) => item.status !== "blocked");
        if (ordinaryWork || !mayScheduleRetries) break;
        mayScheduleRetries = false;
        const retry: QueueItem[] = [];
        for (const item of s.items.filter(isAutomaticRetryCandidate)) {
          if (!this.galleryArchiveControlCurrent(s)) return;
          if (this.laneAvailable(s, queueLane(item)) && await this.canRetryAutomatically(item))
            retry.push(item);
        }
        if (!this.galleryArchiveControlCurrent(s)) return;
        if (!retry.length) break;
        if (s.cycleNotifiedAt !== undefined) {
          s.cycleStartedAt = this.p.now();
          s.cycleNotifiedAt = undefined;
        }
        for (const item of retry) {
          item.autoRetried = true;
          this.requeueDownload(s, item);
          this.event(item, "已排入一次自動重試");
        }
        // 重排和消耗重試次數一起保存，背景重啟也不會重複重排。
        await this.save(s);
      }

      if (this.galleryArchiveControlCurrent(s) &&
          !activeQueueItems(s).length &&
          !s.items.some((item) => item.status === "queued" && !s.pausedLanes?.includes(queueLane(item)))) {
        s.running = false;
        const cycleComplete = !s.pausedLanes?.length &&
          s.items.length > 0 && s.items.every((item) => isTerminal(item.status));
        const notifyCycle = cycleComplete && !s.cycleNotifiedAt && s.settings.notifications;
        if (cycleComplete) s.cycleNotifiedAt = this.p.now();
        await this.save(s);
        if (notifyCycle)
          await this.notify(
            s,
            "QueueCat 佇列已完成",
            s.items.some((item) => item.gallery || item.ehArchive)
              ? "QueueCat 佇列已完成"
              : "本輪 Katfile 下載工作已結束。",
            `queuecat-cycle-${s.cycleStartedAt || s.cycleNotifiedAt}`,
          );
      }
      await this.arm(s);
    } finally {
      this.pumping = false;
    }
  }
  private async refreshDetachedEhentaiDownloads(s: AppState): Promise<boolean> {
    if (!s.detachedEhentaiDownloadIds?.length) return false;
    const ids: number[] = [];
    for (const id of s.detachedEhentaiDownloadIds) {
      let download: DownloadRecord | undefined;
      try {
        [download] = await this.p.downloads.search({ id });
      } catch {
        // Keep all detached IDs for the next alarm, but let other lanes run.
        return true;
      }
      if (download?.state === "in_progress" || (download?.state === "interrupted" && download.canResume))
        ids.push(id);
    }
    if (ids.length !== s.detachedEhentaiDownloadIds.length) {
      s.detachedEhentaiDownloadIds = ids;
      await this.save(s);
    }
    return ids.length > 0;
  }
  private async startQueuedItem(s: AppState, item: QueueItem): Promise<void> {
    if (queueLane(item) === "ehentai" && await this.refreshDetachedEhentaiDownloads(s)) return;
    if (!this.galleryArchiveControlCurrent(s)) return;
    if (item.gallery) {
      await this.startGalleryPage(s, item, true);
      return;
    }
    if (item.ehArchive) {
      await this.openEhentaiArchive(s, item);
      return;
    }
    const ownIds = new Set(
      s.items.flatMap((i) =>
        i.downloadId === undefined ? [] : [i.downloadId],
      ),
    );
    const external = await this.findExternal(
      ownIds,
      s.externalDownloadId,
      s.detachedDownloadIds,
    );
    if (external) {
      await this.waitForExternal(s, external);
      return;
    }
    const hadExternal =
      s.externalDownloadId !== undefined || s.externalWaitReason !== undefined;
    this.forgetExternalTransfer(s);
    s.externalDownloadId = undefined;
    s.externalWaitReason = undefined;
    s.externalTransfer = undefined;
    if (hadExternal) await this.save(s);
    if (!this.galleryArchiveControlCurrent(s) || (s.hostNotBefore || 0) > this.p.now()) return;
    this.activate(s, item);
    item.status = "preparing";
    this.event(item, "正在準備來源分頁");
    await this.save(s);
    try {
      const tab = await this.p.tabs.create(item.sourceUrl, false);
      if (tab.id === undefined) throw new Error("Chrome 未回傳分頁識別碼");
      item.tabId = tab.id;
      await this.save(s);
      await this.arm(s);
    } catch (e) {
      await this.fail(s, item, `無法開啟來源分頁：${this.message(e)}`);
    }
  }
  private async findExternal(
    ownIds: Set<number>,
    knownId?: number,
    detachedIds: number[] = [],
  ): Promise<DownloadRecord | undefined> {
    for (const id of detachedIds) {
      const [detached] = await this.p.downloads.search({ id });
      if (detached && !ownIds.has(id) && detached.state === "in_progress")
        return detached;
    }
    if (
      knownId !== undefined &&
      !ownIds.has(knownId) &&
      !detachedIds.includes(knownId)
    ) {
      const [known] = await this.p.downloads.search({ id: knownId });
      if (
        known &&
        known.byExtensionId !== this.p.extensionId &&
        known.state === "in_progress" &&
        [known.url, known.finalUrl, known.referrer].some(
          (u) => !!u && this.isKatfileReference(u),
        )
      )
        return known;
    }
    const active = await this.p.downloads.search({ state: "in_progress" });
    return active.find(
      (d) =>
        !ownIds.has(d.id) &&
        !detachedIds.includes(d.id) &&
        d.byExtensionId !== this.p.extensionId &&
        d.state === "in_progress" &&
        [d.url, d.finalUrl, d.referrer].some(
          (u) => !!u && this.isKatfileReference(u),
        ),
    );
  }
  private awaitingEhentaiDownload(s: AppState, item: QueueItem): boolean {
    return (
      item.ehArchive?.openedAt !== undefined &&
      this.isActive(s, item) &&
      item.downloadId === undefined &&
      (item.status === "verification" || item.status === "blocked")
    );
  }
  private async openEhentaiArchive(s: AppState, item: QueueItem): Promise<void> {
    const url = ehentaiArchiveUrl(item.sourceUrl);
    this.activate(s, item);
    if (!url || !item.ehArchive) {
      await this.block(s, item, "E-Hentai 圖庫網址無效。");
      return;
    }
    if (item.tabId !== undefined) {
      const tabId = item.tabId;
      try {
        const tab = await this.p.tabs.get(tabId);
        if (isEhentaiArchivePage(item.sourceUrl, tab.url)) {
          await this.p.tabs.update(tabId, { active: true });
          return;
        }
      } catch {
        // The previous work tab may have been closed or replaced.
      }
    }
    item.tabId = undefined;
    item.ehArchive.openedAt ??= this.p.now();
    item.status = "verification";
    item.reason = EH_ARCHIVE_WAITING;
    this.event(item, EH_ARCHIVE_WAITING);
    // Save the time boundary before navigation, including for an already paid ZIP.
    await this.save(s);
    try {
      const tab = await this.p.tabs.create(url);
      if (tab.id === undefined) throw new Error();
      item.tabId = tab.id;
      await this.save(s);
      await this.arm(s);
    } catch {
      await this.block(s, item, "無法開啟 E-Hentai 官方下載頁。");
    }
  }
  private async ehentaiDownloads(
    s: AppState,
    item: QueueItem,
  ): Promise<DownloadRecord[]> {
    const openedAt = item.ehArchive?.openedAt;
    if (
      openedAt === undefined ||
      !Number.isFinite(openedAt) ||
      !this.awaitingEhentaiDownload(s, item)
    ) return [];
    const claimed = new Set([
      ...s.items.map((x) => x.downloadId),
      ...(s.detachedDownloadIds || []),
      ...(s.detachedEhentaiDownloadIds || []),
    ]);
    const records = await this.p.downloads.search({
      startedAfter: new Date(openedAt - 1).toISOString(),
    });
    return records.filter((d) =>
      !claimed.has(d.id) &&
      !d.byExtensionId &&
      Date.parse(d.startTime || "") >= openedAt &&
      isEhentaiArchiveCandidate(d, item.sourceUrl),
    );
  }
  private async recoverEhentaiDownload(s: AppState, item: QueueItem): Promise<void> {
    if (!this.awaitingEhentaiDownload(s, item)) return;
    const matching = (await this.ehentaiDownloads(s, item)).filter((d) =>
      isEhentaiArchiveDownload(item.sourceUrl, d),
    );
    if (matching.length > 1) {
      await this.block(s, item, EH_ARCHIVE_AMBIGUOUS);
      return;
    }
    const [download] = matching;
    if (!download) return;
    item.downloadId = download.id;
    item.status = "downloading";
    item.reason = undefined;
    this.event(item, "已連結 E-Hentai 官方 ZIP 下載。");
    await this.save(s);
    await this.syncDownload(s, item);
  }
  private manualDownloadItem(s: AppState, id: string): QueueItem {
    const item = s.items.find((i) => i.id === id);
    if (item?.ehArchive && this.awaitingEhentaiDownload(s, item)) return item;
    if (
      !item ||
      !!item.ehArchive ||
      !!item.gallery ||
      !this.isActive(s, item) ||
      item.status !== "blocked" ||
      item.downloadId !== undefined ||
      item.action?.kind === "download"
    )
      throw new Error("只能核對目前尚未交接的待處理項目");
    return item;
  }
  private async manualDownloads(
    s: AppState,
    item: QueueItem,
  ): Promise<DownloadCandidate[]> {
    const basename = (value: string) => value.split(/[\\/]/).pop() || "";
    if (item.ehArchive) {
      const records = await this.ehentaiDownloads(s, item);
      return records.flatMap((d) => {
        if (
          d.state === "interrupted" ||
          (d.danger && !["safe", "accepted"].includes(d.danger))
        ) return [];
        const url = new URL(d.finalUrl || d.url);
        return [{
          id: d.id,
          filename: basename(d.filename || "") || basename(url.pathname) || "ZIP",
          host: url.host,
          state: d.state,
          startTime: d.startTime!,
          bytesReceived: d.bytesReceived,
          totalBytes: d.totalBytes,
        }];
      });
    }
    const decode = (value: string) => {
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    };
    const sourceName = decode(
      new URL(item.sourceUrl).pathname.split("/").pop() || "",
    ).replace(/\.html$/i, "");
    const names = new Set(
      [sourceName, item.title]
        .filter((n) => n && !n.includes("://"))
        .map((n) => n.toLowerCase()),
    );
    const claimed = new Set(
      s.items.filter((i) => i.id !== item.id).map((i) => i.downloadId),
    );
    const records = await this.p.downloads.search({
      startedAfter: new Date(item.createdAt - 1).toISOString(),
    });
    return records.flatMap((d) => {
      let file = basename(d.filename || "");
      if (!file) {
        try {
          file = decode(basename(new URL(d.finalUrl || d.url).pathname));
        } catch {
          return [];
        }
      }
      const origin = [d.finalUrl, d.url].find(
        (u) => !!u && this.isKatfileReference(u),
      );
      if (
        claimed.has(d.id) ||
        !["in_progress", "complete"].includes(d.state) ||
        !Number.isFinite(Date.parse(d.startTime || "")) ||
        Date.parse(d.startTime!) < item.createdAt ||
        !origin ||
        !names.has(file.toLowerCase()) ||
        (d.danger && !["safe", "accepted"].includes(d.danger))
      )
        return [];
      return [
        {
          id: d.id,
          filename: file,
          host: new URL(origin).host,
          state: d.state as "in_progress" | "complete",
          startTime: d.startTime!,
          bytesReceived: d.bytesReceived,
          totalBytes: d.totalBytes,
        },
      ];
    });
  }
  private async waitForExternal(
    s: AppState,
    external: DownloadRecord,
  ): Promise<void> {
    if (s.detachedDownloadIds?.includes(external.id)) {
      if (
        s.externalDownloadId !== external.id ||
        s.externalTransfer ||
        s.externalWaitReason !== EXTERNAL_WAIT
      ) {
        this.forgetExternalTransfer(s, external.id);
        s.externalDownloadId = external.id;
        s.externalWaitReason = EXTERNAL_WAIT;
        s.externalTransfer = undefined;
        await this.save(s);
      }
      await this.arm(s, true);
      return;
    }
    const item =
      this.active(s, "katfile") ||
      s.items.find((x) => x.status === "queued" && queueLane(x) === "katfile");
    // A filename alone is ambiguous. Only reconnect a unique live download
    // whose source page carries this file's Katfile ID.
    const matchesSource = (d: DownloadRecord) =>
      [d.referrer, d.url, d.finalUrl].some(
        (url) =>
          !!url &&
          !!normalizeSource(url) &&
          !!item &&
          this.isSourceFor(item, url),
      );
    if (
      s.running &&
      item &&
      !item.gallery &&
      !item.ehArchive &&
      item.downloadId === undefined &&
      item.action?.kind !== "download" &&
      ["queued", "preparing", "waiting", "verification"].includes(
        item.status,
      ) &&
      external.state === "in_progress" &&
      matchesSource(external)
    ) {
      const matches = (
        await this.p.downloads.search({ state: "in_progress" })
      ).filter(
        (d) => !s.items.some((x) => x.downloadId === d.id) && matchesSource(d),
      );
      if (matches.length === 1 && matches[0].id === external.id) {
        this.activate(s, item);
        s.externalDownloadId = undefined;
        s.externalWaitReason = undefined;
        s.externalTransfer = undefined;
        item.downloadId = external.id;
        item.status = "downloading";
        item.reason = undefined;
        item.waitUntil = undefined;
        this.event(item, `已核對 Chrome 下載 #${external.id}`);
        await this.save(s);
        await this.syncDownload(s, item);
        await this.arm(s);
        return;
      }
    }
    // Missing source IDs must not leave a same-name item ready to download
    // again after the external transfer ends. Reuse the manual candidate checks.
    let needsConfirmation = false;
    if (
      s.running &&
      item &&
      !item.gallery &&
      item.downloadId === undefined &&
      item.action?.kind !== "download" &&
      ["queued", "preparing", "waiting", "verification"].includes(
        item.status,
      ) &&
      (await this.manualDownloads(s, item)).some((d) => d.id === external.id)
    ) {
      this.activate(s, item);
      item.status = "blocked";
      item.reason = MATCHING_DOWNLOAD;
      item.waitUntil = undefined;
      this.event(item, MATCHING_DOWNLOAD);
      needsConfirmation = true;
    }
    const transfer = {
      title:
        external.filename?.split(/[\\/]/).pop() ||
        new URL(external.url).pathname.split("/").pop() ||
        "Katfile",
      bytesReceived: external.bytesReceived,
      totalBytes: external.totalBytes,
      downloadPaused: external.paused || external.state === "interrupted",
      speed: this.updateTransferSpeed(external) ??
        (s.externalDownloadId === external.id ? s.externalTransfer?.speed : undefined),
    };
    const transferChanged =
      JSON.stringify(s.externalTransfer) !== JSON.stringify(transfer);
    s.externalTransfer = transfer;
    if (
      s.externalDownloadId === external.id &&
      s.externalWaitReason === EXTERNAL_WAIT
    ) {
      if (transferChanged || needsConfirmation) await this.save(s);
      await this.arm(s, true);
      return;
    }
    this.forgetExternalTransfer(s, external.id);
    s.externalDownloadId = external.id;
    s.externalWaitReason = EXTERNAL_WAIT;
    await this.save(s);
    await this.arm(s, true);
  }
  private isSourceFor(item: QueueItem, raw: string): boolean {
    try {
      const u = new URL(raw);
      return (
        u.protocol === "https:" &&
        !u.username &&
        !u.password &&
        isKatfileHost(u.hostname) &&
        sourceKey(item.sourceUrl) === sourceKey(raw)
      );
    } catch {
      return false;
    }
  }
  private shouldMigrateSourceTab(item: QueueItem, raw: string): boolean {
    const migrated = migrateLegacyKatfileSource(raw);
    if (migrated === raw) return false;
    try {
      // 只有已遷移至相同目標網域的項目才導航，避免其他來源的站方轉址循環。
      return new URL(migrated).hostname === new URL(item.sourceUrl).hostname;
    } catch {
      return false;
    }
  }
  private async observe(
    o: PageObservation,
    senderTabId?: number,
  ): Promise<AppState> {
    const s = await this.load();
    const item = this.active(s, "katfile");
    if (
      !item ||
      item.ehArchive ||
      item.tabId === undefined ||
      senderTabId !== item.tabId ||
      !this.isSourceFor(item, o.pageUrl)
    )
      return structuredClone(s);
    if (!s.running && item.status !== "downloading") return structuredClone(s);
    try {
      const actual = await this.p.tabs.get(senderTabId);
      if (!actual.url || !this.isSourceFor(item, actual.url))
        return structuredClone(s);
    } catch {
      return structuredClone(s);
    }
    if (
      item.status === "blocked" ||
      item.status === "downloading" ||
      item.status === "handoff"
    )
      return structuredClone(s);
    if (o.title && !["unknown", "verification"].includes(o.kind))
      item.title = o.title.trim().slice(0, 500);
    const external = await this.findExternal(
      new Set(
        s.items.flatMap((x) =>
          x.downloadId === undefined ? [] : [x.downloadId],
        ),
      ),
      s.externalDownloadId,
      s.detachedDownloadIds,
    );
    if (external) {
      await this.waitForExternal(s, external);
      return structuredClone(s);
    }
    const clearedExternal =
      s.externalDownloadId !== undefined || !!s.externalWaitReason;
    if (clearedExternal) {
      this.forgetExternalTransfer(s);
      s.externalDownloadId = undefined;
      s.externalWaitReason = undefined;
      await this.save(s);
    }
    if (o.kind !== "unknown") {
      this.unknownSince.delete(item.id);
      item.events = item.events.filter(
        (e) => e.message !== "頁面狀態尚未辨識（等待判定）",
      );
    }
    switch (o.kind) {
      case "unknown": {
        const previous = item.events.find(
          (e) => e.message === "頁面狀態尚未辨識（等待判定）",
        );
        const since =
          this.unknownSince.get(item.id) ?? previous?.at ?? this.p.now();
        this.unknownSince.set(item.id, since);
        if (!previous) this.event(item, "頁面狀態尚未辨識（等待判定）");
        if (this.p.now() - since >= UNKNOWN_GRACE)
          await this.block(s, item, o.reason || "無法辨識頁面狀態，請人工檢查");
        else {
          await this.save(s);
          await this.arm(s);
        }
        break;
      }
      case "free": {
        this.unknownSince.delete(item.id);
        const step = o.step ?? "download1";
        if (item.action?.kind === "free" && item.action.step === step) {
          if (this.p.now() - item.action.at >= FREE_ACTION_TIMEOUT)
            await this.block(
              s,
              item,
              `免費步驟 ${step} 已送出但結果未知；為避免重複點擊，請人工檢查後重試`,
            );
          return structuredClone(s);
        }
        if (
          item.action?.kind === "free" &&
          item.action.step === "download2" &&
          step === "download1"
        )
          return structuredClone(s);
        item.action = {
          id: crypto.randomUUID(),
          kind: "free",
          at: this.p.now(),
          step,
        };
        item.status = "preparing";
        this.event(item, `已記錄 ${step} 免費下載動作，通知來源頁執行一次`);
        await this.save(s);
        try {
          const reply = await this.p.tabs.send(item.tabId, {
            type: "QC_PAGE_ACTION",
            actionId: item.action.id,
            kind: "free",
            step,
          });
          if (
            !reply ||
            typeof reply !== "object" ||
            (reply as { ok?: boolean }).ok !== true
          ) {
            const error =
              (reply as { error?: string } | undefined)?.error ||
              "來源頁沒有確認免費步驟";
            await this.block(s, item, `免費步驟未執行：${error}`);
          }
        } catch {
          await this.block(s, item, "無法通知來源頁執行，為避免重複點擊已暫停");
        }
        break;
      }
      case "waiting": {
        if (
          typeof o.waitSeconds !== "number" ||
          !Number.isFinite(o.waitSeconds) ||
          o.waitSeconds <= 0
        ) {
          await this.block(
            s,
            item,
            "網站要求等待，但沒有可靠的剩餘時間；請查看來源頁。",
          );
          break;
        }
        const seconds = Math.min(
          24 * 3600,
          Math.max(1, Math.ceil(o.waitSeconds)),
        );
        const proposed = this.p.now() + seconds * 1000;
        const wasWaiting = item.status === "waiting";
        const previousDeadline = item.waitUntil;
        item.waitUntil =
          wasWaiting && previousDeadline
            ? Math.min(proposed, previousDeadline + 1000)
            : proposed;
        item.status = "waiting";
        item.reason = o.reason || "網站要求等待，倒數結束後重新確認。";
        s.hostNotBefore = item.waitUntil;
        if (
          !wasWaiting ||
          !previousDeadline ||
          Math.abs(item.waitUntil - previousDeadline) > 1000
        )
          this.event(
            item,
            `網站要求等待約 ${Math.max(0, Math.ceil((item.waitUntil - this.p.now()) / 1000))} 秒`,
          );
        await this.save(s);
        break;
      }
      case "verification":
        item.status = "verification";
        item.reason = o.reason || "需要完成網站驗證";
        const firstVerification = !item.events.some(
          (e) => e.message === "已通知需要完成網站驗證",
        );
        if (firstVerification) {
          this.event(item, item.reason);
          this.event(item, "已通知需要完成網站驗證");
        }
        await this.save(s);
        if (firstVerification && s.settings.notifications)
          await this.notify(
            s,
            "QueueCat 需要你協助",
            item.reason,
            `queuecat-verify-${item.id}`,
          );
        break;
      case "ready": {
        if (!o.finalUrl || !this.isVerifiedDownloadUrl(o.finalUrl)) {
          await this.block(s, item, "下載連結未通過 Katfile HTTPS 網域檢查");
          break;
        }
        if (item.action?.kind === "download" || item.downloadId !== undefined)
          break;
        const concurrent = await this.findExternal(
          new Set(
            s.items.flatMap((x) =>
              x.downloadId === undefined ? [] : [x.downloadId],
            ),
          ),
          s.externalDownloadId,
          s.detachedDownloadIds,
        );
        if (concurrent) {
          await this.waitForExternal(s, concurrent);
          break;
        }
        item.action = {
          id: crypto.randomUUID(),
          kind: "download",
          at: this.p.now(),
          expectedUrl: o.finalUrl,
        };
        item.status = "handoff";
        this.event(item, "已保存交接動作，交由 Chrome 下載");
        await this.save(s);
        try {
          const id = await this.p.downloads.download({
            url: o.finalUrl,
            conflictAction: "uniquify",
          });
          item.downloadId = id;
          item.status = "downloading";
          this.event(item, `Chrome 已接手下載 #${id}`);
          await this.save(s);
          await this.syncDownload(s, item);
        } catch (e) {
          await this.block(
            s,
            item,
            `Chrome 下載交接結果不明：${this.message(e)}；不會自動重送`,
          );
        }
        break;
      }
      case "failed":
        await this.fail(s, item, o.reason || "來源頁回報明確失敗");
        break;
    }
    await this.arm(s);
    return structuredClone(s);
  }
  private isVerifiedDownloadUrl(raw: string): boolean {
    try {
      const u = new URL(raw);
      return (
        u.protocol === "https:" &&
        isKatfileHost(u.hostname) &&
        !u.username &&
        !u.password
      );
    } catch {
      return false;
    }
  }
  private isKatfileReference(raw: string): boolean {
    try {
      return isKatfileHost(new URL(raw).hostname);
    } catch {
      return false;
    }
  }
  private message(e: unknown): string {
    return e instanceof Error ? e.message : "未知錯誤";
  }
  private async block(
    s: AppState,
    item: QueueItem,
    reason: string,
  ): Promise<void> {
    if (item.status === "blocked" && item.reason === reason) return;
    const notify = item.status !== "blocked" && s.settings.notifications;
    item.status = "blocked";
    item.reason = reason;
    this.event(item, `已暫停：${reason}`);
    await this.save(s);
    await this.arm(s);
    if (notify)
      await this.notify(
        s,
        "QueueCat 有項目待處理",
        reason,
        `queuecat-block-${item.id}`,
        !!item.gallery,
      );
  }
  private async fail(
    s: AppState,
    item: QueueItem,
    reason: string,
  ): Promise<void> {
    if (isTerminal(item.status)) return;
    item.status = "failed";
    item.reason = reason;
    this.event(item, `下載失敗：${reason}`);
    if (this.isActive(s, item)) {
      this.deactivate(s, item);
      if (queueLane(item) === "katfile") s.hostNotBefore = Math.max(s.hostNotBefore || 0, this.p.now() + HOST_GAP);
    }
    await this.save(s);
    if (s.running) await this.pump(s);
  }
  private matchesHandoff(item: QueueItem, download: DownloadRecord): boolean {
    const action = item.action;
    const startedAt = Date.parse(download.startTime || "");
    return action?.kind === "download" && action.expectedUrl === download.url &&
      download.byExtensionId === this.p.extensionId &&
      startedAt >= action.at && startedAt <= action.at + HANDOFF_WINDOW;
  }
  private canClaimHandoff(s: AppState, item: QueueItem, download: DownloadRecord): boolean {
    return !s.items.some((other) => other.id !== item.id && (
      other.downloadId === download.id ||
      (!isTerminal(other.status) && other.downloadId === undefined && this.matchesHandoff(other, download))
    ));
  }
  /** Chrome event, startup recovery, and watchdog all converge on persisted IDs. */
  onDownloadChanged(delta: DownloadDelta): Promise<AppState> {
    return this.serial(async () => {
      const s = await this.load();
      if (s.detachedEhentaiDownloadIds?.includes(delta.id)) {
        const waiting = await this.refreshDetachedEhentaiDownloads(s);
        if (s.running && !waiting) await this.pump(s);
        else await this.arm(s, true);
        return structuredClone(s);
      }
      const wasDetached = s.detachedDownloadIds?.includes(delta.id);
      if (wasDetached) {
        const [detached] = await this.p.downloads.search({ id: delta.id });
        if (
          !detached ||
          detached.state === "complete" ||
          detached.state === "interrupted"
        ) {
          s.detachedDownloadIds = s.detachedDownloadIds!.filter(
            (id) => id !== delta.id,
          );
          await this.save(s);
        }
      }
      const item = s.items.find((x) => x.downloadId === delta.id);
      if (item) {
        if (!isTerminal(item.status))
          await (item.gallery
            ? this.syncGalleryDownload(s, item)
            : this.syncDownload(s, item));
        await this.arm(await this.load());
        return structuredClone(await this.load());
      }
      if (s.externalDownloadId === delta.id) {
        const [external] = await this.p.downloads.search({ id: delta.id });
        if (!external || external.state !== "in_progress") {
          this.forgetExternalTransfer(s);
          s.externalDownloadId = undefined;
          s.externalWaitReason = undefined;
          s.externalTransfer = undefined;
          await this.save(s);
          if (s.running && !this.active(s, "katfile")) await this.pump(s);
          else if (s.running) {
            const active = this.active(s, "katfile");
            if (
              active &&
              !active.ehArchive &&
              !["downloading", "handoff", "blocked"].includes(active.status) &&
              active.tabId !== undefined
            ) {
              try {
                await this.p.tabs.send(active.tabId, { type: "QC_OBSERVE" });
              } catch {
                await this.block(
                  s,
                  active,
                  "外部下載完成，但來源分頁無法重新觀察",
                );
              }
            }
          }
        } else await this.arm(s);
        return structuredClone(await this.load());
      }
      const active = activeQueueItems(s);
      const handoffs = active.filter((item) => item.status === "handoff" && item.action?.kind === "download");
      const archive = (delta.state || delta.filename || delta.finalUrl)
        ? active.find((item) => this.awaitingEhentaiDownload(s, item))
        : undefined;
      if (handoffs.length || archive) {
        const [download] = await this.p.downloads.search({ id: delta.id });
        if (!download) return structuredClone(s);
        for (const item of handoffs.filter((item) => this.matchesHandoff(item, download))) {
          if (item.gallery) await this.recoverGalleryHandoff(s, item);
          else await this.recoverHandoff(s, item);
        }
        if (archive && isEhentaiArchiveDownload(archive.sourceUrl, download))
          await this.recoverEhentaiDownload(s, archive);
        await this.arm(s, true);
      }
      return structuredClone(await this.load());
    });
  }
  private async recoverHandoff(s: AppState, item: QueueItem): Promise<void> {
    const action = item.action;
    if (!action?.expectedUrl) {
      await this.block(s, item, "交接記錄不完整");
      return;
    }
    const candidates = (
      await this.p.downloads.search({
        // Chrome 的 after/before 為嚴格界線；查詢多取 1ms，再由下方含端點條件精確過濾。
        startedAfter: new Date(action.at - 1).toISOString(),
        startedBefore: new Date(action.at + HANDOFF_WINDOW + 1).toISOString(),
      })
    ).filter((download) => this.matchesHandoff(item, download));
    if (candidates.length === 1 && this.canClaimHandoff(s, item, candidates[0])) {
      item.downloadId = candidates[0].id;
      item.status = "downloading";
      this.event(item, `已核對 Chrome 下載 #${item.downloadId}`);
      await this.save(s);
      await this.syncDownload(s, item);
    } else
      await this.block(
        s,
        item,
        candidates.length > 1
          ? "找到多筆可能的 Chrome 下載，請人工核對"
          : candidates.length === 1
            ? "找到的 Chrome 下載已與其他佇列項目連結，請人工核對"
            : "Chrome 交接結果未知，為避免重複下載已暫停",
      );
  }
  private async syncDownload(s: AppState, item: QueueItem): Promise<void> {
    if (item.downloadId === undefined) return;
    if (isTerminal(item.status)) return;
    const [d] = await this.p.downloads.search({ id: item.downloadId });
    if (!d) {
      await this.block(s, item, "Chrome 找不到已保存的下載紀錄，請人工核對");
      return;
    }
    item.bytesReceived = d.bytesReceived;
    item.totalBytes = d.totalBytes;
    item.downloadPaused = d.paused;
    item.canResume = d.canResume;
    const fileName = d.filename?.split(/[\\/]/).pop();
    if (fileName && !item.ehArchive) item.title = fileName;
    const now = this.p.now();
    item.speed = this.updateTransferSpeed(d) ?? item.speed;
    if (d.danger && !["safe", "accepted"].includes(d.danger)) {
      await this.block(s, item, `Chrome 安全性阻擋：${d.danger}`);
      return;
    }
    if (d.state === "complete") {
      item.status = "complete";
      item.reason = undefined;
      this.event(item, "下載完成");
      if (this.isActive(s, item)) {
        this.deactivate(s, item);
        if (queueLane(item) === "katfile")
          s.hostNotBefore = Math.max(s.hostNotBefore || 0, now + HOST_GAP);
      }
      await this.save(s);
      await this.syncExtractions(s);
      if (s.running) await this.pump(s);
      return;
    }
    if (d.state === "interrupted") {
      if (d.canResume || /USER_SHUTDOWN|CRASH/i.test(d.error || ""))
        await this.block(
          s,
          item,
          `Chrome 下載中斷（${d.error || "可續傳"}），請先在 Chrome 核對`,
        );
      else
        await this.fail(
          s,
          item,
          `Chrome 明確中止下載：${d.error || "未知原因"}`,
        );
      return;
    }
    item.status = "downloading";
    if (!s.running && !d.paused) {
      /* paused queue still observes Chrome; do not resume or start another item */
    }
    await this.save(s);
  }
  private async recoverGalleryLanes(s: AppState): Promise<void> {
    this.syncEhentaiPacing(s);
    for (const item of activeQueueItems(s)) {
      if (item.ehArchive) {
        if (item.downloadId !== undefined) await this.syncDownload(s, item);
        else await this.recoverEhentaiDownload(s, item);
      } else if (item.gallery) {
        if (item.downloadId !== undefined)
          await this.syncGalleryDownload(s, item);
        else if (item.action?.kind === "download")
          await this.recoverGalleryHandoff(s, item);
        else if (item.status === "waiting")
          await this.resumeWaitingGallery(s, item);
        else if (s.running && !["blocked", "failed", "complete"].includes(item.status))
          await this.startGalleryPage(s, item, true);
      }
    }
  }
  onAlarm(): Promise<AppState> {
    return this.serial(async () => {
      const s = await this.load();
      await this.syncExtractions(s);
      await this.recoverGalleryLanes(s);
      const item = this.active(s, "katfile");
      if (!item) {
        if (s.running) await this.pump(s);
        await this.arm(await this.load());
        return structuredClone(await this.load());
      }
      if (!s.running) {
        if (item.status === "downloading" && item.downloadId !== undefined)
          await this.syncDownload(s, item);
        await this.arm(await this.load());
        return structuredClone(await this.load());
      }
      if (item.status !== "downloading" && item.status !== "handoff") {
        const externalIds = new Set(
          s.items.flatMap((x) =>
            x.downloadId === undefined ? [] : [x.downloadId],
          ),
        );
        const [knownExternal] =
          s.externalDownloadId === undefined
            ? []
            : await this.p.downloads.search({ id: s.externalDownloadId });
        const external =
          knownExternal && knownExternal.state === "in_progress"
            ? knownExternal
            : await this.findExternal(
                externalIds,
                undefined,
                s.detachedDownloadIds,
              );
        if (external) {
          await this.waitForExternal(s, external);
          return structuredClone(await this.load());
        }
        if (s.externalDownloadId !== undefined || s.externalWaitReason) {
          this.forgetExternalTransfer(s);
          s.externalDownloadId = undefined;
          s.externalWaitReason = undefined;
          s.externalTransfer = undefined;
          await this.save(s);
        }
      }
      if (item.downloadId !== undefined) await this.syncDownload(s, item);
      else if (item.status === "handoff") await this.recoverHandoff(s, item);
      else if (
        item.status === "waiting" &&
        (item.waitUntil || 0) <= this.p.now()
      ) {
        s.hostNotBefore = undefined;
        item.status = "preparing";
        item.waitUntil = undefined;
        this.event(item, "等待結束，繼續觀察來源頁");
        await this.save(s);
        if (item.tabId !== undefined) {
          try {
            await this.p.tabs.send(item.tabId, { type: "QC_OBSERVE" });
          } catch {
            await this.block(s, item, "等待結束但來源分頁無法回應");
          }
        }
      } else if (
        item.status === "preparing" ||
        item.status === "verification"
      ) {
        const marker = item.events.find(
          (e) => e.message === "頁面狀態尚未辨識（等待判定）",
        );
        if (
          item.status === "preparing" &&
          marker &&
          this.p.now() - marker.at >= UNKNOWN_GRACE
        )
          await this.block(s, item, "無法辨識頁面狀態，請人工檢查");
        else
          try {
            if (item.tabId !== undefined)
              await this.p.tabs.send(item.tabId, { type: "QC_OBSERVE" });
          } catch {
            await this.block(s, item, "來源分頁無法回應，請人工核對");
          }
      }
      if (s.running) await this.pump(s);
      const current = await this.load();
      await this.arm(current);
      await this.updateBadge(current);
      return structuredClone(current);
    });
  }
  onStartup(): Promise<AppState> {
    return this.serial(async () => {
      const s = await this.load();
      await this.syncExtractions(s);
      await this.recoverGalleryLanes(s);
      const item = this.active(s, "katfile");
      if (item?.downloadId !== undefined) await this.syncDownload(s, item);
      else if (item?.status === "handoff") await this.recoverHandoff(s, item);
      else if (
        s.running &&
        item &&
        !["blocked", "failed", "complete"].includes(item.status)
      ) {
        try {
          if (item.tabId !== undefined) {
            const t = await this.p.tabs.get(item.tabId);
            if (!t.url || !this.isSourceFor(item, t.url)) throw new Error();
            if (
              item.action?.kind !== "download" &&
              this.shouldMigrateSourceTab(item, t.url)
            ) {
              await this.reconnectSource(s, item, undefined, true);
              await this.p.tabs.update(item.tabId, { url: item.sourceUrl });
            }
            // A restored/discarded page may not have a content receiver yet.
            // Keep its saved wait; the deadline alarm will inspect before advancing.
            else if (
              item.status !== "waiting" ||
              (item.waitUntil || 0) <= this.p.now()
            )
              await this.p.tabs.send(item.tabId, { type: "QC_OBSERVE" });
          } else throw new Error();
        } catch {
          await this.block(s, item, "瀏覽器重啟後無法核對來源分頁，請明確重試");
        }
      }
      if (s.running) await this.pump(s);
      const current = await this.load();
      await this.arm(current);
      await this.updateBadge(current);
      return structuredClone(current);
    });
  }
  onTabRemoved(tabId: number): Promise<AppState> {
    return this.serial(async () => {
      const s = await this.load();
      const i = activeQueueItems(s).find((item) => item.tabId === tabId);
      if (i?.ehArchive && i.tabId === tabId) {
        i.tabId = undefined;
        await this.save(s);
        if (i.downloadId === undefined) await this.recoverEhentaiDownload(s, i);
        await this.arm(await this.load());
        return structuredClone(await this.load());
      }
      if (
        i?.tabId === tabId &&
        !["downloading", "handoff"].includes(i.status)
      ) {
        this.event(i, `Chrome 回報工作分頁識別碼 ${tabId} 已移除`);
        await this.block(
          s,
          i,
          "工作分頁追蹤已中斷；若已開始下載，請核對 Chrome 下載。",
        );
      }
      return structuredClone(s);
    });
  }
  onDownloadCreated(d: DownloadRecord): Promise<AppState> {
    return this.serial(async () => {
      const s = await this.load();
      const activeArchive = this.active(s, "ehentai");
      if (
        activeArchive &&
        this.awaitingEhentaiDownload(s, activeArchive) &&
        isEhentaiArchiveDownload(activeArchive.sourceUrl, d)
      ) {
        await this.recoverEhentaiDownload(s, activeArchive);
        await this.arm(await this.load(), true);
        return structuredClone(await this.load());
      }
      const item = activeQueueItems(s).find(
        (candidate) => candidate.status === "handoff" && this.matchesHandoff(candidate, d),
      );
      if (item) {
        const actionAt = item.action?.at || 0;
        const candidates = (
          await this.p.downloads.search({
            startedAfter: new Date(actionAt - 1).toISOString(),
            startedBefore: new Date(
              actionAt + HANDOFF_WINDOW + 1,
            ).toISOString(),
          })
        ).filter((download) => this.matchesHandoff(item, download));
        if (candidates.length === 1 && candidates[0].id === d.id && this.canClaimHandoff(s, item, d)) {
          item.downloadId = d.id;
          item.status = "downloading";
          this.event(
            item,
            item.gallery
              ? `Chrome 已建立圖庫圖片下載 #${d.id}`
              : `Chrome 已建立下載 #${d.id}`,
          );
          await this.save(s);
          if (item.gallery) await this.syncGalleryDownload(s, item);
        } else
          await this.block(
            s,
            item,
            candidates.length > 1
              ? "Chrome 建立多筆可能下載，請人工核對"
              : candidates.length === 1 && !this.canClaimHandoff(s, item, d)
                ? "找到的 Chrome 下載已與其他佇列項目連結，請人工核對"
                : "Chrome 建立的下載尚無法核對，請人工檢查",
          );
      } else if (
        d.state === "in_progress" &&
        d.byExtensionId !== this.p.extensionId &&
        [d.url, d.finalUrl, d.referrer].some(
          (u) => !!u && this.isKatfileReference(u),
        )
      ) {
        const active = this.active(s, "katfile");
        if (
          s.running &&
          (active
            ? !active.ehArchive && !["downloading", "handoff", "blocked"].includes(active.status)
            : s.items.some((x) => x.status === "queued" && queueLane(x) === "katfile"))
        ) {
          await this.waitForExternal(s, d);
          await this.arm(s);
        }
      }
      return structuredClone(s);
    });
  }
}
