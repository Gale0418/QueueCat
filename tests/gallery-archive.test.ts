import {
  BlobReader,
  BlobWriter,
  ZipReader,
  ZipWriter,
} from "@zip.js/zip.js/lib/zip-core-external.js";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  createArchiveManager,
  MAX_GALLERY_ARCHIVE_BYTES,
  type ArchiveDirectoryHandle,
  type ArchiveFileHandle,
  type ArchiveStorage,
} from "../src/offscreen/archive";

class MemoryDirectory implements ArchiveDirectoryHandle {
  dirs = new Map<string, MemoryDirectory>();
  files = new Map<string, Uint8Array>();
  failClose = new Set<string>();
  async getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<ArchiveDirectoryHandle> {
    let dir = this.dirs.get(name);
    if (!dir && options?.create) {
      dir = new MemoryDirectory();
      this.dirs.set(name, dir);
    }
    if (!dir) throw new DOMException("missing", "NotFoundError");
    return dir;
  }
  async getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<ArchiveFileHandle> {
    if (!this.files.has(name) && !options?.create)
      throw new DOMException("missing", "NotFoundError");
    if (!this.files.has(name)) this.files.set(name, new Uint8Array());
    return {
      getFile: async () =>
        new File([this.files.get(name)!.slice().buffer as ArrayBuffer], name),
      createWritable: async () => {
        const chunks: Uint8Array[] = [];
        return new WritableStream<Uint8Array>({
          write: (chunk) => {
            chunks.push(chunk.slice());
          },
          close: () => {
            if (this.failClose.delete(name))
              throw new DOMException("quota", "QuotaExceededError");
            const length = chunks.reduce((n, chunk) => n + chunk.length, 0);
            const content = new Uint8Array(length);
            let offset = 0;
            for (const chunk of chunks) {
              content.set(chunk, offset);
              offset += chunk.length;
            }
            this.files.set(name, content);
          },
        });
      },
    };
  }
  async removeEntry(name: string): Promise<void> {
    if (this.files.delete(name)) return;
    if (this.dirs.delete(name)) return;
    throw new DOMException("missing", "NotFoundError");
  }
}

const key = "11111111-1111-4111-8111-111111111111";
const fingerprint = "f".repeat(64);
const hashA = "a".repeat(64);
const hashB = "b".repeat(64);
const urlA = `https://w1.gold-usergeneratedcontent.net/1/1/${hashA}.webp`;
const urlB = `https://w1.gold-usergeneratedcontent.net/1/1/${hashB}.webp`;
function webp(marker: number): Blob {
  return new Blob(
    [
      new Uint8Array([
        0x52,
        0x49,
        0x46,
        0x46,
        marker,
        0,
        0,
        0,
        0x57,
        0x45,
        0x42,
        0x50,
      ]).buffer as ArrayBuffer,
    ],
    { type: "image/webp" },
  );
}
function setup(
  fetcher = vi.fn(async (url: string) => webp(url === urlA ? 1 : 2)),
) {
  const root = new MemoryDirectory();
  const manager = createArchiveManager(
    { getDirectory: async () => root } as ArchiveStorage,
    fetcher,
  );
  return { root, manager, fetcher };
}

