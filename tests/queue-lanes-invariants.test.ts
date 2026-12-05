import { describe, expect, it } from "vitest";
import { QueueEngine, type EnginePorts } from "../src/background/engine";
import { activeQueueItems, queueLane, type QueueLane } from "../src/shared/queue-lanes";
import type { AppState, GalleryManifest } from "../src/shared/types";

const sources: Array<{ lane: QueueLane; url: (n: number) => string }> = [
  { lane: "katfile", url: (n) => `https://katfile.com/${String(n).padStart(12, "0")}/file.rar.html` },
  { lane: "hitomi", url: (n) => `https://hitomi.la/galleries/${n}.html` },
  { lane: "ehentai", url: (n) => `https://e-hentai.org/g/${n}/0123456789/` },
  { lane: "nhentai", url: (n) => `https://nhentai.net/g/${n}/` },
  { lane: "hentaifox", url: (n) => `https://hentaifox.com/gallery/${n}/` },
  { lane: "nozomi", url: (n) => `https://nozomi.la/post/${n}.html` },
  { lane: "danbooru", url: (n) => `https://danbooru.donmai.us/posts/${n}` },
  { lane: "gelbooru", url: (n) => `https://gelbooru.com/index.php?page=post&s=view&id=${n}` },
  { lane: "zerochan", url: (n) => `https://zerochan.net/${n}` },
];

function fixture() {
  let state: AppState | undefined;
  let nextTab = 1;
  const ports: EnginePorts = {
    storage: {
      async get() { return state; },
      async set(value) { state = value["queuecat.state.v1"] as AppState; },
    },
    tabs: {
      async create() { return { id: nextTab++ }; },
      async get(id) { return { id, url: "https://katfile.com/000000000001/file.rar.html" }; },
      async update() {},
      async send() { return { ok: true }; },
    },
    downloads: {
      async download() { return 1; },
      async search() { return []; },
      async pause() {}, async resume() {}, async cancel() {}, async show() {},
    },
    gallery: {
      // Keep archive preparation pending so the scheduler's active set is observable.
      load(_id: string): Promise<GalleryManifest> { return new Promise(() => {}); },
      async imageUrl() { return "https://w1.gold-usergeneratedcontent.net/1/1/" + "a".repeat(64) + ".webp"; },
      async ehentaiImageRoute() { return { url: "https://a.hath.network/h/a/b/page.jpg" }; },
      archive: {
        async stagePage() { return { staged: 1, bytes: 1 }; },
        async pack() { return { url: "blob:queuecat-test/archive.zip", bytes: 1 }; },
        async cleanup() {},
      },
    },
    alarms: { async create() {}, async clear() {} },
    async notify() {}, async setBadge() {},
    getUrl(path) { return `chrome-extension://queuecat-test/${path}`; },
    now() { return 1_800_000_000_000; },
    extensionId: "queuecat-test",
  };
  return new QueueEngine(ports);
}

describe("queue lane 有界排程不變量", () => {
  it("窮舉 1–3 筆有效來源，每個可排程來源只啟動首筆，手動來源維持 blocked", async () => {
    let checked = 0;
    const visit = async (word: number[]) => {
      const engine = fixture();
      const inputs = word.map((sourceIndex, i) => ({
        ...sources[sourceIndex], sourceUrl: sources[sourceIndex].url(100 + i),
      }));
      const added = await engine.command({
        kind: "add", urls: inputs.map((input) => input.sourceUrl), ehentaiMode: "reader",
      });
      expect(added.items).toHaveLength(inputs.length);
      const expected = new Map<QueueLane, string>();
      const expectedStatuses = inputs.map(({ lane }, index) => {
        if (lane === "nhentai") return "blocked";
        if (expected.has(lane)) return "queued";
        expected.set(lane, added.items[index].id);
        return "preparing";
      });
      const state = await engine.command({ kind: "start" });
      expect(state.items.map(({ status }) => status)).toEqual(expectedStatuses);
      expect(state.activeIds || {}).toEqual(Object.fromEntries(expected));
      expect(activeQueueItems(state).map((row) => [queueLane(row), row.id])).toEqual([...expected]);
      expect(state.activeId).toBe(expected.values().next().value);
      checked++;
    };
    const enumerate = async (prefix: number[], remaining: number) => {
      if (prefix.length) await visit(prefix);
      if (remaining === 0) return;
      for (let i = 0; i < sources.length; i++) await enumerate([...prefix, i], remaining - 1);
    };
    await enumerate([], 3);
    expect(checked).toBe(819); // 9 + 9² + 9³ ordered sequences.
  }, 20_000);
});
