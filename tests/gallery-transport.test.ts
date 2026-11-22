import { describe, expect, it, vi } from "vitest";
import {
  createGalleryTransport,
  fetchGalleryWebp,
  fetchGalleryMedia,
  isExtensionBlobUrl,
  isSafeGalleryImageUrl,
  readWebpResponse,
  readGalleryMediaResponse,
} from "../src/background/gallery-transport";

const validImageUrl = `https://w1.gold-usergeneratedcontent.net/123/45/${"a".repeat(64)}.webp`;
const extensionOrigin = "chrome-extension://queuecat-test";
const validWebp = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
]);
const validFoxUrl = "https://i3.hentaifox.com/5/42/1.jpg";

function response(bytes: Uint8Array, contentType = "image/webp"): Response {
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  return new Response(buffer, { headers: { "content-type": contentType } });
}

describe("圖庫 Blob 傳輸輸入驗證", () => {
  it("只接受規定的 HTTPS host、數字路徑與 64 位十六進位 hash", () => {
    expect(isSafeGalleryImageUrl(validImageUrl)).toBe(true);
    for (const url of [
      validImageUrl.replace("w1.", "w3."),
      validImageUrl.replace("https://", "http://"),
      validImageUrl.replace("/123/45/", "/abc/45/"),
      validImageUrl.replace("/123/45/", `/${"1".repeat(17)}/45/`),
      validImageUrl.replace("/123/45/", "/123/12345/"),
      validImageUrl.replace(`${"a".repeat(64)}.webp`, `${"g".repeat(64)}.webp`),
      `${validImageUrl}?download=1`,
      "https://w1.gold-usergeneratedcontent.net/123/45/image.webp",
    ])
      expect(isSafeGalleryImageUrl(url)).toBe(false);
  });

  it("只認同擴充功能 origin 的 Blob URL", () => {
    expect(
      isExtensionBlobUrl(
        `blob:${extensionOrigin}/d2e31f84-44ee-4a22-9f04-1a1b2c3d4e5f`,
        extensionOrigin,
      ),
    ).toBe(true);
    expect(
      isExtensionBlobUrl("blob:https://example.com/d2e31f", extensionOrigin),
    ).toBe(false);
    expect(
      isExtensionBlobUrl("data:image/webp;base64,AAAA", extensionOrigin),
    ).toBe(false);
  });

  it("串流分段讀取並驗證 WebP magic 與 Content-Type", async () => {
    const chunks = [validWebp.slice(0, 3), validWebp.slice(3)];
    const streamed = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(chunk);
          controller.close();
        },
      }),
      { headers: { "content-type": "image/webp; charset=binary" } },
    );
    expect((await readWebpResponse(streamed)).type).toBe("image/webp");

    const badMagic = validWebp.slice();
    badMagic[0] = 0;
    await expect(readWebpResponse(response(badMagic))).rejects.toThrow(
      "gallery_invalid_webp",
    );
    await expect(
      readWebpResponse(response(validWebp, "application/octet-stream")),
    ).rejects.toThrow("gallery_invalid_content_type");
  });

  it("在串流超過上限時立即拒絕", async () => {
    const tooLarge = new Uint8Array(13);
    tooLarge.set(validWebp);
    await expect(readWebpResponse(response(tooLarge), 12)).rejects.toThrow(
      "gallery_image_too_large",
    );
  });

  it("拒絕錯誤 Content-Type 時會取消尚未讀取的 body", async () => {
    const cancel = vi.fn(async () => undefined);
    const body = {
      cancel,
      getReader: vi.fn(),
    } as unknown as ReadableStream<Uint8Array>;
    const invalidResponse = {
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "text/html" }),
      body,
    } as Response;
    await expect(readWebpResponse(invalidResponse)).rejects.toThrow(
      "gallery_invalid_content_type",
    );
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("逾時會 abort fetch，且不會把未完成請求當成 Blob", async () => {
    let signal: AbortSignal | undefined;
    const fetcher = vi.fn(
      (_url: RequestInfo | URL, options?: RequestInit) =>
        new Promise<Response>((_resolve, _reject) => {
          signal = options?.signal as AbortSignal;
        }),
    );
    await expect(fetchGalleryWebp(validImageUrl, fetcher, 5)).rejects.toThrow(
      "gallery_fetch_timeout",
    );
    expect(signal?.aborted).toBe(true);
    expect(fetcher).toHaveBeenCalledWith(
      validImageUrl,
      expect.objectContaining({ credentials: "omit", redirect: "error" }),
    );
  });

  it("新來源只接受白名單媒體 URL，並核對 JPEG MIME 與簽章", async () => {
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1,
    ]);
    const fetcher = vi.fn(async () =>
      response(jpeg, "image/jpeg; charset=binary"),
    );
    const blob = await fetchGalleryMedia("hentaifox", validFoxUrl, fetcher);
    expect(blob.type).toBe("image/jpeg");
    expect(fetcher).toHaveBeenCalledWith(
      validFoxUrl,
      expect.objectContaining({ credentials: "omit", redirect: "error" }),
    );
    await expect(
      fetchGalleryMedia("hentaifox", "https://evil.example/image.jpg", fetcher),
    ).rejects.toThrow("gallery_invalid_image_url");
    await expect(
      readGalleryMediaResponse(response(jpeg, "image/png")),
    ).rejects.toThrow("gallery_invalid_image");
  });
});

