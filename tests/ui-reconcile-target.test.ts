// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { initialState, STORAGE_KEY, type AppState } from "../src/shared/types";

vi.mock("../src/ui/client", () => ({
  preview: false,
  request: vi.fn(async () => ({ ok: true, state: initialState() })),
  findDownloads: vi.fn(async () => ({ ok: true, downloads: [] })),
  scenario: vi.fn(),
}));

afterEach(() => {
  storageListener = undefined;
  window.dispatchEvent(new Event("pagehide"));
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
  history.replaceState(null, "", "#");
});

let storageListener:
  | ((changes: Record<string, { newValue: AppState }>, area: string) => void)
  | undefined;

function stateWithTwoReconcileTargets(): AppState {
  const state = initialState();
  const now = Date.now();
  state.running = true;
  state.activeId = "kat-active";
  state.activeIds = { katfile: "kat-active", ehentai: "eh/target?1" };
  state.items = [
    {
      id: "kat-active",
      sourceUrl: "https://katfile.biz/abcdefgh/file.zip.html",
      title: "Katfile record",
      status: "blocked",
      reason: "needs reconciliation",
      createdAt: now,
      updatedAt: now,
      events: [],
    },
    {
      id: "eh/target?1",
      sourceUrl: "https://e-hentai.org/g/42/0123456789/",
      title: "E-Hentai record",
      status: "verification",
      ehArchive: { openedAt: now },
      createdAt: now,
      updatedAt: now,
      events: [],
    },
  ];
  return state;
}

async function mount(state: AppState, hash: string, popup = false) {
  document.body.innerHTML = '<div id="app"></div>';
  document.body.className = popup ? "popup" : "";
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: false,
  });
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
  }));
  vi.stubGlobal("chrome", {
    runtime: { id: "test-extension" },
    extension: { getViews: () => [] },
    notifications: { getPermissionLevel: vi.fn(async () => "granted") },
    storage: {
      onChanged: {
        addListener: (listener: typeof storageListener) => {
          storageListener = listener;
        },
      },
    },
  });
  history.replaceState({}, "", hash);
  const client = await import("../src/ui/client");
  vi.mocked(client.request).mockResolvedValue({ ok: true, state });
  await import("../src/ui/main");
  await new Promise((resolve) => setTimeout(resolve, 0));
  return client;
}

function publishState(state: AppState): void {
  storageListener?.({ [STORAGE_KEY]: { newValue: state } }, "local");
}

it("popup updates visible counts and active records without rendering the manager's hidden rows", async () => {
  const state = stateWithTwoReconcileTargets();
  state.items.push(...Array.from({ length: 101 }, (_, i) => ({
    ...state.items[0], id: `queued-${i}`, status: "queued" as const,
  })));
  await mount(state, "#", true);
  expect(document.querySelectorAll(".current-lane")).toHaveLength(2);
  expect(document.querySelector("#popup-summary")?.textContent).toContain("102");
  expect(document.querySelector("#queue-list")?.childElementCount).toBe(0);

  const next = structuredClone(state);
  next.items.at(-1)!.status = "complete";
  publishState(next);
  expect(document.querySelector("#popup-summary")?.textContent).toContain("101");
  expect(document.querySelector("#queue-list")?.childElementCount).toBe(0);
});

it("popup passes the selected non-first lane item when opening reconciliation", async () => {
  const state = stateWithTwoReconcileTargets();
  const client = await mount(state, "#", true);

  document
    .querySelector<HTMLButtonElement>(
      '.current-lane[data-lane="ehentai"] [data-action="reconcile"]',
    )!
    .click();
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(client.request).toHaveBeenCalledWith({
    kind: "open-manager",
    section: "reconcile",
    itemId: "eh/target?1",
  });
});

