import type { AppState, ItemStatus, Mascot, QueueItem } from "../shared/types";
import { isAutomaticRetryCandidate } from "../shared/automatic-retry";
import { extractionCopy } from "../shared/extraction-copy";
import { galleryCopy } from "../shared/gallery-copy";
import { galleryMessage, galleryPageProgress } from "./gallery";
import { getLocale } from "../shared/locales";
import { activeQueueItems } from "../shared/queue-lanes";
export const labels: Record<ItemStatus, string> = {
  queued: "排隊中",
  preparing: "準備頁面",
  waiting: "等待網站",
  verification: "需要驗證",
  handoff: "確認下載交接",
  downloading: "Chrome 下載中",
  blocked: "需手動確認",
  failed: "下載失敗",
  complete: "已完成",
};
export const isAttention = (item: QueueItem) =>
  ["failed", "blocked"].includes(item.status);
export function summary(state: AppState): {
  mascot: Mascot;
  title: string;
  subtitle: string;
} {
  const active = activeQueueItems(state)[0];
  if (active?.gallery) {
    if (active.status === "complete")
      return {
        mascot: "happy",
        title:
          active.gallery.output === "zip"
            ? galleryCopy("zipComplete")
            : galleryCopy("complete"),
        subtitle: galleryCopy("progress")
          .replace("{done}", String(active.gallery.completed))
          .replace(
            "{total}",
            String(
              active.gallery.total ?? active.gallery.images?.length ?? "?",
            ),
          ),
      };
    if (active.status === "blocked" || active.status === "failed")
      return {
        mascot: "confused",
        title:
          active.status === "blocked"
            ? "需要確認下載狀態"
            : galleryCopy("failed"),
        subtitle: galleryMessage(active) || galleryCopy("retryTip"),
      };
    if (!state.running)
      return {
        mascot: "sleep",
        title:
          active.status === "downloading"
            ? "排隊暫停，下載繼續"
            : getLocale(messageLanguage()).notifyQueuePausedTitle,
        subtitle: galleryCopy("retryTip"),
      };
    if (active.status === "waiting")
      return {
        mascot: "sleep",
        title: "等待網站冷卻中",
        subtitle: galleryPageProgress(active),
      };
    return {
      mascot: "work",
      title:
        active.gallery.output === "zip"
          ? galleryMessage(active) || galleryCopy("collecting")
          : active.status === "downloading"
            ? "正在下載，貓貓顧著"
            : active.status === "preparing"
              ? galleryCopy("reading")
              : galleryCopy("resolving"),
      subtitle: galleryPageProgress(active),
    };
  }
  if (!active) {
    const extraction = state.extractions?.find(
      (g) =>
        g.status === "extracting" ||
        g.status === "queued" ||
        g.status === "failed",
    );
    if (extraction)
      return {
        mascot: extraction.status === "failed" ? "confused" : "work",
        title: extractionCopy(extraction.status),
        subtitle: "",
      };
  }
  if (active?.status === "blocked")
    return {
      mascot: "confused",
      title: "需要確認下載狀態",
      subtitle: active.reason || "先確認這筆的狀態，沒問題再繼續。",
    };
  if (active?.status === "verification" && active.ehArchive)
    return {
      mascot: "verify",
      title: "等你確認原圖 ZIP",
      subtitle: active.reason || "請在 E-Hentai 選擇原圖 ZIP 並確認點數。",
    };
  if (active?.status === "verification")
    return {
      mascot: "verify",
      title: "需要你手動驗證一下",
      subtitle: state.running
        ? "到原分頁過完驗證，貓貓就會自動繼續。"
        : "排隊已暫停；驗證完成後按「繼續排隊」。",
    };
  if (
    !state.running &&
    !active &&
    !state.items.some((item) => item.status === "queued") &&
    state.items.some(isAutomaticRetryCandidate)
  )
    return {
      mascot: "sleep",
      title: "有失敗項目可以重試",
      subtitle: "按「開始排隊」，每筆可重試的項目會再跑一次。",
    };
  if (
    !active &&
    state.cycleNotifiedAt &&
    !state.items.some((i) => i.status === "queued")
  )
    return {
      mascot: "happy",
      title: "全部下載完成了！",
      subtitle: state.items.some(isAttention)
        ? "有幾筆停在「待處理」，有空再看一下。"
        : "這批項目都跑完了，紀錄都在「已完成」。",
    };
  if (!state.running)
    return {
      mascot: "sleep",
      title:
        active?.status === "downloading"
          ? "排隊暫停，下載繼續"
          : state.items.length
            ? "清單已就緒"
            : "讓貓貓幫你排隊吧！",
      subtitle:
        active?.status === "downloading"
          ? "排隊已暫停，Chrome 裡的下載會繼續。"
          : state.items.some((item) => item.status === "queued")
            ? `已加入 ${state.items.filter((item) => item.status === "queued").length} 筆項目，按「開始排隊」即可執行。`
            : "貼上下載網址，排好隊就能開始。",
    };
  if (state.externalWaitReason)
    return {
      mascot: state.externalTransfer ? "work" : "sleep",
      title: state.externalTransfer
        ? "下載中，貓貓盯場中"
        : "等目前那筆下載結束",
      subtitle: state.externalTransfer
        ? t("正在追蹤 Chrome 下載，完成後繼續佇列。")
        : state.externalWaitReason,
    };
  if (active?.status === "waiting")
    return {
      mascot: "sleep",
      title: "等待網站冷卻中",
      subtitle: "網站還在冷卻，貓貓幫你等。",
    };
  if (active?.status === "downloading")
    return {
      mascot: "work",
      title: "下載中，貓貓盯場中",
      subtitle: active.downloadPaused
        ? "目前檔案已在 Chrome 暫停；恢復後會繼續追蹤。"
        : "跑完這筆就會自動接下一筆。",
    };
  if (active)
    return {
      mascot: "work",
      title: "正在準備下載",
      subtitle: labels[active.status],
    };
  if (state.items.some((i) => i.status === "queued"))
    return {
      mascot: "sleep",
      title: "等候網站回應中",
      subtitle: "清單已保存，等網站放行就會繼續。",
    };
  return {
    mascot: "happy",
    title: "全部下載完成了！",
    subtitle: state.items.some(isAttention)
      ? "有幾筆停在「待處理」，有空再看一下。"
      : "這批項目都跑完了，紀錄都在「已完成」。",
  };
}
export function briefReason(item: QueueItem): string {
  if (item.gallery) return galleryMessage(item) || galleryCopy("album");
  if (item.status === "waiting") return "倒數結束後，會重新確認網站。";
  if (item.status === "verification")
    return item.ehArchive
      ? item.reason || "請在 E-Hentai 選擇原圖 ZIP 並確認點數。"
      : "請到原分頁完成驗證。";
  if (item.status === "preparing") return "正在確認網站狀態。";
  if (item.status === "blocked") {
    if (item.reason === "來源分頁已關閉") return "工作分頁追蹤已中斷。";
    const sentence = t(item.reason || "需要先確認目前狀態。").split(
      /[；。\n]/,
    )[0];
    return sentence.length > 100 ? sentence.slice(0, 100) + "…" : sentence;
  }
  return item.reason || "正在讀取網站回應。";
}
export function bytes(n?: number): string {
  if (n === undefined || n < 0 || !Number.isFinite(n)) return t("大小未知");
  if (n < 1024) return `${Math.floor(n)} B`;
  const p = Math.min(3, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** p).toFixed(p > 1 ? 2 : 0)} ${["B", "KB", "MB", "GB"][p]}`;
}
export function countdown(until?: number): string {
  if (!until) return "";
  const s = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  if (!s) return t("正在確認網站狀態");
  const h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:` : ""}${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
export function progress(item: QueueItem): number | undefined {
  return item.totalBytes && item.totalBytes > 0
    ? Math.min(
        100,
        Math.max(0, ((item.bytesReceived || 0) / item.totalBytes) * 100),
      )
    : undefined;
}
export function downloadRemaining(item: QueueItem): string {
  if (item.status !== "downloading") return "";
  if (item.downloadPaused) return t("下載已暫停");
  const remaining = (item.totalBytes ?? -1) - (item.bytesReceived ?? 0);
  if (
    !item.totalBytes ||
    item.totalBytes <= 0 ||
    !Number.isFinite(remaining) ||
    !item.speed ||
    !Number.isFinite(item.speed) ||
    item.speed <= 0
  )
    return t("正在估算下載剩餘時間");
  const seconds = Math.max(1, Math.ceil(remaining / item.speed));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const time = `${hours ? `${hours}:` : ""}${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  return t(`預估下載剩餘 ${time}`);
}
export const escape = (value: unknown): string =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
import { messageLanguage, translateMessage as t } from "../shared/messages";