describe("圖庫傳輸取消與錯誤收尾", () => {
  it("archive stage 用受限 GET 規則，pack/cleanup 走獨立訊息", async () => {
    const extensionId = "queuecat-test";
    const extensionUrl = `chrome-extension://${extensionId}/`;
    const sent: Array<Record<string, unknown>> = [];
    const rules: Array<Record<string, unknown>> = [];
    vi.stubGlobal("chrome", {
      runtime: {
        id: extensionId,
        getURL: (path: string) => `${extensionUrl}${path}`,
        getContexts: vi.fn(async () => [{}]),
        onMessage: { addListener: vi.fn() },
        sendMessage: vi.fn(async (message: Record<string, unknown>) => {
          sent.push(message);
          return {
            ok: true,
            staged: 1,
            bytes: 12,
            url: "blob:archive",
            idle: false,
          };
        }),
      },
      offscreen: { createDocument: vi.fn(), closeDocument: vi.fn() },
      declarativeNetRequest: {
        updateSessionRules: vi.fn(async (value) => {
          rules.push(value);
        }),
      },
    });
    try {
      const transport = createGalleryTransport({
        requestMs: 50,
        cleanupMs: 50,
      });
      await expect(
        transport.archive.stagePage({
          key: "11111111-1111-4111-8111-111111111111",
          fingerprint: "f".repeat(64),
          total: 1,
          index: 0,
          hash: "a".repeat(64),
          url: validImageUrl,
        }),
      ).resolves.toMatchObject({ staged: 1, bytes: 12 });
      await expect(
        transport.archive.stagePage({
          key: "11111111-1111-4111-8111-111111111111",
          fingerprint: "f".repeat(64),
          total: 1,
          index: 0,
          hash: "a".repeat(64),
          url: validFoxUrl,
          site: "hentaifox",
        }),
      ).resolves.toMatchObject({ staged: 1, bytes: 12 });
      await transport.archive.pack({
        key: "11111111-1111-4111-8111-111111111111",
        fingerprint: "f".repeat(64),
        total: 1,
        hashes: ["a".repeat(64)],
        names: ["game_007.jpg"],
      });
      await transport.archive.cleanup("11111111-1111-4111-8111-111111111111");
      expect(
        sent
          .filter(({ type }) => type === "QC_GALLERY_ARCHIVE")
          .map(({ action }) => action),
      ).toEqual(["stagePage", "stagePage", "pack", "cleanup"]);
      expect(sent.find(({ action }) => action === "pack")).toMatchObject({
        input: { names: ["game_007.jpg"] },
      });
      expect(sent.filter(({ action }) => action === "status")).toHaveLength(8);
      expect(rules[0]).toMatchObject({
        addRules: [
          {
            condition: {
              initiatorDomains: [extensionId],
              requestMethods: ["get"],
              resourceTypes: ["xmlhttprequest"],
            },
          },
        ],
      });
      expect(rules[0]).toMatchObject({
        addRules: [
          {
            action: {
              requestHeaders: [
                { header: "Referer", value: "https://hitomi.la/" },
              ],
            },
          },
        ],
      });
      expect(rules[2]).toMatchObject({
        addRules: [
          {
            action: {
              requestHeaders: [
                { header: "Referer", value: "https://hentaifox.com/" },
              ],
            },
            condition: {
              regexFilter: "^https://i3\\.hentaifox\\.com/5/42/1\\.jpg$",
            },
          },
        ],
      });
      expect(rules.at(-1)).toMatchObject({ removeRuleIds: [42_020] });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("不同站點可並行，同站 stage 串行且各自清理 Referer rule", async () => {
    const extensionId = "queuecat-test";
    const extensionUrl = `chrome-extension://${extensionId}/`;
    const foxUrl1 = validFoxUrl;
    const foxUrl2 = "https://i3.hentaifox.com/5/42/2.jpg";
    const ehentaiUrl = "https://a.b.hath.network/h/a/b/ev01_01.webp";
    const blobUrl = `blob:${extensionUrl.slice(0, -1)}/d2e31f84-44ee-4a22-9f04-1a1b2c3d4e5f`;
    const stageStarted = new Map<string, () => void>();
    const startedUrls = new Set<string>();
    const stageReplies = new Map<
      string,
      { promise: Promise<Record<string, unknown>>; resolve: (value: Record<string, unknown>) => void }
    >();
    const prepareStage = (url: string) => {
      let resolveStarted!: () => void;
      stageStarted.set(url, () => resolveStarted());
      const started = new Promise<void>((resolve) => {
        resolveStarted = resolve;
      });
      let resolveReply!: (value: Record<string, unknown>) => void;
      const promise = new Promise<Record<string, unknown>>((resolve) => {
        resolveReply = resolve;
      });
      stageReplies.set(url, { promise, resolve: resolveReply });
      return started;
    };
    const fox1Started = prepareStage(foxUrl1);
    const fox2Started = prepareStage(foxUrl2);
    const ehStarted = prepareStage(ehentaiUrl);
    const activeRules = new Map<number, Record<string, unknown>>();
    const updates: Array<{ removeRuleIds: number[]; addRules?: Array<Record<string, unknown>> }> = [];
    const messages: Array<Record<string, unknown>> = [];
    let documentOpen = false;
    const createDocument = vi.fn(async () => {
      documentOpen = true;
    });
    const closeDocument = vi.fn(async () => {
      documentOpen = false;
    });
    vi.stubGlobal("chrome", {
      runtime: {
        id: extensionId,
        getURL: (path: string) => `${extensionUrl}${path}`,
        getContexts: vi.fn(async () => (documentOpen ? [{}] : [])),
        onMessage: { addListener: vi.fn() },
        sendMessage: vi.fn(async (message: Record<string, unknown>) => {
          messages.push(message);
          if (message.action === "status") return { ok: true, idle: true };
          if (message.action === "prepare")
            return { ok: true, blobUrl, idle: true };
          if (message.action === "stagePage") {
            const input = message.input as { url: string };
            startedUrls.add(input.url);
            stageStarted.get(input.url)?.();
            return stageReplies.get(input.url)!.promise;
          }
          throw new Error(`unexpected action: ${String(message.action)}`);
        }),
      },
      offscreen: { createDocument, closeDocument },
      declarativeNetRequest: {
        updateSessionRules: vi.fn(async (update: {
          removeRuleIds: number[];
          addRules?: Array<Record<string, unknown>>;
        }) => {
          updates.push(update);
          for (const id of update.removeRuleIds) activeRules.delete(id);
          for (const rule of update.addRules || [])
            activeRules.set(rule.id as number, rule);
        }),
      },
    });
    try {
      const transport = createGalleryTransport({ cleanupMs: 50 });
      const fox1 = transport.archive.stagePage({
        key: "11111111-1111-4111-8111-111111111111",
        fingerprint: "f".repeat(64),
        total: 1,
        index: 0,
        hash: "a".repeat(64),
        url: foxUrl1,
        site: "hentaifox",
      });
      await fox1Started;
      const fox2 = transport.archive.stagePage({
        key: "22222222-2222-4222-8222-222222222222",
        fingerprint: "e".repeat(64),
        total: 1,
        index: 0,
        hash: "b".repeat(64),
        url: foxUrl2,
        site: "hentaifox",
      });
      const eh = transport.archive.stagePage({
        key: "33333333-3333-4333-8333-333333333333",
        fingerprint: "d".repeat(64),
        total: 1,
        index: 0,
        hash: "c".repeat(64),
        url: ehentaiUrl,
        site: "ehentai",
      });
      await ehStarted;
      expect(startedUrls.has(foxUrl2)).toBe(false);
      expect(createDocument).toHaveBeenCalledOnce();

      await expect(transport.prepare(validImageUrl)).resolves.toBe(blobUrl);
      expect([...activeRules.keys()].sort()).toEqual([42_018, 42_020]);
      expect(closeDocument).not.toHaveBeenCalled();

      stageReplies.get(ehentaiUrl)!.resolve({ ok: true, staged: 1, bytes: 12 });
      await expect(eh).resolves.toMatchObject({ staged: 1, bytes: 12 });
      expect([...activeRules.keys()]).toEqual([42_020]);
      expect(closeDocument).not.toHaveBeenCalled();

      stageReplies.get(foxUrl1)!.resolve({ ok: true, staged: 1, bytes: 12 });
      await expect(fox1).resolves.toMatchObject({ staged: 1, bytes: 12 });
      await fox2Started;
      expect([...activeRules.keys()]).toEqual([42_020]);
      stageReplies.get(foxUrl2)!.resolve({ ok: true, staged: 1, bytes: 12 });
      await expect(fox2).resolves.toMatchObject({ staged: 1, bytes: 12 });
      expect(activeRules.size).toBe(0);
      expect(updates.some((update) => update.removeRuleIds.includes(42_018))).toBe(true);
      expect(updates.some((update) => update.removeRuleIds.includes(42_020))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("status 首次沒有接收端、之後 ready 時只送一次 stage", async () => {
    const extensionId = "queuecat-test";
    const extensionUrl = `chrome-extension://${extensionId}/`;
    const messages: Array<Record<string, unknown>> = [];
    let statusCalls = 0;
    vi.stubGlobal("chrome", {
      runtime: {
        id: extensionId,
        getURL: (path: string) => `${extensionUrl}${path}`,
        getContexts: vi.fn(async () => [{}]),
        onMessage: { addListener: vi.fn() },
        sendMessage: vi.fn(async (message: Record<string, unknown>) => {
          messages.push(message);
          if (message.action === "status" && statusCalls++ === 0)
            throw new Error(
              "Could not establish connection. Receiving end does not exist.",
            );
          if (message.action === "status") return { ok: true, idle: true };
          if (message.action === "stagePage")
            return { ok: true, staged: 1, bytes: 12 };
          throw new Error(`unexpected action: ${String(message.action)}`);
        }),
      },
      offscreen: { createDocument: vi.fn(), closeDocument: vi.fn() },
      declarativeNetRequest: {
        updateSessionRules: vi.fn(async () => undefined),
      },
    });
    try {
      const transport = createGalleryTransport({ cleanupMs: 200 });
      await expect(
        transport.archive.stagePage({
          key: "11111111-1111-4111-8111-111111111111",
          fingerprint: "f".repeat(64),
          total: 1,
          index: 0,
          hash: "a".repeat(64),
          url: validImageUrl,
        }),
      ).resolves.toMatchObject({ staged: 1, bytes: 12 });
      expect(messages.filter(({ action }) => action === "status")).toHaveLength(
        3,
      );
      expect(
        messages.filter(
          ({ type, action }) =>
            type === "QC_GALLERY_ARCHIVE" && action === "stagePage",
        ),
      ).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("status 持續未就緒時逾時失敗且不送 stage", async () => {
    const extensionId = "queuecat-test";
    const extensionUrl = `chrome-extension://${extensionId}/`;
    const messages: Array<Record<string, unknown>> = [];
    vi.stubGlobal("chrome", {
      runtime: {
        id: extensionId,
        getURL: (path: string) => `${extensionUrl}${path}`,
        getContexts: vi.fn(async () => [{}]),
        onMessage: { addListener: vi.fn() },
        sendMessage: vi.fn(async (message: Record<string, unknown>) => {
          messages.push(message);
          throw new Error("offscreen listener is not ready");
        }),
      },
      offscreen: { createDocument: vi.fn(), closeDocument: vi.fn() },
      declarativeNetRequest: {
        updateSessionRules: vi.fn(async () => undefined),
      },
    });
    try {
      const transport = createGalleryTransport({ cleanupMs: 120 });
      await expect(
        transport.archive.stagePage({
          key: "11111111-1111-4111-8111-111111111111",
          fingerprint: "f".repeat(64),
          total: 1,
          index: 0,
          hash: "a".repeat(64),
          url: validImageUrl,
        }),
      ).rejects.toThrow("offscreen listener is not ready");
      expect(messages.length).toBeGreaterThan(0);
      expect(
        messages.every(
          ({ type, action }) =>
            type === "QC_GALLERY_TRANSPORT" && action === "status",
        ),
      ).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("stage 回覆傳輸錯誤時不重送可能已提交的 stage", async () => {
    const extensionId = "queuecat-test";
    const extensionUrl = `chrome-extension://${extensionId}/`;
    const messages: Array<Record<string, unknown>> = [];
    vi.stubGlobal("chrome", {
      runtime: {
        id: extensionId,
        getURL: (path: string) => `${extensionUrl}${path}`,
        getContexts: vi.fn(async () => [{}]),
        onMessage: { addListener: vi.fn() },
        sendMessage: vi.fn(async (message: Record<string, unknown>) => {
          messages.push(message);
          if (message.action === "status") return { ok: true, idle: true };
          if (message.action === "stagePage")
            throw new Error(
              "Could not establish connection. Receiving end does not exist.",
            );
          throw new Error(`unexpected action: ${String(message.action)}`);
        }),
      },
      offscreen: { createDocument: vi.fn(), closeDocument: vi.fn() },
      declarativeNetRequest: {
        updateSessionRules: vi.fn(async () => undefined),
      },
    });
    try {
      const transport = createGalleryTransport({ cleanupMs: 200 });
      await expect(
        transport.archive.stagePage({
          key: "11111111-1111-4111-8111-111111111111",
          fingerprint: "f".repeat(64),
          total: 1,
          index: 0,
          hash: "a".repeat(64),
          url: validImageUrl,
        }),
      ).rejects.toThrow("Could not establish connection");
      expect(
        messages.filter(
          ({ type, action }) =>
            type === "QC_GALLERY_ARCHIVE" && action === "stagePage",
        ),
      ).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("清除 session rule 失敗時保留錯誤並取消已回覆的 Blob", async () => {
    const extensionId = "queuecat-test";
    const extensionUrl = `chrome-extension://${extensionId}/`;
    const blobUrl = `blob:${extensionUrl.slice(0, -1)}/d2e31f84-44ee-4a22-9f04-1a1b2c3d4e5f`;
    const blobs = new Set<string>();
    const messages: Array<Record<string, unknown>> = [];
    const closeDocument = vi.fn(async () => undefined);
    const updateSessionRules = vi.fn(
      async (rules: { addRules?: unknown[] }) => {
        if (!rules.addRules) throw new Error("session rule clear failed");
      },
    );
    vi.stubGlobal("chrome", {
      runtime: {
        id: extensionId,
        getURL: (path: string) => `${extensionUrl}${path}`,
        getContexts: vi.fn(async () => [{}]),
        onMessage: { addListener: vi.fn() },
        sendMessage: vi.fn(async (message: Record<string, unknown>) => {
          messages.push(message);
          if (message.action === "prepare") {
            blobs.add(blobUrl);
            return { ok: true, blobUrl };
          }
          if (message.action === "cancel") {
            blobs.delete(blobUrl);
            return { ok: true, idle: blobs.size === 0 };
          }
          return { ok: true, idle: true };
        }),
      },
      offscreen: { createDocument: vi.fn(), closeDocument },
      declarativeNetRequest: { updateSessionRules },
    });
    try {
      const transport = createGalleryTransport({
        requestMs: 50,
        cleanupMs: 50,
      });
      await expect(transport.prepare(validImageUrl)).rejects.toThrow(
        "Could not clear the gallery Referer session rule after one retry",
      );
      expect(messages.map((message) => message.action)).toEqual([
        "prepare",
        "cancel",
        "status",
      ]);
      expect(messages[1].requestId).toBe(messages[0].requestId);
      expect(blobs.size).toBe(0);
      expect(closeDocument).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("session rule 暫時清理失敗時只重試一次並保留成功 Blob", async () => {
    const extensionId = "queuecat-test";
    const extensionUrl = `chrome-extension://${extensionId}/`;
    const blobUrl = `blob:${extensionUrl.slice(0, -1)}/d2e31f84-44ee-4a22-9f04-1a1b2c3d4e5f`;
    const messages: Array<Record<string, unknown>> = [];
    let removeCalls = 0;
    const updateSessionRules = vi.fn(
      async (rules: { addRules?: unknown[] }) => {
        if (!rules.addRules && ++removeCalls === 1)
          throw new Error("temporary session rule clear failure");
      },
    );
    vi.stubGlobal("chrome", {
      runtime: {
        id: extensionId,
        getURL: (path: string) => `${extensionUrl}${path}`,
        getContexts: vi.fn(async () => [{}]),
        onMessage: { addListener: vi.fn() },
        sendMessage: vi.fn(async (message: Record<string, unknown>) => {
          messages.push(message);
          return { ok: true, blobUrl };
        }),
      },
      offscreen: { createDocument: vi.fn(), closeDocument: vi.fn() },
      declarativeNetRequest: { updateSessionRules },
    });
    try {
      const transport = createGalleryTransport({
        requestMs: 50,
        cleanupMs: 50,
      });
      await expect(transport.prepare(validImageUrl)).resolves.toBe(blobUrl);
      expect(updateSessionRules).toHaveBeenCalledTimes(3);
      expect(removeCalls).toBe(2);
      expect(messages.map((message) => message.action)).toEqual([
        "prepare",
        "status",
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("背景 IPC timeout 後以同一 request ID 發出限時 cancel", async () => {
    const extensionId = "queuecat-test";
    const extensionUrl = `chrome-extension://${extensionId}/`;
    const messages: Array<Record<string, unknown>> = [];
    const closeDocument = vi.fn(async () => undefined);
    vi.stubGlobal("chrome", {
      runtime: {
        id: extensionId,
        getURL: (path: string) => `${extensionUrl}${path}`,
        getContexts: vi.fn(async () => [{}]),
        onMessage: { addListener: vi.fn() },
        sendMessage: vi.fn((message: Record<string, unknown>) => {
          messages.push(message);
          if (message.action === "prepare")
            return new Promise<never>(() => undefined);
          return Promise.resolve({ ok: true, idle: true });
        }),
      },
      offscreen: { createDocument: vi.fn(), closeDocument },
      declarativeNetRequest: {
        updateSessionRules: vi.fn(async () => undefined),
      },
    });
    try {
      const transport = createGalleryTransport({ requestMs: 5, cleanupMs: 50 });
      await expect(transport.prepare(validImageUrl)).rejects.toThrow(
        "gallery_transport_timeout",
      );
      expect(messages.map((message) => message.action)).toEqual([
        "prepare",
        "cancel",
        "status",
      ]);
      expect(messages[1].requestId).toBe(messages[0].requestId);
      expect(closeDocument).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("stale release 不建立 offscreen，閒置回收錯誤不蓋過原傳輸錯誤", async () => {
    const extensionId = "queuecat-test";
    const extensionUrl = `chrome-extension://${extensionId}/`;
    const blobUrl = `blob:${extensionUrl.slice(0, -1)}/d2e31f84-44ee-4a22-9f04-1a1b2c3d4e5f`;
    let documentOpen = false;
    const createDocument = vi.fn(async () => {
      documentOpen = true;
    });
    const closeDocument = vi.fn(async () => {
      throw new Error("close failed");
    });
    const sendMessage = vi.fn(async (message: Record<string, unknown>) => {
      if (message.action === "status") return { ok: true, idle: true };
      if (message.action === "prepare")
        return { ok: false, error: "gallery_http_429" };
      if (message.action === "cancel") return { ok: true, idle: true };
      throw new Error(`unexpected action: ${String(message.action)}`);
    });
    vi.stubGlobal("chrome", {
      runtime: {
        id: extensionId,
        getURL: (path: string) => `${extensionUrl}${path}`,
        getContexts: vi.fn(async () => (documentOpen ? [{}] : [])),
        onMessage: { addListener: vi.fn() },
        sendMessage,
      },
      offscreen: { createDocument, closeDocument },
      declarativeNetRequest: {
        updateSessionRules: vi.fn(async () => undefined),
      },
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const transport = createGalleryTransport({ cleanupMs: 50 });
      await expect(transport.release("blob:https://example.org/stale")).resolves.toBeUndefined();
      await expect(transport.release(blobUrl)).resolves.toBeUndefined();
      expect(createDocument).not.toHaveBeenCalled();
      expect(sendMessage).not.toHaveBeenCalled();

      await expect(transport.prepare(validImageUrl)).rejects.toThrow(
        "gallery_http_429",
      );
      expect(closeDocument).toHaveBeenCalledOnce();
      expect(log).toHaveBeenCalledWith(
        "QueueCat 圖庫 offscreen 閒置回收失敗",
        expect.any(Error),
      );
    } finally {
      log.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("逾時取消最後一個 claim 後，晚到的 fetch 不會建立 Blob URL", async () => {
    vi.resetModules();
    const listeners: Array<
      (
        message: unknown,
        sender: chrome.runtime.MessageSender,
        sendResponse: (response: unknown) => void,
      ) => boolean
    > = [];
    vi.stubGlobal("chrome", {
      runtime: {
        id: "queuecat-test",
        getURL: (path: string) => `chrome-extension://queuecat-test/${path}`,
        onMessage: {
          addListener: (listener: (typeof listeners)[number]) =>
            listeners.push(listener),
        },
        sendMessage: vi.fn(async () => undefined),
      },
    });
    let resolveFetch!: (value: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          }),
      ),
    );
    const createObjectURL = vi.spyOn(URL, "createObjectURL");
    try {
      await import("../src/offscreen/gallery");
      const listener = listeners[0];
      const sender = {
        id: "queuecat-test",
        url: "chrome-extension://queuecat-test/background.js",
      } as chrome.runtime.MessageSender;
      const requestId = "timed-out-request";
      const prepareResponse = new Promise<unknown>((resolve) => {
        expect(
          listener(
            {
              type: "QC_GALLERY_TRANSPORT",
              action: "prepare",
              requestId,
              url: validImageUrl,
            },
            sender,
            resolve,
          ),
        ).toBe(true);
      });
      const cancelResponse = vi.fn();
      expect(
        listener(
          {
            type: "QC_GALLERY_TRANSPORT",
            action: "cancel",
            requestId,
            url: validImageUrl,
          },
          sender,
          cancelResponse,
        ),
      ).toBe(false);
      expect(cancelResponse).toHaveBeenCalledWith({ ok: true, idle: false });

      resolveFetch(response(validWebp));
      await expect(prepareResponse).resolves.toMatchObject({
        ok: false,
        error: "gallery_request_cancelled",
        idle: true,
      });
      expect(createObjectURL).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      createObjectURL.mockRestore();
    }
  });

  it("新 source 回收遺失交接的舊 Blob，且相同 source 仍共用 Blob", async () => {
    vi.resetModules();
    const listeners: Array<
      (
        message: unknown,
        sender: chrome.runtime.MessageSender,
        sendResponse: (response: unknown) => void,
      ) => boolean
    > = [];
    const extensionId = "queuecat-test";
    vi.stubGlobal("chrome", {
      runtime: {
        id: extensionId,
        getURL: (path: string) => `chrome-extension://${extensionId}/${path}`,
        onMessage: {
          addListener: (listener: (typeof listeners)[number]) =>
            listeners.push(listener),
        },
        sendMessage: vi.fn(async () => undefined),
      },
    });
    const fetcher = vi.fn(async () => response(validWebp));
    vi.stubGlobal("fetch", fetcher);
    const ids = [
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      "33333333-3333-4333-8333-333333333333",
    ];
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockImplementation(
        () => `blob:chrome-extension://${extensionId}/${ids.shift()}`,
      );
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL");
    try {
      await import("../src/offscreen/gallery");
      const listener = listeners[0];
      const sender = {
        id: extensionId,
        url: `chrome-extension://${extensionId}/background.js`,
      } as chrome.runtime.MessageSender;
      const prepare = (url: string, requestId: string) =>
        new Promise<{ ok: boolean; blobUrl?: string }>((resolve) => {
          listener(
            {
              type: "QC_GALLERY_TRANSPORT",
              action: "prepare",
              requestId,
              url,
            },
            sender,
            (value) => resolve(value as { ok: boolean; blobUrl?: string }),
          );
        });
      const sourceA = validImageUrl;
      const sourceB = validImageUrl.replace("/123/45/", "/124/45/");
      const sourceC = validImageUrl.replace("/123/45/", "/125/45/");
      const blobA = (await prepare(sourceA, "source-a")).blobUrl;
      const blobB = (await prepare(sourceB, "source-b")).blobUrl;
      const sameBlobB = (await prepare(sourceB, "source-b-replay")).blobUrl;
      const blobC = (await prepare(sourceC, "source-c")).blobUrl;

      expect(blobA).not.toBe(blobB);
      expect(sameBlobB).toBe(blobB);
      expect(blobC).not.toBe(blobB);
      expect(fetcher).toHaveBeenCalledTimes(3);
      expect(createObjectURL).toHaveBeenCalledTimes(3);
      expect(revokeObjectURL).toHaveBeenCalledTimes(2);
      expect(revokeObjectURL).toHaveBeenNthCalledWith(1, blobA);
      expect(revokeObjectURL).toHaveBeenNthCalledWith(2, blobB);
    } finally {
      vi.unstubAllGlobals();
      createObjectURL.mockRestore();
      revokeObjectURL.mockRestore();
    }
  });
});
