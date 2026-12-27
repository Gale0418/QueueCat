import { afterEach, describe, expect, it, vi } from "vitest";
import { createGalleryHttp } from "../src/background/gallery-site-http";
import { createEhentaiTabHttp } from "../src/background/ehentai-tab";
import {
  parseGallerySource,
  isGalleryMediaUrl,
} from "../src/shared/gallery-sources";
import { previewUrls } from "../src/shared/urls";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("gallery source URLs", () => {
  it.each([
    [
      "ehentai",
      "https://e-hentai.org/g/42/0123456789/?p=2",
      "https://e-hentai.org/g/42/0123456789/",
    ],
    ["nhentai", "https://nhentai.net/g/42/3/", "https://nhentai.net/g/42/"],
    [
      "hentaifox",
      "https://hentaifox.com/gallery/42",
      "https://hentaifox.com/gallery/42/",
    ],
    [
      "nozomi",
      "https://nozomi.la/post/42.html#image",
      "https://nozomi.la/post/42.html",
    ],
    [
      "danbooru",
      "https://danbooru.donmai.us/posts/42?tags=test",
      "https://danbooru.donmai.us/posts/42",
    ],
    [
      "gelbooru",
      "https://gelbooru.com/index.php?id=42&s=view&page=post",
      "https://gelbooru.com/index.php?page=post&s=view&id=42",
    ],
    [
      "zerochan",
      "https://zerochan.net/42#large",
      "https://www.zerochan.net/42",
    ],
  ])("normalizes %s as an independent source", (site, input, url) => {
    expect(parseGallerySource(input)).toEqual({ site, id: "42", url });
  });

  it("deduplicates aliases while preserving the same ID from different sites", () => {
    const rows = previewUrls(
      [
        "https://nhentai.net/g/42/",
        "https://nhentai.net/g/42/2/",
        "https://www.zerochan.net/42",
        "https://www.pixiv.net/artworks/42",
        "https://e-hentai.org/tag/example",
        "https://www.zerochan.net:8443/42",
      ].join("\n"),
    );
    expect(rows.map((row) => row.status)).toEqual([
      "valid",
      "duplicate",
      "valid",
      "unsupported",
      "unsupported",
      "unsupported",
    ]);
  });

  it("validates the source-specific media host, not just the extension", () => {
    expect(
      isGalleryMediaUrl(
        "zerochan",
        "https://static.zerochan.net/Work.full.42.jpg",
      ),
    ).toBe(true);
    expect(
      isGalleryMediaUrl(
        "zerochan",
        "https://static.zerochan.net.example.org/42.jpg",
      ),
    ).toBe(false);
    expect(
      isGalleryMediaUrl(
        "danbooru",
        "https://static.zerochan.net/Work.full.42.jpg",
      ),
    ).toBe(false);
  });

  it("limits E-Hentai reading images to HTTPS H@H image paths", () => {
    const media = "https://a1.b2.hath.network:8443/h/a/b/ev01_01.webp";
    const originMedia = "https://a1.hath.network/om/12345678/a-b/c-d/800/e1f2/ev01_01.webp";
    expect(isGalleryMediaUrl("ehentai", media)).toBe(true);
    expect(isGalleryMediaUrl("ehentai", originMedia)).toBe(true);
    for (const invalid of [
      media.replace(".hath.network", ".hath.network.test"),
      media.replace("https:", "http:"),
      media + "?signed=123",
      "https://e-hentai.org/fullimg/42/1/ev01_01.png",
      "https://a1.b2.hath.network/archive/42.webp",
      originMedia.replace("a1.", "a1.b2."),
      originMedia.replace("/800/", "/other/"),
      originMedia + "?x=1",
    ]) expect(isGalleryMediaUrl("ehentai", invalid)).toBe(false);
  });
});

