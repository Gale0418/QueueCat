import { describe, expect, it, vi } from "vitest";
import {
  QueueEngine,
  type DownloadRecord,
  type EnginePorts,
} from "../src/background/engine";
import {
  initialState,
  type AppState,
  type GalleryManifest,
} from "../src/shared/types";
import type { QueueLane } from "../src/shared/queue-lanes";

const katfileUrl = "https://katfile.com/abcdefghijkl/archive.rar.html";
const hitomiUrl = "https://hitomi.la/galleries/123.html";
const ehentaiOne = "https://e-hentai.org/g/42/0123456789/";
const ehentaiTwo = "https://e-hentai.org/g/43/1123456789/";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function fixture(seed?: AppState) {
  let now = 1_800_000_000_000;
  let state = seed;
  let alarm: number | undefined;
  let nextTabId = 100;
  let nextDownloadId = 700;
  const tabs = new Map<number, string>();
  const opened: string[] = [];
  const downloads: DownloadRecord[] = [];
  const galleryLoads = new Map<string, ReturnType<typeof deferred<GalleryManifest>>>();
  const galleryEntered: string[] = [];
  const ports: EnginePorts = {
    storage: {
      async get() {
        return state;
      },
      async set(value) {
        state = value["queuecat.state.v1"] as AppState;
      },
    },
    tabs: {
      async create(url) {
        const id = nextTabId++;
        tabs.set(id, url);
        opened.push(url);
        return { id };
      },
      async get(id) {
        const url = tabs.get(id);
        if (!url) throw new Error("tab closed");
        return { id, url };
      },
      async update(id, properties) {
        if (properties.url) tabs.set(id, properties.url);
      },
      async send() {
        return { ok: true };
      },
    },
    downloads: {
      async download(options) {
        const id = nextDownloadId++;
        downloads.push({
          id,
          url: options.url,
          state: "in_progress",
          bytesReceived: 0,
          totalBytes: -1,
          paused: false,
          canResume: true,
          danger: "safe",
          byExtensionId: "queuecat-test",
          startTime: new Date(now).toISOString(),
        });
        return id;
      },
      async search(query) {
        return downloads.filter(
          (download) =>
            (query.id === undefined || download.id === query.id) &&
            (query.state === undefined || download.state === query.state) &&
            (query.startedAfter === undefined ||
              Date.parse(download.startTime || "") > Date.parse(query.startedAfter)) &&
            (query.startedBefore === undefined ||
              Date.parse(download.startTime || "") < Date.parse(query.startedBefore)),
        );
      },
      async pause() {},
      async resume() {},
      async cancel() {},
      async show() {},
    },
    gallery: {
      load(id) {
        galleryEntered.push(id);
        let gate = galleryLoads.get(id);
        if (!gate) {
          gate = deferred<GalleryManifest>();
          galleryLoads.set(id, gate);
        }
        return gate.promise;
      },
      async imageUrl() {
        return "https://w1.gold-usergeneratedcontent.net/1/1/" + "a".repeat(64) + ".webp";
      },
      async ehentaiImageRoute() {
        return { url: "https://a.hath.network/h/a/b/page.jpg" };
      },
      archive: {
        async stagePage(input) {
          return { staged: input.index + 1, bytes: (input.index + 1) * 100 };
        },
        async pack() {
          return { url: "blob:queuecat-test/archive.zip", bytes: 100 };
        },
        async cleanup() {},
      },
    },
    alarms: {
      async get() {
        return alarm === undefined ? undefined : { scheduledTime: alarm };
      },
      create(_name, info) {
        alarm = info.when;
      },
      clear() {
        alarm = undefined;
      },
    },
    async notify() {},
    async setBadge() {},
    getUrl(path) {
      return `chrome-extension://queuecat-test/${path}`;
    },
    now: () => now,
    extensionId: "queuecat-test",
  };
  return {
    engine: new QueueEngine(ports),
    ports,
    tabs,
    opened,
    downloads,
    galleryEntered,
    galleryLoads,
    get state() {
      return state;
    },
    setNow(value: number) {
      now = value;
    },
  };
}

function activeLaneIds(state: AppState): Partial<Record<QueueLane, string>> {
  return state.activeIds ?? {};
}

