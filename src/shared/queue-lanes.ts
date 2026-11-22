import { parseGallerySource, type GallerySite } from "./gallery-sources";
import type { AppState, QueueItem } from "./types";

export type QueueLane = "katfile" | GallerySite;

export function queueLane(item: QueueItem): QueueLane {
  return parseGallerySource(item.sourceUrl)?.site ?? "katfile";
}

export function activeQueueItems(state: AppState): QueueItem[] {
  if (!state.activeIds)
    return state.items.filter((item) => item.id === state.activeId);
  const ids = new Set(Object.values(state.activeIds));
  return state.items.filter((item) => ids.has(item.id) && state.activeIds?.[queueLane(item)] === item.id);
}