it("manager resolves the encoded target and never falls back for invalid IDs", async () => {
  const state = stateWithTwoReconcileTargets();
  const encodedId = encodeURIComponent("eh/target?1");
  await mount(state, `#reconcile=${encodedId}`);

  const panel = document.querySelector<HTMLElement>("#reconcile-panel")!;
  expect(panel.hidden).toBe(false);
  expect(panel.textContent).toContain("E-Hentai record");
  expect(panel.textContent).not.toContain("Katfile record");

  window.dispatchEvent(new Event("pagehide"));
  vi.resetModules();
  const client = await mount(state, "#reconcile=missing-item");
  expect(document.querySelector<HTMLElement>("#reconcile-panel")!.hidden).toBe(
    true,
  );
  expect(
    document.querySelector('#reconcile-panel [data-action="find-downloads"]'),
  ).toBeNull();
  expect(client.findDownloads).not.toHaveBeenCalled();
});

it("legacy #reconcile still uses activeId when no explicit target is present", async () => {
  const state = stateWithTwoReconcileTargets();
  await mount(state, "#reconcile");

  const panel = document.querySelector<HTMLElement>("#reconcile-panel")!;
  expect(panel.hidden).toBe(false);
  expect(panel.textContent).toContain("Katfile record");
});

it("malformed target encoding leaves reconciliation unselected", async () => {
  await mount(stateWithTwoReconcileTargets(), "#reconcile=%E0%A4%A");
  expect(document.querySelector<HTMLElement>("#reconcile-panel")!.hidden).toBe(
    true,
  );
});

it("lane resume focus stays with the same lane after a progress refresh", async () => {
  const state = stateWithTwoReconcileTargets();
  state.activeIds = undefined;
  state.activeId = undefined;
  state.pausedLanes = ["katfile", "ehentai"];
  await mount(state, "#");
  const resume = document.querySelector<HTMLButtonElement>(
    '.lane-paused[data-lane="ehentai"] [data-action="start"]',
  )!;
  resume.focus();

  const updated = structuredClone(state);
  updated.externalWaitReason = "external_download";
  publishState(updated);

  expect(document.activeElement).toMatchObject({ dataset: { lane: "ehentai" } });
});

it("an external wait without a tracked transfer shows no fake progress or Chrome control", async () => {
  const state = initialState();
  state.externalWaitReason = "external_download";
  await mount(state, "#");

  const external = document.querySelector<HTMLElement>(
    '#current .current-lane[data-lane="katfile"]',
  )!;
  expect(external.dataset.status).toBe("waiting");
  expect(external.querySelector(".progress-line")).toBeNull();
  expect(external.querySelector('[data-action="downloads"]')).toBeNull();
});

it("announces discrete progress changes for every active gallery lane", async () => {
  const state = stateWithTwoReconcileTargets();
  const hitomi = {
    ...state.items[0],
    id: "hitomi-active",
    sourceUrl: "https://hitomi.la/galleries/1234567.html",
    title: "Hitomi page",
    status: "preparing" as const,
    gallery: { id: "1234567", title: "Hitomi", completed: 0, total: 4, output: "zip" as const },
  };
  const zerochan = {
    ...state.items[1],
    id: "zerochan-active",
    sourceUrl: "https://www.zerochan.net/12345",
    title: "Zerochan page",
    status: "preparing" as const,
    gallery: { id: "12345", title: "Zerochan", completed: 0, total: 4, output: "zip" as const },
  };
  state.items = [hitomi, zerochan];
  state.activeId = hitomi.id;
  state.activeIds = { hitomi: hitomi.id, zerochan: zerochan.id };
  await mount(state, "#");
  const announcement = document.querySelector<HTMLElement>("#status-announcement")!;
  const before = announcement.textContent;

  const updated = structuredClone(state);
  updated.items[1].gallery!.archive = {
    key: "zerochan-active",
    fingerprint: "a".repeat(64),
    staged: 1,
    bytes: 12,
    phase: "collecting",
  };
  publishState(updated);

  expect(announcement.textContent).not.toBe(before);
});

