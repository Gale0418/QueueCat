import { describe, expect, it } from "vitest";
import {
  ehentaiArchiveUrl,
  isEhentaiArchiveDownload,
} from "../src/shared/ehentai-archive";
import { galleryArchiveFilenames } from "../src/shared/gallery-filenames";
import { normalizeSource, previewUrls, sourceKey } from "../src/shared/urls";

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state;
  };
}

describe("歷史修正轉成有界屬性測試", () => {
  it("來源別名標準化後可冪等去重，且跨站相同數字 ID 不互相吞掉", () => {
    // 歷史：QC-T19 任意 Katfile 單一尾碼、QC-T22 cloud/co 遷移；
    // 7a0519d 加入多站圖庫來源。測試不同 ID 與網址別名組合，而非固定案例。
    const suffixes = ["com", "biz", "co", "cloud", "download", "future"];
    for (let n = 1; n <= 48; n++) {
      const fileId = n.toString(36).padStart(12, "a");
      const suffix = suffixes[n % suffixes.length];
      const bare = `katfile.${suffix}/${fileId}/archive.rar.html?part=${n}#top`;
      const inputs = [
        `http://${bare}`,
        `https://www.${bare}`,
        `https://${bare}`,
      ];
      const normalized = inputs.map(normalizeSource);
      expect(normalized[0]).toBeTruthy();
      expect(normalized[1]).toBe(normalized[0]);
      expect(normalizeSource(normalized[0]!)).toBe(normalized[0]);
      expect(new Set(normalized.map((url) => sourceKey(url!))).size).toBe(1);
      expect(previewUrls(inputs.join("\n")).map((row) => row.status)).toEqual([
        "valid",
        "duplicate",
        "duplicate",
      ]);

      const hitomi = `https://hitomi.la/reader/${n}.html#${n}`;
      const hitomiAlias = `https://www.hitomi.la/galleries/${n}.html?from=${n}`;
      const sameNumberElsewhere = `https://nhentai.net/g/${n}/${n}/`;
      const rows = previewUrls(
        [hitomi, hitomiAlias, sameNumberElsewhere].join("\n"),
      );
      expect(rows.map((row) => row.status)).toEqual([
        "valid",
        "duplicate",
        "valid",
      ]);
      expect(normalizeSource(normalizeSource(hitomi)!)).toBe(
        normalizeSource(hitomi),
      );
    }
  });

  it("E-Hentai ZIP 配對依作品 gid/token，不依檔名或 query 順序", () => {
    // 歷史：2026-11-18 release 記錄官方 ZIP 作品配對與拒絕不同作品同名下載；
    // 7a0519d 引入 E-Hentai archive 身分核對。
    const random = seeded(0xe17a11);
    for (let n = 1; n <= 64; n++) {
      const gid = String(1 + (random() % 9_999_999));
      const otherGid = String(Number(gid) + 1);
      const token = `${(random() >>> 0).toString(16).padStart(8, "0")}${
        (random() >>> 0).toString(16).padStart(8, "0")
      }`.slice(0, 10);
      const otherToken = `${token.slice(0, 9)}${token.endsWith("0") ? "1" : "0"}`;
      const source = `https://e-hentai.org/g/${gid}/${token}/?page=${n}`;
      const official = ehentaiArchiveUrl(source)!;
      const permuted = `https://e-hentai.org/archiver.php?token=${token}&dltype=org&gid=${gid}`;
      const base = {
        url: permuted,
        filename: `same-name-${n}.zip`,
        mime: "application/zip",
      };

      expect(isEhentaiArchiveDownload(source, base)).toBe(true);
      expect(
        isEhentaiArchiveDownload(source, {
          ...base,
          url: `https://cdn.example.net/files/same-name-${n}.zip`,
          referrer: `${official}&dltype=org`,
        }),
      ).toBe(true);
      for (const wrongIdentity of [
        `https://e-hentai.org/archiver.php?gid=${otherGid}&token=${token}`,
        `https://e-hentai.org/archiver.php?gid=${gid}&token=${otherToken}`,
      ]) {
        expect(
          isEhentaiArchiveDownload(source, { ...base, url: wrongIdentity }),
        ).toBe(false);
      }
    }
  });

  it("圖庫 ZIP 檔名生成保有唯一、安全且 UTF-8 長度受限的 entry", () => {
    // 歷史：7a0519d 加入 Hitomi 原始檔名 ZIP；2026-11-23 release 驗證 ZIP64
    // 的逐檔內容與 CRC。此性質覆蓋不同 Unicode、碰撞與惡意路徑字元組合。
    const random = seeded(0x51a7e);
    const pool = [
      "page.jpg",
      "PAGE.png",
      "café.webp",
      "cafe\u0301.png",
      "../nested/secret?.jpg",
      "CON.txt",
      "...hidden.",
      "作品第１２頁.final.png",
      "a".repeat(235) + ".jpg",
      "a".repeat(235) + ".png",
      "\\root\\file|name.gif",
      "NUL.avif",
    ];
    const extensions = [".webp", ".jpg", ".PNG", ".exe", "invalid"];
    const encoder = new TextEncoder();

    for (let run = 0; run < 80; run++) {
      const count = 1 + (random() % 48);
      const names = Array.from(
        { length: count },
        () => pool[random() % pool.length],
      );
      const formats = names.map(() => extensions[random() % extensions.length]);
      const entries = galleryArchiveFilenames(names, formats);
      const keys = entries.map((name) => name.normalize("NFC").toLowerCase());

      expect(new Set(keys).size).toBe(entries.length);
      for (const name of entries) {
        expect(name).not.toMatch(/[<>:"/\\|?*\u0000-\u001f\u007f]/u);
        expect(name).not.toMatch(/[.\s]$/u);
        expect(encoder.encode(name).length).toBeLessThanOrEqual(240);
        expect(name).toMatch(/\.(?:webp|jpe?g|png|gif|avif)$/u);
        expect(name.split(".")[0]).not.toMatch(
          /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])$/iu,
        );
      }
    }
  });

  it("截斷長檔名後也不會形成 Windows 保留的裝置名稱", () => {
    const reserved = ["CON", "PRN", "COM1", "LPT¹", "NUL"];
    const extensions = [".webp", ".jpeg", ".png", ".avif"];
    for (const name of reserved) {
      for (const extension of extensions) {
        const input = `${name}${" ".repeat(245)}x.jpg`;
        const [entry] = galleryArchiveFilenames([input], [extension]);
        expect(entry).toBe(`_${name}${extension}`);
      }
    }
  });
});
