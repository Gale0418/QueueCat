import type { LanguagePreference } from "./language";
import type { QueueLane } from "./queue-lanes";

export type { QueueLane } from "./queue-lanes";

export type ItemStatus =
  | "queued"
  | "preparing"
  | "waiting"
  | "verification"
  | "handoff"
  | "downloading"
  | "blocked"
  | "failed"
  | "complete";
export type Mascot = "sleep" | "work" | "verify" | "confused" | "happy";
export interface QueueEvent {
  at: number;
  message: string;
}
export interface GalleryImage {
  hash: string;
  name: string;
  /** Media URL or stable reader page for sources without Hitomi's content hashes. */
  source?: string;
}
export interface GalleryManifest {
  id: string;
  title: string;
  images: GalleryImage[];
}
export interface GalleryImageRoute {
  url: string;
  retry?: () => Promise<string | undefined>;
}
export interface EhentaiReaderTab {
  tabId: number;
  documentId: string;
}
export interface GalleryProgress {
  id: string;
  title?: string;
  folder?: string;
  images?: GalleryImage[];
  total?: number;
  completed: number;
  lastDownloadId?: number;
  output?: "zip" | "pages";
  allowReaderTab?: true;
  readerTab?: true;
  archive?: {
    key: string;
    fingerprint: string;
    staged: number;
    bytes: number;
    phase: "collecting" | "packing" | "ready";
    zipBytes?: number;
    filename?: string;
  };
}
export interface QueueItem {
  id: string;
  sourceUrl: string;
  title: string;
  status: ItemStatus;
  createdAt: number;
  updatedAt: number;
  tabId?: number;
  waitUntil?: number;
  downloadId?: number;
  gallery?: GalleryProgress;
  ehArchive?: { openedAt?: number };
  autoRetried?: true;
  reason?: string;
  bytesReceived?: number;
  totalBytes?: number;
  speed?: number;
  downloadPaused?: boolean;
  canResume?: boolean;
  action?: {
    id: string;
    kind: "free" | "download";
    at: number;
    step?: "download1" | "download2";
    expectedUrl?: string;
    sourceImageUrl?: string;
    archiveFingerprint?: string;
  };
  events: QueueEvent[];
}
export type ExtractionStatus =
  "waiting" | "queued" | "extracting" | "complete" | "failed";
export interface ExtractionGroup {
  id: string;
  jobId?: string;
  secretId?: string;
  unresolved?: boolean;
  itemIds: string[];
  status: ExtractionStatus;
  errorCode?: string;
  outputDir?: string;
}
export interface Settings {
  notifications: boolean;
  theme: "system" | "light" | "dark";
  reducedMotion: boolean;
  language: LanguagePreference;
}
export interface AppState {
  version: 1;
  running: boolean;
  /** Compatibility view of the first active item for older clients. */
  activeId?: string;
  activeIds?: Partial<Record<QueueLane, string>>;
  /** Sources stopped by a site limit or an unverified handoff. */
  pausedLanes?: QueueLane[];
  /** Adaptive E-Hentai HTML pacing persisted across service worker sleep. */
  ehPacing?: {
    intervalMs: number;
    successStreak: number;
    consecutiveBans: number;
  };
  hostNotBefore?: number;
  items: QueueItem[];
  settings: Settings;
  cycleStartedAt?: number;
  cycleNotifiedAt?: number;
  externalDownloadId?: number;
  /** Removed records whose Chrome downloads still gate sequential work. */
  detachedDownloadIds?: number[];
  detachedEhentaiDownloadIds?: number[];
  externalWaitReason?: string;
  externalTransfer?: Pick<
    QueueItem,
    "title" | "bytesReceived" | "totalBytes" | "speed" | "downloadPaused"
  >;
  extractions?: ExtractionGroup[];
  nativeHelper?: { available: boolean; engineAvailable?: boolean };
  pendingSecretDeletes?: string[];
  nextSecretCleanupAt?: number;
}
export type EhentaiMode = "reader" | "archive";
export type Command =
  | {
      kind: "add";
      urls: string[];
      titles?: Record<string, string>;
      ehentaiMode?: EhentaiMode;
      ehentaiBrowserFallback?: true;
      extraction?: { password: string };
    }
  | { kind: "start" }
  | { kind: "pause" }
  | { kind: "remove"; id: string; confirmUncertain?: boolean }
  | { kind: "retry"; id: string }
  | { kind: "use-ehentai-tab"; id: string }
  | { kind: "move"; id: string; direction: -1 | 1 }
  | { kind: "focus"; id: string }
  | { kind: "recheck"; id: string }
  | { kind: "adopt-download"; id: string; downloadId: number }
  | { kind: "clear-complete" }
  | { kind: "show-file"; id: string }
  | {
      kind: "open-manager";
      section?: "add" | "settings" | "reconcile";
      itemId?: string;
    }
  | { kind: "open-downloads" }
  | { kind: "settings"; settings: Partial<Settings> }
  | { kind: "test-notification" }
  | { kind: "check-helper" }
  | { kind: "retry-extraction"; id: string; password?: string };
export interface PageObservation {
  kind: "free" | "waiting" | "verification" | "ready" | "failed" | "unknown";
  pageUrl: string;
  title?: string;
  reason?: string;
  waitSeconds?: number;
  finalUrl?: string;
  step?: "download1" | "download2";
}
export type Request =
  | { type: "QC_GET" }
  | { type: "QC_FIND_DOWNLOADS"; id: string }
  | { type: "QC_COMMAND"; command: Command }
  | { type: "QC_PAGE"; observation: PageObservation };
export interface Response {
  ok: boolean;
  state?: AppState;
  error?: string;
  downloads?: DownloadCandidate[];
}
export interface DownloadCandidate {
  id: number;
  filename: string;
  host: string;
  state: "in_progress" | "complete";
  startTime: string;
  bytesReceived: number;
  totalBytes: number;
}
export interface PageAction {
  type: "QC_PAGE_ACTION";
  actionId: string;
  kind: "free" | "download";
  step?: "download1" | "download2";
  expectedUrl?: string;
}
export interface DownloadDelta {
  id: number;
  filename?: { current?: string };
  finalUrl?: { current?: string };
  state?: { current: "in_progress" | "interrupted" | "complete" };
  error?: { current: string };
  paused?: { current: boolean };
  canResume?: { current: boolean };
  danger?: { current: string };
}
export const STORAGE_KEY = "queuecat.state.v1";
export function canRemoveBlockedSource(item: QueueItem): boolean {
  return (
    !item.gallery &&
    item.status === "blocked" &&
    (item.downloadId !== undefined || item.action?.kind !== "download")
  );
}
export function initialState(): AppState {
  return {
    version: 1,
    running: false,
    items: [],
    settings: {
      notifications: true,
      theme: "system",
      reducedMotion: false,
      language: "system",
    },
  };
}