describe("gallery metadata transport", () => {
  it("requests E-Hentai reader metadata anonymously and rejects archive endpoints", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("<html></html>"));
    const http = createGalleryHttp(fetcher);
    await http.text("https://e-hentai.org/g/42/0123456789/?p=1", { credentials: "include" });
    expect(fetcher).toHaveBeenCalledWith(
      "https://e-hentai.org/g/42/0123456789/?p=1",
      expect.objectContaining({ credentials: "omit", redirect: "error" }),
    );
    await expect(http.text("https://e-hentai.org/archiver.php?gid=42")).rejects.toMatchObject({
      code: "gallery_invalid_metadata",
    });
    await expect(http.text("https://e-hentai.org/fullimg/42/1")).rejects.toMatchObject({
      code: "gallery_invalid_metadata",
    });
    await expect(http.text("https://e-hentai.org/s/0123456789/42-1?nl=1")).rejects.toMatchObject({
      code: "gallery_invalid_metadata",
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("sends the Gelbooru session key only to the official single-post endpoint", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => new Response("{}"));
    const http = createGalleryHttp(fetcher, async () => ({
      userId: "42",
      apiKey: "fixture-key",
    }));
    await http.json(
      "https://gelbooru.com/index.php?page=dapi&s=post&q=index&id=12&json=1",
    );
    await http.text("https://gelbooru.com/index.php?page=post&s=view&id=12");
    await http.json("https://danbooru.donmai.us/posts/12.json");
    const [authorized, normal, other] = fetcher.mock.calls.map(
      ([url]) => new URL(String(url)),
    );
    expect(authorized.searchParams.get("api_key")).toBe("fixture-key");
    expect(authorized.searchParams.get("user_id")).toBe("42");
    expect(normal.searchParams.has("api_key")).toBe(false);
    expect(other.searchParams.has("api_key")).toBe(false);
    expect(fetcher.mock.calls[0][1]).toMatchObject({
      redirect: "error",
      credentials: "omit",
    });
  });

  it("refuses lookalike hosts and distinguishes rate limits from permission errors", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    const http = createGalleryHttp(fetcher);
    await expect(
      http.text("https://gelbooru.com.example.org/index.php"),
    ).rejects.toMatchObject({ code: "gallery_invalid_metadata" });
    expect(fetcher).not.toHaveBeenCalled();
    await expect(
      http.json("https://danbooru.donmai.us/posts/12.json"),
    ).rejects.toMatchObject({ code: "gallery_access_required" });
    await expect(
      http.json("https://danbooru.donmai.us/posts/12.json"),
    ).rejects.toMatchObject({ code: "gallery_rate_limited" });
  });

  it("parses E-Hentai ban durations and Retry-After headers", async () => {
    const { parseEhentaiBanDurationMs, parseRetryAfterMs } = await import(
      "../src/background/gallery-site-http"
    );
    expect(
      parseEhentaiBanDurationMs(
        "This IP address has been temporarily banned due to an excessive request rate. The ban expires in 3 hours and 27 minutes",
      ),
    ).toBe((3 * 60 + 27) * 60_000);
    expect(
      parseEhentaiBanDurationMs(
        "The ban expires in 1 day, 2 hours and 15 minutes.",
      ),
    ).toBe(((24 + 2) * 60 + 15) * 60_000);
    expect(parseEhentaiBanDurationMs("The ban expires in 45 seconds")).toBe(
      45_000,
    );
    expect(parseEhentaiBanDurationMs("Normal gallery title")).toBeUndefined();
    expect(parseRetryAfterMs("120")).toBe(120_000);
    expect(
      parseRetryAfterMs("Sat, 19 Dec 2026 03:20:00 GMT", Date.parse("Sat, 19 Dec 2026 03:10:00 GMT")),
    ).toBe(600_000);
  });

  it("applies random jitter and AIMD backoff with gradual recovery", async () => {
    vi.resetModules();
    vi.useFakeTimers();
    const {
      EH_READER_MAX_INTERVAL_MS: maxMs,
      EH_READER_RECOVERY_STEP_MS: stepMs,
      EH_READER_RECOVERY_SUCCESS_BATCH: batch,
      EH_READER_REQUEST_INTERVAL_MS: baseMs,
      getEhentaiPacingState,
      recordEhentaiRateLimit,
      recordEhentaiSuccess,
      restoreEhentaiPacingState,
      waitForEhentaiRequestSlot: waitForSlot,
    } = await import("../src/background/gallery-site-http");

    expect(getEhentaiPacingState()).toEqual({
      intervalMs: baseMs,
      successStreak: 0,
    });
    expect(recordEhentaiRateLimit()).toEqual({
      intervalMs: baseMs * 2,
      successStreak: 0,
    });
    expect(recordEhentaiRateLimit()).toEqual({
      intervalMs: maxMs,
      successStreak: 0,
    });
    expect(recordEhentaiRateLimit().intervalMs).toBe(maxMs);

    restoreEhentaiPacingState({ intervalMs: baseMs * 2, successStreak: batch - 1 });
    expect(recordEhentaiSuccess()).toEqual({
      intervalMs: baseMs * 2 - stepMs,
      successStreak: 0,
    });
    for (let i = 0; i < batch * 12; i++) recordEhentaiSuccess();
    expect(getEhentaiPacingState()).toEqual({
      intervalMs: baseMs,
      successStreak: 0,
    });

    vi.spyOn(Math, "random").mockReturnValue(0.5);
    await waitForSlot();
    let secondReady = false;
    const second = waitForSlot().then(() => {
      secondReady = true;
    });
    await vi.advanceTimersByTimeAsync(baseMs + 249);
    expect(secondReady).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await second;
    expect(secondReady).toBe(true);
  });

  it("classifies E-Hentai HTTP 403/503 IP-ban responses as gallery_rate_limited", async () => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const {
      createGalleryHttp: createFreshGalleryHttp,
      EH_READER_REQUEST_INTERVAL_MS: intervalMs,
    } = await import("../src/background/gallery-site-http");
    const banBody =
      "This IP address has been temporarily banned due to an excessive request rate. The ban expires in 3 hours and 27 minutes";
    const expectedBanMs = (3 * 60 + 27) * 60_000;
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(banBody, { status: 403 }))
      .mockResolvedValueOnce(new Response(banBody, { status: 503 }))
      .mockResolvedValueOnce(new Response("Forbidden", { status: 403 }));
    const http = createFreshGalleryHttp(fetcher);
    const url = "https://e-hentai.org/g/42/0123456789/";
    await expect(http.text(url)).rejects.toMatchObject({
      code: "gallery_rate_limited",
      retryAfterMs: expectedBanMs,
    });
    const second = http.text(url);
    const secondExpectation = expect(second).rejects.toMatchObject({
      code: "gallery_rate_limited",
      retryAfterMs: expectedBanMs,
    });
    await vi.advanceTimersByTimeAsync(intervalMs);
    await secondExpectation;
    const third = http.text(url);
    const thirdExpectation = expect(third).rejects.toMatchObject({
      code: "gallery_access_required",
    });
    await vi.advanceTimersByTimeAsync(intervalMs);
    await thirdExpectation;
  });

  it("detects E-Hentai IP ban in reopened tab, closes the temporary tab, and throws gallery_rate_limited", async () => {
    vi.resetModules();
    const { findEhentaiReaderTab } = await import("../src/background/ehentai-tab");
    const url = "https://e-hentai.org/g/42/0123456789/";
    const remove = vi.fn().mockResolvedValue(undefined);
    const executeScript = vi.fn().mockImplementation(async (options) => {
      // Execute the serialized function body in isolation just like chrome.scripting.executeScript.
      const serialized = new Function(
        "location",
        "document",
        `return (${options.func.toString()})(...arguments[2]);`,
      );
      const parsed = new URL(url);
      const result = serialized(
        {
          origin: parsed.origin,
          pathname: parsed.pathname,
          search: parsed.search,
          hash: parsed.hash,
        },
        {
          querySelector: () => null,
          body: {
            innerText:
              "This IP address has been temporarily banned due to an excessive request rate. The ban expires in 3 hours and 27 minutes",
          },
          documentElement: { textContent: "" },
        },
        options.args,
      );
      return [{ result, documentId: "doc-ban" }];
    });
    vi.stubGlobal("chrome", {
      tabs: {
        query: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockResolvedValue({ id: 91, status: "complete", url }),
        get: vi.fn().mockResolvedValue({ id: 91, status: "complete", url }),
        remove,
      },
      scripting: { executeScript },
    });
    await expect(findEhentaiReaderTab(url, true)).rejects.toMatchObject({
      code: "gallery_rate_limited",
      retryAfterMs: (3 * 60 + 27) * 60_000,
    });
    expect(remove).toHaveBeenCalledWith(91);
  });

  it("detects E-Hentai IP ban in an existing tab without closing the user's tab", async () => {
    vi.resetModules();
    const { findEhentaiReaderTab } = await import("../src/background/ehentai-tab");
    const url = "https://e-hentai.org/g/42/0123456789/";
    const remove = vi.fn().mockResolvedValue(undefined);
    const create = vi.fn();
    vi.stubGlobal("chrome", {
      tabs: {
        query: vi.fn().mockResolvedValue([{ id: 55, url }]),
        create,
        remove,
      },
      scripting: {
        executeScript: vi.fn().mockResolvedValue([
          { result: { ok: false, rateLimited: true }, documentId: "doc-open" },
        ]),
      },
    });
    await expect(findEhentaiReaderTab(url, true)).rejects.toMatchObject({
      code: "gallery_rate_limited",
    });
    expect(create).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it("classifies HTTP 403 IP-ban responses inside fetchEhentaiDocument as gallery_rate_limited", async () => {
    vi.resetModules();
    const { createEhentaiTabHttp: createFreshEhentaiTabHttp } = await import(
      "../src/background/ehentai-tab"
    );
    const source = {
      site: "ehentai" as const,
      id: "42",
      url: "https://e-hentai.org/g/42/0123456789/",
    };
    const executeScript = vi.fn().mockImplementation(async (options) => {
      const serialized = new Function(
        "location",
        "document",
        "fetch",
        `return (${options.func.toString()})(...arguments[3]);`,
      );
      const parsed = new URL(source.url);
      const result = await serialized(
        {
          origin: parsed.origin,
          pathname: parsed.pathname,
          search: parsed.search,
          hash: parsed.hash,
        },
        { querySelector: () => null },
        async () =>
          new Response(
            "This IP address has been temporarily banned due to an excessive request rate.",
            { status: 403 },
          ),
        options.args,
      );
      return [{ result }];
    });
    vi.stubGlobal("chrome", { scripting: { executeScript } });
    const readerHttp = createFreshEhentaiTabHttp(source, {
      tabId: 7,
      documentId: "reader-document",
    });
    await expect(
      readerHttp.text("https://e-hentai.org/s/0123456789/42-1"),
    ).rejects.toMatchObject({ code: "gallery_rate_limited" });
  });

  it("shares E-Hentai's 2000 ms HTML request spacing with the reader-tab transport", async () => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    vi.setSystemTime(new Date("2100-01-01T00:00:00Z"));
    const {
      createGalleryHttp: createFreshGalleryHttp,
      EH_READER_REQUEST_INTERVAL_MS: intervalMs,
    } = await import("../src/background/gallery-site-http");
    expect(intervalMs).toBe(2_000);
    const { createEhentaiTabHttp: createFreshEhentaiTabHttp } = await import(
      "../src/background/ehentai-tab"
    );
    const source = {
      site: "ehentai" as const,
      id: "42",
      url: "https://e-hentai.org/g/42/0123456789/",
    };
    const executeScript = vi.fn().mockResolvedValue([
      { result: { ok: true, status: 200, text: "<html></html>" } },
    ]);
    vi.stubGlobal("chrome", { scripting: { executeScript } });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("<html></html>"),
    );
    const visitorHttp = createFreshGalleryHttp(fetcher);
    await visitorHttp.text(source.url);

    const readerHttp = createFreshEhentaiTabHttp(
      source,
      { tabId: 7, documentId: "reader-document" },
    );
    const pending = readerHttp.text(source.url);
    // A system clock correction must not change the already reserved interval.
    vi.setSystemTime(new Date("2000-01-01T00:00:00Z"));
    await vi.advanceTimersByTimeAsync(intervalMs - 1);
    expect(executeScript).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBe("<html></html>");
    expect(executeScript).toHaveBeenCalledOnce();
  });

  it("rechecks delayed throttle timers before admitting each request", async () => {
    vi.resetModules();
    vi.spyOn(Math, "random").mockReturnValue(0);
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    const timers: Array<{
      id: number;
      delay: number;
      callback: () => void;
      cleared: boolean;
      fired: boolean;
    }> = [];
    let nextTimerId = 1;
    vi.stubGlobal(
      "setTimeout",
      ((callback: () => void, delay = 0) => {
        const timer = {
          id: nextTimerId++,
          delay,
          callback,
          cleared: false,
          fired: false,
        };
        timers.push(timer);
        return timer.id;
      }) as typeof setTimeout,
    );
    vi.stubGlobal(
      "clearTimeout",
      ((id: number) => {
        const timer = timers.find((candidate) => candidate.id === id);
        if (timer) timer.cleared = true;
      }) as typeof clearTimeout,
    );

    try {
      const {
        waitForEhentaiRequestSlot: waitForSlot,
        EH_READER_REQUEST_INTERVAL_MS: intervalMs,
      } = await import("../src/background/gallery-site-http");
      await waitForSlot();
      let secondAdmitted = false;
      let thirdAdmitted = false;
      const second = waitForSlot().then(() => {
        secondAdmitted = true;
      });
      const third = waitForSlot().then(() => {
        thirdAdmitted = true;
      });
      expect(timers.map((timer) => timer.delay)).toEqual([intervalMs, intervalMs]);

      // Model a suspended worker where both timers wake late together.
      now = intervalMs * 5;
      timers[0].fired = true;
      timers[0].callback();
      timers[1].fired = true;
      timers[1].callback();
      await Promise.resolve();
      await Promise.resolve();
      expect(secondAdmitted).toBe(true);
      expect(thirdAdmitted).toBe(false);
      const pending = timers.filter((timer) => !timer.cleared && !timer.fired);
      expect(pending.map((timer) => timer.delay)).toEqual([intervalMs]);

      now += intervalMs;
      pending[0].fired = true;
      pending[0].callback();
      await Promise.all([second, third]);
      expect(thirdAdmitted).toBe(true);
    } finally {
      clock.mockRestore();
    }
  });

  it("keeps a cancelled reader-tab request from executing after the shared wait", async () => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    vi.setSystemTime(new Date("2200-01-01T00:00:00Z"));
    const {
      createGalleryHttp: createFreshGalleryHttp,
      EH_READER_REQUEST_INTERVAL_MS: intervalMs,
    } = await import("../src/background/gallery-site-http");
    const { createEhentaiTabHttp: createFreshEhentaiTabHttp } = await import(
      "../src/background/ehentai-tab"
    );
    const source = {
      site: "ehentai" as const,
      id: "42",
      url: "https://e-hentai.org/g/42/0123456789/",
    };
    const executeScript = vi.fn().mockResolvedValue([
      { result: { ok: true, status: 200, text: "<html></html>" } },
    ]);
    vi.stubGlobal("chrome", { scripting: { executeScript } });
    const visitorHttp = createFreshGalleryHttp(async () => new Response("<html></html>"));
    await visitorHttp.text(source.url);

    const controller = new AbortController();
    const readerHttp = createFreshEhentaiTabHttp(
      source,
      { tabId: 7, documentId: "reader-document" },
      controller.signal,
    );
    const pending = readerHttp.text(source.url);
    controller.abort();
    await expect(pending).rejects.toMatchObject({
      code: "gallery_reader_tab_required",
    });
    expect(executeScript).not.toHaveBeenCalled();

    const followup = createFreshEhentaiTabHttp(
      source,
      { tabId: 7, documentId: "reader-document" },
    ).text(source.url);
    await vi.advanceTimersByTimeAsync(intervalMs - 1);
    expect(executeScript).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(followup).resolves.toBe("<html></html>");
    expect(executeScript).toHaveBeenCalledOnce();
  });
});