it("ignores a late download lookup after switching reconciliation targets", async () => {
  const state = stateWithTwoReconcileTargets();
  const client = await mount(state, "#");
  let resolveLookup!: (result: { ok: true; downloads: never[] }) => void;
  vi.mocked(client.findDownloads).mockImplementation(
    () => new Promise((resolve) => { resolveLookup = resolve; }),
  );

  document.querySelector<HTMLButtonElement>(
    '.current-lane[data-lane="katfile"] [data-action="reconcile"]',
  )!.click();
  document.querySelector<HTMLButtonElement>(
    '#reconcile-panel [data-action="find-downloads"]',
  )!.click();
  document.querySelector<HTMLButtonElement>(
    '.current-lane[data-lane="ehentai"] [data-action="reconcile"]',
  )!.click();
  expect(
    document.querySelector<HTMLButtonElement>(
      '#reconcile-panel [data-action="find-downloads"]',
    )!.disabled,
  ).toBe(false);

  resolveLookup({
    ok: true,
    downloads: [{ filename: "stale.zip" } as never],
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(document.querySelector("#reconcile-panel")?.textContent).not.toContain(
    "stale.zip",
  );
  expect(document.querySelector("#reconcile-panel")?.textContent).toContain(
    "E-Hentai record",
  );
});

it("a successful old adoption does not close a newly selected reconciliation panel", async () => {
  const state = stateWithTwoReconcileTargets();
  const client = await mount(state, "#");
  vi.mocked(client.findDownloads).mockResolvedValue({
    ok: true,
    downloads: [{ id: 5, filename: "katfile.zip", host: "katfile.biz", state: "in_progress", bytesReceived: 1, totalBytes: 10, startTime: Date.now() } as never],
  });
  let finishAdopt!: () => void;
  vi.mocked(client.request).mockImplementation(async (command) => {
    if (!command || command.kind !== "adopt-download")
      return { ok: true, state };
    await new Promise<void>((resolve) => { finishAdopt = resolve; });
    const adopted = structuredClone(state);
    const target = adopted.items.find((item) => item.id === command.id)!;
    target.downloadId = command.downloadId;
    return { ok: true, state: adopted };
  });

  document.querySelector<HTMLButtonElement>(
    '.current-lane[data-lane="katfile"] [data-action="reconcile"]',
  )!.click();
  document.querySelector<HTMLButtonElement>(
    '#reconcile-panel [data-action="find-downloads"]',
  )!.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  document.querySelector<HTMLButtonElement>(
    '#reconcile-panel [data-action="adopt-download"]',
  )!.click();
  document.querySelector<HTMLButtonElement>(
    '.current-lane[data-lane="ehentai"] [data-action="reconcile"]',
  )!.click();
  finishAdopt();
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(document.querySelector<HTMLElement>("#reconcile-panel")!.hidden).toBe(
    false,
  );
  expect(document.querySelector("#reconcile-panel")?.textContent).toContain(
    "E-Hentai record",
  );
});

it.each(["#reconcile", "#reconcile=kat-active"])(
  "confirms successful adoption after the target leaves reconciliation eligibility (%s)",
  async (hash) => {
    const state = stateWithTwoReconcileTargets();
    const client = await mount(state, hash);
    vi.mocked(client.findDownloads).mockResolvedValue({
      ok: true,
      downloads: [{ id: 5, filename: "katfile.zip", host: "katfile.biz", state: "complete", bytesReceived: 10, totalBytes: 10, startTime: Date.now() } as never],
    });
    vi.mocked(client.request).mockImplementation(async (command) => {
      if (command?.kind !== "adopt-download") return { ok: true, state };
      const adopted = structuredClone(state);
      Object.assign(adopted.items[0], { downloadId: command.downloadId, status: "complete" });
      adopted.activeId = adopted.items[1].id;
      adopted.activeIds = { ehentai: adopted.items[1].id };
      return { ok: true, state: adopted };
    });

    document.querySelector<HTMLButtonElement>(
      '#reconcile-panel [data-action="find-downloads"]',
    )!.click();
    const selectAdopt = () => document.querySelector<HTMLButtonElement>(
      '#reconcile-panel [data-action="adopt-download"]',
    );
    await vi.waitFor(() => expect(selectAdopt()).not.toBeNull(), { timeout: 1500 });
    selectAdopt()!.click();

    await vi.waitFor(() => {
      expect(document.querySelector<HTMLElement>("#reconcile-panel")!.hidden).toBe(true);
      expect(document.querySelector("#toast")?.textContent).toContain("Linked with Chrome download");
    }, { timeout: 1500 });
  },
);