describe("跨來源 queue lanes", () => {
  it("Katfile 站方等待與 verification 都不阻擋 Hitomi 圖庫工作", async () => {
    const f = fixture();
    await f.engine.command({ kind: "add", urls: [katfileUrl] });
    await f.engine.command({ kind: "add", urls: [hitomiUrl] });
    await f.engine.command({ kind: "start" });

    await vi.waitFor(() => expect(f.galleryEntered).toContain("123"));
    const katfile = f.state!.items.find((item) => item.sourceUrl === katfileUrl)!;
    const hitomi = f.state!.items.find((item) => item.sourceUrl === hitomiUrl)!;
    expect(activeLaneIds(f.state!)).toMatchObject({ katfile: katfile.id, hitomi: hitomi.id });
    expect(katfile.status).toBe("preparing");
    expect(hitomi.status).toBe("preparing");

    await f.engine.handleRequest(
      {
        type: "QC_PAGE",
        observation: { kind: "waiting", pageUrl: katfileUrl, waitSeconds: 600 },
      },
      katfile.tabId,
    );
    expect(f.state!.items.find((item) => item.id === katfile.id)?.status).toBe("waiting");
    expect(activeLaneIds(f.state!)).toMatchObject({ katfile: katfile.id, hitomi: hitomi.id });

    await f.engine.handleRequest(
      {
        type: "QC_PAGE",
        observation: {
          kind: "verification",
          pageUrl: katfileUrl,
          reason: "請完成站方驗證",
        },
      },
      katfile.tabId,
    );
    expect(f.state!.items.find((item) => item.id === katfile.id)?.status).toBe("verification");
    expect(f.state!.items.find((item) => item.id === hitomi.id)?.status).toBe("preparing");
    expect(activeLaneIds(f.state!)).toMatchObject({ katfile: katfile.id, hitomi: hitomi.id });
  });

  it("Katfile 外部下載等待時仍啟動其他網站圖庫", async () => {
    const f = fixture();
    f.downloads.push({
      id: 55,
      url: "https://katfile.com/d/external.rar",
      state: "in_progress",
      bytesReceived: 1,
      totalBytes: 2,
      paused: false,
      canResume: true,
      byExtensionId: "another-extension",
      startTime: new Date(1_799_999_999_000).toISOString(),
    });
    await f.engine.command({ kind: "add", urls: [katfileUrl] });
    await f.engine.command({ kind: "add", urls: [hitomiUrl] });
    await f.engine.command({ kind: "start" });

    await vi.waitFor(() => expect(f.galleryEntered).toContain("123"));
    expect(f.state!.externalDownloadId).toBe(55);
    expect(f.state!.items.find((item) => item.sourceUrl === hitomiUrl)?.status).toBe("preparing");
  });

  it("停止追蹤外部下載時清除速度取樣", async () => {
    const f = fixture();
    const external: DownloadRecord = {
      id: 56,
      url: "https://katfile.com/d/external.rar",
      state: "in_progress",
      bytesReceived: 1,
      totalBytes: 2,
      paused: false,
      canResume: true,
      byExtensionId: "another-extension",
      startTime: new Date(1_799_999_999_000).toISOString(),
    };
    f.downloads.push(external);
    await f.engine.command({ kind: "add", urls: [katfileUrl] });
    await f.engine.command({ kind: "start" });
    const samples = (f.engine as unknown as { transferSamples: Map<number, unknown> }).transferSamples;
    expect(samples.has(external.id)).toBe(true);

    external.state = "complete";
    await f.engine.onDownloadChanged({ id: external.id, state: { current: "complete" } });
    expect(samples.has(external.id)).toBe(false);

    const nextExternal = { ...external, id: 57, state: "in_progress" as const };
    f.downloads.push(nextExternal);
    await f.engine.onDownloadCreated(nextExternal);
    await f.engine.handleRequest({ type: "QC_GET" });
    expect(samples.has(nextExternal.id)).toBe(true);
    f.downloads.splice(f.downloads.indexOf(nextExternal), 1);
    await f.engine.handleRequest({ type: "QC_GET" });
    expect(samples.has(nextExternal.id)).toBe(false);
  });

  it("圖庫來源限流 hold 只暫停該 lane，Katfile 仍能開始", async () => {
    const f = fixture();
    await f.engine.command({ kind: "add", urls: [hitomiUrl] });
    await f.engine.command({ kind: "add", urls: [katfileUrl] });
    await f.engine.command({ kind: "start" });
    await vi.waitFor(() => expect(f.galleryEntered).toContain("123"));
    f.galleryLoads.get("123")!.reject(
      Object.assign(new Error("gallery_http_429"), { code: "gallery_rate_limited" }),
    );

    await vi.waitFor(() => {
      expect(f.state!.items.find((item) => item.sourceUrl === hitomiUrl)?.status).toBe("failed");
    });
    expect(f.state!.items.find((item) => item.sourceUrl === katfileUrl)?.status).toBe("preparing");
    expect(f.state!.items.find((item) => item.sourceUrl === hitomiUrl)).toMatchObject({
      status: "failed",
      reason: "gallery_rate_limited",
    });
    expect(f.state!.pausedLanes).toContain("hitomi");
    expect(activeLaneIds(f.state!)).toMatchObject({ katfile: f.state!.items.find((item) => item.sourceUrl === katfileUrl)!.id });
  });

  it("限流回應即使在 pause 之後抵達仍標記該來源限流", async () => {
    const f = fixture();
    await f.engine.command({ kind: "add", urls: [hitomiUrl] });
    await f.engine.command({ kind: "start" });
    await vi.waitFor(() => expect(f.galleryEntered).toContain("123"));

    await f.engine.command({ kind: "pause" });
    f.galleryLoads.get("123")!.reject(
      Object.assign(new Error("gallery_http_429"), { code: "gallery_rate_limited" }),
    );

    await vi.waitFor(() => {
      expect(f.state!.items[0]).toMatchObject({
        status: "failed",
        reason: "gallery_rate_limited",
      });
    });
    expect(f.state!.running).toBe(false);
    expect(f.state!.pausedLanes).toContain("hitomi");
  });

  it("查詢 E-Hentai detached 下載失敗時保留該 lane 並繼續排 Hitomi", async () => {
    const seed: AppState = {
      ...initialState(),
      running: true,
      detachedEhentaiDownloadIds: [909],
    };
    const f = fixture(seed);
    const search = f.ports.downloads.search;
    f.ports.downloads.search = async (query) => {
      if (query.id === 909) throw new Error("temporary Chrome query failure");
      return search(query);
    };

    await f.engine.command({ kind: "add", urls: [ehentaiOne, hitomiUrl] });
    await vi.waitFor(() => expect(f.galleryEntered).toContain("123"));

    expect(f.state!.detachedEhentaiDownloadIds).toEqual([909]);
    expect(f.state!.items.find((item) => item.sourceUrl === ehentaiOne)?.status).toBe("queued");
    expect(f.state!.items.find((item) => item.sourceUrl === hitomiUrl)?.status).toBe("preparing");
    expect(await f.ports.alarms.get?.("queuecat.tick")).toBeDefined();
  });

  it("單筆 Chrome handoff 候選已被其他項目認領時顯示 ownership conflict", async () => {
    const now = 1_800_000_000_000;
    const expectedUrl = "https://katfile.com/d/archive.rar";
    const action = {
      id: "action-one",
      kind: "download" as const,
      at: now,
      expectedUrl,
    };
    const seed: AppState = {
      ...initialState(),
      running: true,
      activeId: "one",
      activeIds: { katfile: "one" },
      items: [
        {
          id: "one",
          sourceUrl: katfileUrl,
          title: "one",
          status: "handoff",
          createdAt: now,
          updatedAt: now,
          action,
          events: [],
        },
        {
          id: "two",
          sourceUrl: hitomiUrl,
          title: "two",
          status: "blocked",
          createdAt: now,
          updatedAt: now,
          action: { ...action, id: "action-two" },
          events: [],
        },
      ],
    };
    const f = fixture(seed);
    f.downloads.push({
      id: 88,
      url: expectedUrl,
      state: "in_progress",
      bytesReceived: 1,
      totalBytes: 10,
      paused: false,
      canResume: true,
      byExtensionId: "queuecat-test",
      startTime: new Date(now + 10).toISOString(),
    });

    await f.engine.onStartup();

    expect(f.state!.items[0]).toMatchObject({
      status: "blocked",
      reason: "找到的 Chrome 下載已與其他佇列項目連結，請人工核對",
    });
  });

  it("download-created 的單筆 handoff 衝突不誤報為多筆下載", async () => {
    const now = 1_800_000_000_000;
    const expectedUrl = "https://katfile.com/d/archive.rar";
    const action = {
      id: "action-one",
      kind: "download" as const,
      at: now,
      expectedUrl,
    };
    const seed: AppState = {
      ...initialState(),
      running: true,
      activeId: "one",
      activeIds: { katfile: "one", hitomi: "two" },
      items: [
        {
          id: "one", sourceUrl: katfileUrl, title: "one", status: "handoff",
          createdAt: now, updatedAt: now, action, events: [],
        },
        {
          id: "two", sourceUrl: hitomiUrl, title: "two", status: "handoff",
          createdAt: now, updatedAt: now,
          action: { ...action, id: "action-two" }, events: [],
        },
      ],
    };
    const f = fixture(seed);
    const download: DownloadRecord = {
      id: 89,
      url: expectedUrl,
      state: "in_progress",
      bytesReceived: 1,
      totalBytes: 10,
      paused: false,
      canResume: true,
      byExtensionId: "queuecat-test",
      startTime: new Date(now + 10).toISOString(),
    };
    f.downloads.push(download);

    await f.engine.onDownloadCreated(download);

    expect(f.state!.items[0]).toMatchObject({
      status: "blocked",
      reason: "找到的 Chrome 下載已與其他佇列項目連結，請人工核對",
    });
  });

  it("E-Hentai 官方 ZIP 等待人工下載時，Hitomi 照常執行；同來源仍一次一筆", async () => {
    const f = fixture();
    await f.engine.command({ kind: "add", urls: [ehentaiOne, ehentaiTwo] });
    await f.engine.command({
      kind: "add",
      urls: [ehentaiOne],
      ehentaiMode: "reader",
    });
    await f.engine.command({ kind: "add", urls: [hitomiUrl] });
    await f.engine.command({ kind: "start" });

    await vi.waitFor(() => expect(f.galleryEntered).toContain("123"));
    const [first, second] = f.state!.items.filter((item) => item.ehArchive);
    const reader = f.state!.items.find((item) => item.gallery?.id === "42")!;
    const hitomi = f.state!.items.find((item) => item.sourceUrl === hitomiUrl)!;
    expect(first.status).toBe("verification");
    expect(second.status).toBe("queued");
    expect(reader.status).toBe("queued");
    expect(hitomi.status).toBe("preparing");
    expect(activeLaneIds(f.state!)).toMatchObject({ ehentai: first.id, hitomi: hitomi.id });
    expect(f.opened).toContain("https://e-hentai.org/archiver.php?gid=42&token=0123456789");
  });

  it("移除仍在傳輸的官方 ZIP 後，只阻擋 E-Hentai lane", async () => {
    const f = fixture();
    await f.engine.command({ kind: "add", urls: [ehentaiOne, ehentaiTwo] });
    await f.engine.command({ kind: "add", urls: [hitomiUrl] });
    await f.engine.command({ kind: "start" });
    await vi.waitFor(() => expect(f.galleryEntered).toContain("123"));
    const official = f.state!.items.find((item) => item.ehArchive)!;
    const download: DownloadRecord = {
      id: 805,
      url: "https://e-hentai.org/archiver.php?gid=42&token=0123456789",
      referrer: "https://e-hentai.org/archiver.php?gid=42&token=0123456789",
      filename: "C:/Downloads/42.zip",
      mime: "application/zip",
      state: "in_progress",
      bytesReceived: 10,
      totalBytes: 100,
      paused: false,
      canResume: true,
      startTime: new Date(1_800_000_000_001).toISOString(),
    };
    f.downloads.push(download);
    await f.engine.onDownloadCreated(download);
    expect(f.state!.items.find((item) => item.id === official.id)?.status).toBe("downloading");

    await f.engine.command({ kind: "remove", id: official.id });

    expect(f.state!.detachedEhentaiDownloadIds).toContain(download.id);
    expect(f.state!.items.find((item) => item.ehArchive)?.status).toBe("queued");
    expect(f.state!.items.find((item) => item.sourceUrl === hitomiUrl)?.status).toBe("preparing");
    expect(activeLaneIds(f.state!)).toMatchObject({ hitomi: f.state!.items.find((item) => item.sourceUrl === hitomiUrl)!.id });
  });

  it("重啟保留多個 activeIds，Chrome 分頁事件只更新所屬 lane", async () => {
    const f = fixture();
    await f.engine.command({ kind: "add", urls: [katfileUrl] });
    await f.engine.command({ kind: "add", urls: [hitomiUrl] });
    await f.engine.command({ kind: "start" });
    await vi.waitFor(() => expect(f.galleryEntered).toContain("123"));
    const katfile = f.state!.items.find((item) => item.sourceUrl === katfileUrl)!;
    const hitomi = f.state!.items.find((item) => item.sourceUrl === hitomiUrl)!;
    const persisted = structuredClone(f.state!);
    const restarted = fixture(persisted);
    restarted.tabs.set(katfile.tabId!, katfileUrl);

    await restarted.engine.onStartup();
    expect(activeLaneIds(restarted.state!)).toMatchObject({ katfile: katfile.id, hitomi: hitomi.id });
    await restarted.engine.handleRequest(
      {
        type: "QC_PAGE",
        observation: { kind: "verification", pageUrl: katfileUrl, reason: "人工確認" },
      },
      katfile.tabId,
    );
    expect(restarted.state!.items.find((item) => item.id === katfile.id)?.status).toBe("verification");
    expect(restarted.state!.items.find((item) => item.id === hitomi.id)?.status).toBe("preparing");
    expect(activeLaneIds(restarted.state!)).toMatchObject({ katfile: katfile.id, hitomi: hitomi.id });
    expect(Object.values(activeLaneIds(restarted.state!))).toContain(restarted.state!.activeId);
  });

  it("同時追蹤的 Chrome 下載各自計算速度與處理完成事件", async () => {
    const now = 1_800_000_000_000;
    const seed: AppState = {
      ...initialState(),
      running: true,
      activeId: "katfile",
      activeIds: { katfile: "katfile", ehentai: "ehentai" },
      items: ([
        { id: "katfile", sourceUrl: katfileUrl, downloadId: 81 },
        { id: "ehentai", sourceUrl: ehentaiOne, downloadId: 82, ehArchive: { openedAt: now } },
      ] as const).map((item) => ({
        ...item, title: item.id, status: "downloading", createdAt: now, updatedAt: now, events: [],
      })),
    };
    const f = fixture(seed);
    f.downloads.push(...seed.items.map((item) => ({
      id: item.downloadId!, url: item.sourceUrl, state: "in_progress" as const,
      bytesReceived: 0, totalBytes: 100, paused: false, canResume: true,
    })));
    await f.engine.onStartup();
    f.setNow(now + 1_000);
    f.downloads[0].bytesReceived = 20;
    f.downloads[1].bytesReceived = 30;
    const reply = await f.engine.handleRequest({ type: "QC_GET" });
    expect(reply.state?.items.map((item) => item.speed)).toEqual([20, 30]);

    f.downloads[1].state = "complete";
    await f.engine.onDownloadChanged({ id: 82, state: { current: "complete" } });
    expect(f.state?.activeIds).toEqual({ katfile: "katfile" });
    expect(f.state?.items.map((item) => item.status)).toEqual(["downloading", "complete"]);
    expect(f.state?.hostNotBefore).toBeUndefined();
  });

  it("全域 pause 會停止所有 lane 的後續工作", async () => {
    const f = fixture();
    await f.engine.command({ kind: "add", urls: [katfileUrl] });
    await f.engine.command({ kind: "add", urls: [hitomiUrl] });
    await f.engine.command({ kind: "start" });
    await vi.waitFor(() => expect(f.galleryEntered).toContain("123"));
    await f.engine.command({ kind: "pause" });

    const before = [...f.opened];
    expect(f.state!.running).toBe(false);
    const manifest: GalleryManifest = {
      id: "123",
      title: "hitomi fixture",
      images: [{ hash: "a".repeat(64), name: "page.webp" }],
    };
    f.galleryLoads.get("123")!.resolve(manifest);
    await vi.waitFor(() => expect(f.state!.items.find((item) => item.sourceUrl === hitomiUrl)?.status).not.toBe("preparing"));
    expect(f.opened).toEqual(before);
    expect(f.state!.running).toBe(false);
  });
});
