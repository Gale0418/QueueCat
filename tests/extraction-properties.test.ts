import { expect, it } from "vitest";
import { latestExtractions, planExtractions } from "../src/shared/extraction";
import type { ExtractionGroup, QueueItem } from "../src/shared/types";

const item = (title: string, id: number): QueueItem => ({
  id: String(id),
  title,
  sourceUrl: "https://example.invalid/" + encodeURIComponent(title),
  status: "queued",
  createdAt: 0,
  updatedAt: 0,
  events: [],
});

it("distinguishes a standalone .part.rar from a numbered set with the same stem", () => {
  for (let count = 1; count <= 18; count++) {
    const singles = [
      item("月.part.rar", 0),
      item("月.rar", 100),
      item("月.r00", 101),
    ];
    const parts = Array.from({ length: count }, (_, i) =>
      item("月.PART" + String(i + 1).padStart(3, "0") + ".RAR", i + 1),
    );
    for (const files of [
      [...singles, ...parts],
      [...parts, ...singles].reverse(),
      [...parts, ...singles],
    ]) {
      const groups = planExtractions(files);
      const membership = groups
        .map((g) => g.itemIds)
        .sort((a, b) => Number(a[0]) - Number(b[0]));
      expect(membership).toEqual([
        ["0"],
        files
          .filter((f) => Number(f.id) > 0 && Number(f.id) < 100)
          .map((f) => f.id),
        files.filter((f) => Number(f.id) >= 100).map((f) => f.id),
      ]);
    }
  }
});

it("an unrelated standalone archive never fills a gap or a duplicate numbered part", () => {
  for (let size = 2; size <= 18; size++) {
    const parts = Array.from({ length: size }, (_, i) =>
      item("a.part" + (i + 1) + ".rar", i + 1),
    );
    for (let index = 0; index < size - 1; index++) {
      const single = item("a.part.rar", 0);
      expect(() =>
        planExtractions([single, ...parts.filter((_, i) => i !== index)]),
      ).toThrow("missing_volumes");
      expect(() => planExtractions([single, ...parts, parts[index]])).toThrow(
        "missing_volumes",
      );
    }
  }
});

it("a fresh index matches latest-first lookup even for overlapping and removed groups", () => {
  let seed = 20261227;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  const groups: ExtractionGroup[] = [];
  for (let i = 0; i < 160; i++) {
    if (i % 5 === 0) groups.splice(next() % (groups.length + 1), 3);
    else
      groups.push({
        id: "job" + i,
        status: i % 2 ? "failed" : "complete",
        itemIds: Array.from({ length: 1 + (next() % 8) }, () =>
          String(next() % 31),
        ),
      });
    const index = latestExtractions(groups);
    for (let id = 0; id <= 31; id++) {
      expect(index.get(String(id))).toBe(
        [...groups].reverse().find((g) => g.itemIds.includes(String(id))),
      );
    }
  }
  expect(latestExtractions().size).toBe(0);
  expect(latestExtractions(null).size).toBe(0);
});