describe("ZIP 私有圖庫封裝", () => {
  it("ZIP 新來源的常見影像格式並保留已驗證副檔名", async () => {
    const formats = [
      {
        extension: "jpg",
        mime: "image/jpeg",
        bytes: [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1],
      },
      {
        extension: "png",
        mime: "image/png",
        bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0],
      },
      {
        extension: "gif",
        mime: "image/gif",
        bytes: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0],
      },
      {
        extension: "avif",
        mime: "image/avif",
        bytes: [0, 0, 0, 0, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66],
      },
    ];
    const root = new MemoryDirectory();
    const manager = createArchiveManager(
      { getDirectory: async () => root } as ArchiveStorage,
      async (url, site) => {
        expect(site).toBe("hentaifox");
        const format = formats.find((candidate) =>
          url.endsWith(`.${candidate.extension}`),
        );
        if (!format) throw new Error("unexpected image URL");
        return new Blob([new Uint8Array(format.bytes)], { type: format.mime });
      },
    );
    const common = {
      key,
      fingerprint,
      total: formats.length,
      site: "hentaifox" as const,
    };
    const hashes = formats.map((_, index) => String(index + 1).repeat(64));
    for (let index = 0; index < formats.length; index++) {
      const format = formats[index];
      await manager.stagePage({
        ...common,
        index,
        hash: hashes[index],
        url: `https://i3.hentaifox.com/5/42/${index + 1}.${format.extension}`,
      });
    }
    const result = await manager.pack({
      ...common,
      hashes,
      names: formats.map(
        (format, index) => `page-${index}.${format.extension}`,
      ),
    });
    const reader = new ZipReader(
      new BlobReader(await (await fetch(result.url)).blob()),
    );
    try {
      const entries = await reader.getEntries();
      expect(entries.map((entry) => entry.filename)).toEqual([
        "page-0.jpg",
        "page-1.png",
        "page-2.gif",
        "page-3.avif",
      ]);
    } finally {
      await reader.close();
      await manager.cleanup(key);
    }
  });

  it("以真實 STORE ZIP 保留原始編號、頁面順序、內容與可重用結果", async () => {
    const { manager } = setup();
    const common = {
      key,
      fingerprint,
      total: 2,
      names: ["game_007.jpg", "0042.png"],
    };
    await manager.stagePage({ ...common, index: 0, hash: hashA, url: urlA });
    await manager.stagePage({ ...common, index: 1, hash: hashB, url: urlB });
    const result = await manager.pack({ ...common, hashes: [hashA, hashB] });
    const response = await fetch(result.url);
    const zipBlob = await response.blob();
    expect(zipBlob.type).toBe("application/zip");
    expect(zipBlob.size).toBe(result.bytes);
    const reader = new ZipReader(new BlobReader(zipBlob), { checkCrc32: true });
    try {
      const entries = await reader.getEntries();
      expect(entries.map((entry) => entry.filename)).toEqual([
        "game_007.webp",
        "0042.webp",
      ]);
      if (!("getData" in entries[0]) || !("getData" in entries[1]))
        throw new Error("expected file entries");
      expect([
        ...new Uint8Array(
          await (await entries[0].getData(new BlobWriter())).arrayBuffer(),
        ),
      ]).toEqual([...new Uint8Array(await webp(1).arrayBuffer())]);
      expect([
        ...new Uint8Array(
          await (await entries[1].getData(new BlobWriter())).arrayBuffer(),
        ),
      ]).toEqual([...new Uint8Array(await webp(2).arrayBuffer())]);
    } finally {
      await reader.close();
    }
    expect(await manager.pack({ ...common, hashes: [hashA, hashB] })).toEqual(
      result,
    );
    await manager.cleanup(key);
    expect(manager.idle).toBe(true);
  });

  it("相同 hash 仍按頁索引封裝成兩個獨立 ZIP 頁面", async () => {
    const { manager } = setup();
    const common = {
      key,
      fingerprint,
      total: 2,
      names: ["cg_012.jpg", "cg_012.png"],
    };
    await manager.stagePage({ ...common, index: 0, hash: hashA, url: urlA });
    await manager.stagePage({ ...common, index: 1, hash: hashA, url: urlA });
    const result = await manager.pack({ ...common, hashes: [hashA, hashA] });
    const zipBlob = await (await fetch(result.url)).blob();
    const reader = new ZipReader(new BlobReader(zipBlob), { checkCrc32: true });
    try {
      const entries = await reader.getEntries();
      expect(entries.map((entry) => entry.filename)).toEqual([
        "cg_012.webp",
        "cg_012 (2).webp",
      ]);
      for (const entry of entries) {
        if (!("getData" in entry)) throw new Error("expected file entries");
        expect([
          ...new Uint8Array(
            await (await entry.getData(new BlobWriter())).arrayBuffer(),
          ),
        ]).toEqual([...new Uint8Array(await webp(1).arrayBuffer())]);
      }
    } finally {
      await reader.close();
    }
    await manager.cleanup(key);
  });

  it("拒絕超前索引與不一致 receipt，重送已提交頁面不會重抓", async () => {
    const { manager, fetcher } = setup();
    const common = { key, fingerprint, total: 2 };
    await expect(
      manager.stagePage({ ...common, index: 1, hash: hashB, url: urlB }),
    ).rejects.toThrow("gallery_archive_stage_missing");
    await manager.stagePage({ ...common, index: 0, hash: hashA, url: urlA });
    await manager.stagePage({ ...common, index: 0, hash: hashA, url: urlA });
    expect(fetcher).toHaveBeenCalledOnce();
    await expect(
      manager.stagePage({ ...common, index: 0, hash: hashB, url: urlB }),
    ).rejects.toThrow("gallery_archive_receipt_mismatch");
  });

  it("檔名變更或舊版 ready receipt 缺少檔名時，沿用暫存重新封裝", async () => {
    const { manager, root, fetcher } = setup();
    const common = { key, fingerprint, total: 1, hashes: [hashA] };
    await manager.stagePage({ ...common, index: 0, hash: hashA, url: urlA });
    const first = await manager.pack({ ...common, names: ["old.jpg"] });
    const renamed = await manager.pack({ ...common, names: ["game_042.png"] });
    expect(renamed.url).not.toBe(first.url);
    const item = (await (
      await root.getDirectoryHandle("queuecat-archives")
    ).getDirectoryHandle(key)) as MemoryDirectory;
    const receipt = JSON.parse(
      new TextDecoder().decode(item.files.get("receipt.json")),
    );
    delete receipt.ready.names;
    item.files.set(
      "receipt.json",
      new TextEncoder().encode(JSON.stringify(receipt)),
    );
    const repacked = await manager.pack({ ...common, names: ["game_042.png"] });
    expect(repacked.url).not.toBe(renamed.url);
    const reader = new ZipReader(
      new BlobReader(await (await fetch(repacked.url)).blob()),
    );
    try {
      expect(
        (await reader.getEntries()).map((entry) => entry.filename),
      ).toEqual(["game_042.webp"]);
    } finally {
      await reader.close();
    }
    expect(fetcher).toHaveBeenCalledOnce();
    await manager.cleanup(key);
    expect(manager.idle).toBe(true);
  });

  it("拒絕缺頁、多頁或無效的檔名清單，不建立封裝檔", async () => {
    const { manager, root } = setup();
    for (const names of [
      [],
      ["a.jpg", "b.jpg"],
      [""],
      ["a\n.jpg"],
      ["x".repeat(513)],
    ]) {
      await expect(
        manager.pack({ key, fingerprint, total: 1, hashes: [hashA], names }),
      ).rejects.toThrow("gallery_archive_limit");
    }
    expect(root.dirs.size).toBe(0);
  });

  it("quota 會明確失敗，半寫 receipt 可安全重試", async () => {
    const { root, manager } = setup();
    const item = (await (
      await root.getDirectoryHandle("queuecat-archives", { create: true })
    ).getDirectoryHandle(key, { create: true })) as MemoryDirectory;
    item.failClose.add("receipt.json");
    const input = {
      key,
      fingerprint,
      total: 1,
      index: 0,
      hash: hashA,
      url: urlA,
    };
    await expect(manager.stagePage(input)).rejects.toThrow(
      "gallery_archive_storage_full",
    );
    await expect(manager.stagePage(input)).resolves.toMatchObject({
      staged: 1,
    });
  });

  it("stage 在跨過 8 GiB 硬上限前拒絕寫入，並拒絕超出頁數或單頁上限的 receipt", async () => {
    const { root, manager, fetcher } = setup();
    const archiveRoot = await root.getDirectoryHandle("queuecat-archives", {
      create: true,
    });
    const item = (await archiveRoot.getDirectoryHandle(key, {
      create: true,
    })) as MemoryDirectory;
    expect(MAX_GALLERY_ARCHIVE_BYTES).toBe(8 * 1024 * 1024 * 1024);
    const pagesAtLimit = MAX_GALLERY_ARCHIVE_BYTES / (32 * 1024 * 1024);
    const validEntries = Array.from({ length: pagesAtLimit }, (_, index) => ({
      index,
      size: 32 * 1024 * 1024,
      contentSHA: hashA,
      sourceHash: hashA,
    }));
    item.files.set(
      "receipt.json",
      new TextEncoder().encode(
        JSON.stringify({
          version: 1,
          fingerprint,
          total: pagesAtLimit + 1,
          entries: validEntries,
        }),
      ),
    );
    await expect(
      manager.stagePage({
        key,
        fingerprint,
        total: pagesAtLimit + 1,
        index: pagesAtLimit,
        hash: hashA,
        url: urlA,
      }),
    ).rejects.toThrow("gallery_archive_size_limit");
    expect(fetcher).toHaveBeenCalledOnce();
    expect(item.files.has(`page-${pagesAtLimit}.webp`)).toBe(false);

    const otherKey = "22222222-2222-4222-8222-222222222222";
    const other = (await archiveRoot.getDirectoryHandle(otherKey, {
      create: true,
    })) as MemoryDirectory;
    other.files.set(
      "receipt.json",
      new TextEncoder().encode(
        JSON.stringify({
          version: 1,
          fingerprint,
          total: 1,
          entries: [
            {
              index: 0,
              size: 32 * 1024 * 1024 + 1,
              contentSHA: hashA,
              sourceHash: hashA,
            },
          ],
        }),
      ),
    );
    await expect(
      manager.stagePage({
        key: otherKey,
        fingerprint,
        total: 1,
        index: 0,
        hash: hashA,
        url: urlA,
      }),
    ).rejects.toThrow("gallery_archive_receipt_mismatch");
  });

  it("可從合成的 282 頁、超過 2 GiB receipt 後續存小頁並保留舊頁", async () => {
    const { root, manager } = setup();
    const archiveRoot = await root.getDirectoryHandle("queuecat-archives", {
      create: true,
    });
    const item = (await archiveRoot.getDirectoryHandle(key, {
      create: true,
    })) as MemoryDirectory;
    const priorBlob = webp(1);
    const priorBytes = new Uint8Array(await priorBlob.arrayBuffer());
    const priorDigest = createHash("sha256").update(priorBytes).digest("hex");
    const pageCount = 282;
    const virtualPageSize = 8 * 1024 * 1024;
    const priorEntries = Array.from({ length: pageCount }, (_, index) => ({
      index,
      // Virtual accounting keeps this fixture tiny while modeling old staged
      // progress above 2 GiB. The page payloads below are small sentinels.
      size: virtualPageSize,
      contentSHA: priorDigest,
      sourceHash: hashA,
    }));
    const originalReceipt = {
      version: 1,
      fingerprint,
      total: pageCount + 1,
      entries: priorEntries,
    };
    for (let index = 0; index < pageCount; index++)
      item.files.set(`page-${index}.webp`, priorBytes.slice());
    item.files.set(
      "receipt.json",
      new TextEncoder().encode(JSON.stringify(originalReceipt)),
    );

    const result = await manager.stagePage({
      key,
      fingerprint,
      total: pageCount + 1,
      index: pageCount,
      hash: hashB,
      url: urlB,
    });

    expect(pageCount * virtualPageSize).toBeGreaterThan(
      2 * 1024 * 1024 * 1024,
    );
    expect(result).toEqual({
      staged: pageCount + 1,
      bytes: pageCount * virtualPageSize + webp(2).size,
    });
    for (let index = 0; index < pageCount; index++)
      expect(item.files.get(`page-${index}.webp`)).toEqual(priorBytes);
    const updated = JSON.parse(
      new TextDecoder().decode(item.files.get("receipt.json")),
    );
    expect(updated.entries.slice(0, pageCount)).toEqual(priorEntries);
    expect(updated.entries[pageCount]).toMatchObject({
      index: pageCount,
      size: webp(2).size,
      sourceHash: hashB,
    });
    expect(item.files.get(`page-${pageCount}.webp`)).toEqual(
      new Uint8Array(await webp(2).arrayBuffer()),
    );
  });

  it("pack 遇到儲存空間不足時保留已驗證頁面，清除暫存並可重試", async () => {
    const { root, manager } = setup();
    const common = {
      key,
      fingerprint,
      total: 2,
      hashes: [hashA, hashB],
      names: ["page-1.jpg", "page-2.jpg"],
    };
    await manager.stagePage({ ...common, index: 0, hash: hashA, url: urlA });
    await manager.stagePage({ ...common, index: 1, hash: hashB, url: urlB });
    const item = (await (
      await root.getDirectoryHandle("queuecat-archives")
    ).getDirectoryHandle(key)) as MemoryDirectory;
    const pagesBefore = [
      item.files.get("page-0.webp")!.slice(),
      item.files.get("page-1.webp")!.slice(),
    ];
    const receiptBefore = item.files.get("receipt.json")!.slice();
    item.files.set("gallery.zip.part", new Uint8Array([1, 2, 3]));
    item.failClose.add("gallery.zip");

    await expect(manager.pack(common)).rejects.toThrow(
      "gallery_archive_storage_full",
    );
    expect(item.files.get("page-0.webp")).toEqual(pagesBefore[0]);
    expect(item.files.get("page-1.webp")).toEqual(pagesBefore[1]);
    expect(item.files.get("receipt.json")).toEqual(receiptBefore);
    expect(item.files.get("gallery.zip.part")).toBeUndefined();
    expect(item.files.get("gallery.zip")?.byteLength ?? 0).toBe(0);

    const result = await manager.pack(common);
    const reader = new ZipReader(
      new BlobReader(await (await fetch(result.url)).blob()),
      { checkCrc32: true },
    );
    try {
      const entries = await reader.getEntries();
      expect(entries.map((entry) => entry.filename)).toEqual([
        "page-1.webp",
        "page-2.webp",
      ]);
    } finally {
      await reader.close();
      await manager.cleanup(key);
    }
  });

  it("zip.js 的小型強制 ZIP64 封裝可由同套 reader 讀回", async () => {
    const writer = new ZipWriter(new BlobWriter("application/zip"), {
      level: 0,
      useWebWorkers: false,
      zip64: true,
    });
    await writer.add("small.webp", new BlobReader(webp(1)), {
      level: 0,
      useWebWorkers: false,
      compressionMethod: 0,
    });
    const zip = await writer.close();
    const bytes = new Uint8Array(await zip.arrayBuffer());
    const hasSignature = (signature: number) => {
      for (let index = 0; index <= bytes.length - 4; index++)
        if (
          bytes[index] === (signature & 0xff) &&
          bytes[index + 1] === ((signature >>> 8) & 0xff) &&
          bytes[index + 2] === ((signature >>> 16) & 0xff) &&
          bytes[index + 3] === ((signature >>> 24) & 0xff)
        )
          return true;
      return false;
    };
    expect(hasSignature(0x06064b50)).toBe(true); // ZIP64 end of central directory
    expect(hasSignature(0x07064b50)).toBe(true); // ZIP64 locator

    const reader = new ZipReader(new BlobReader(zip), { checkCrc32: true });
    try {
      const entries = await reader.getEntries();
      expect(entries.map((entry) => entry.filename)).toEqual(["small.webp"]);
      if (!("getData" in entries[0])) throw new Error("expected file entry");
      expect(
        new Uint8Array(
          await (await entries[0].getData(new BlobWriter())).arrayBuffer(),
        ),
      ).toEqual(new Uint8Array(await webp(1).arrayBuffer()));
    } finally {
      await reader.close();
    }
  });

  it("pack manifest mismatch 會拒絕，不會留下可下載半成品", async () => {
    const { manager, root } = setup();
    await manager.stagePage({
      key,
      fingerprint,
      total: 1,
      index: 0,
      hash: hashA,
      url: urlA,
    });
    await expect(
      manager.pack({
        key,
        fingerprint,
        total: 1,
        hashes: [hashB],
        names: ["cg_007.jpg"],
      }),
    ).rejects.toThrow("gallery_archive_receipt_mismatch");
    const item = await (
      await root.getDirectoryHandle("queuecat-archives")
    ).getDirectoryHandle(key);
    await expect(item.getFileHandle("gallery.zip")).rejects.toThrow();
  });

  it("staged page 遺失時 pack 回 receipt mismatch", async () => {
    const { root, manager } = setup();
    await manager.stagePage({
      key,
      fingerprint,
      total: 1,
      index: 0,
      hash: hashA,
      url: urlA,
    });
    const archiveRoot = await root.getDirectoryHandle("queuecat-archives");
    const item = (await archiveRoot.getDirectoryHandle(key)) as MemoryDirectory;
    item.files.delete("page-0.webp");

    await expect(
      manager.pack({
        key,
        fingerprint,
        total: 1,
        hashes: [hashA],
        names: ["cg_007.jpg"],
      }),
    ).rejects.toThrow("gallery_archive_receipt_mismatch");
  });
});
