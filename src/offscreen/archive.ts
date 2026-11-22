import { BlobReader, ZipWriter } from "@zip.js/zip.js/lib/zip-core-native.js";
import {
  fetchGalleryMedia,
  fetchGalleryWebp,
  isSafeGalleryImageUrl,
  MAX_GALLERY_IMAGE_BYTES,
} from "../background/gallery-transport";
import { galleryArchiveFilenames } from "../shared/gallery-filenames";
import { isGalleryMediaUrl, type GallerySite } from "../shared/gallery-sources";

export const MAX_GALLERY_PAGES = 2_000;
export const MAX_GALLERY_ARCHIVE_BYTES = 8 * 1024 * 1024 * 1024;
const LEGACY_ZIP64_THRESHOLD_BYTES = 2 * 1024 * 1024 * 1024;
const ROOT = "queuecat-archives";
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{64}$/i;

export interface ArchiveStageInput {
  key: string;
  fingerprint: string;
  total: number;
  index: number;
  hash: string;
  url: string;
  site?: GallerySite;
}
export interface ArchivePackInput {
  key: string;
  fingerprint: string;
  total: number;
  hashes: string[];
  names: string[];
}
export interface ArchiveFileHandle {
  getFile(): Promise<File>;
  createWritable(): Promise<WritableStream<Uint8Array>>;
}
export interface ArchiveDirectoryHandle {
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<ArchiveDirectoryHandle>;
  getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<ArchiveFileHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
}
export type ArchiveStorage = {
  getDirectory(): Promise<ArchiveDirectoryHandle>;
};
type ReceiptEntry = {
  index: number;
  size: number;
  contentSHA: string;
  sourceHash: string;
  extension?: string;
};
type Receipt = {
  version: 1;
  fingerprint: string;
  total: number;
  entries: ReceiptEntry[];
  ready?: { size: number; hashes: string[]; names?: string[] };
};

function fail(code: string): never {
  throw new Error(code);
}
function isStorageFull(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const candidate = current as { name?: unknown; code?: unknown; cause?: unknown };
    if (
      candidate.name === "QuotaExceededError" ||
      candidate.name === "ENOSPC" ||
      candidate.code === "ENOSPC"
    )
      return true;
    current = candidate.cause;
  }
  return false;
}
function storageFailure(error: unknown): never {
  if (error instanceof Error && error.message.startsWith("gallery_archive_"))
    throw error;
  fail(isStorageFull(error) ? "gallery_archive_storage_full" : "gallery_archive_failed");
}
async function removeStalePart(dir: ArchiveDirectoryHandle): Promise<void> {
  try {
    await dir.removeEntry("gallery.zip.part");
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") return;
    storageFailure(error);
  }
}
async function imageExtension(
  blob: Blob,
  site: GallerySite,
): Promise<string | undefined> {
  const type = blob.type.split(";", 1)[0].trim().toLowerCase();
  const extensionByType: Record<string, string> = {
    "image/webp": ".webp",
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/gif": ".gif",
    "image/avif": ".avif",
  };
  const extension = extensionByType[type];
  if (!extension || (site === "hitomi" && extension !== ".webp"))
    return undefined;
  if (blob.size < 12) return undefined;
  const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const valid =
    extension === ".webp"
      ? bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
      : extension === ".jpg"
        ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
        : extension === ".png"
          ? bytes[0] === 0x89 &&
            bytes[1] === 0x50 &&
            bytes[2] === 0x4e &&
            bytes[3] === 0x47 &&
            bytes[4] === 0x0d &&
            bytes[5] === 0x0a &&
            bytes[6] === 0x1a &&
            bytes[7] === 0x0a
          : extension === ".gif"
            ? String.fromCharCode(...bytes.slice(0, 6)) === "GIF87a" ||
              String.fromCharCode(...bytes.slice(0, 6)) === "GIF89a"
            : String.fromCharCode(...bytes.slice(4, 8)) === "ftyp" &&
              ["avif", "avis"].includes(
                String.fromCharCode(...bytes.slice(8, 12)),
              );
  return valid ? extension : undefined;
}
function validateIdentity(
  key: string,
  fingerprint: string,
  total: number,
): void {
  if (
    !UUID.test(key) ||
    !HASH.test(fingerprint) ||
    !Number.isInteger(total) ||
    total < 1 ||
    total > MAX_GALLERY_PAGES
  )
    fail("gallery_archive_limit");
}
async function digest(blob: Blob): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(hash)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
async function loadReceipt(
  dir: ArchiveDirectoryHandle,
  fingerprint: string,
  total: number,
): Promise<Receipt> {
  try {
    const file = await (await dir.getFileHandle("receipt.json")).getFile();
    if (file.size === 0) return { version: 1, fingerprint, total, entries: [] };
    const receipt = JSON.parse(await file.text()) as Receipt;
    const stagedBytes = Array.isArray(receipt.entries)
      ? receipt.entries.reduce(
          (sum, entry) =>
            sum + (Number.isSafeInteger(entry?.size) ? entry.size : 0),
          0,
        )
      : 0;
    if (
      receipt.version !== 1 ||
      receipt.fingerprint !== fingerprint ||
      receipt.total !== total ||
      !Array.isArray(receipt.entries) ||
      receipt.entries.length > total ||
      receipt.entries.some(
        (entry, index) =>
          entry.index !== index ||
          !Number.isInteger(entry.size) ||
          entry.size < 1 ||
          entry.size > MAX_GALLERY_IMAGE_BYTES ||
          !HASH.test(entry.contentSHA) ||
          !HASH.test(entry.sourceHash) ||
          (entry.extension !== undefined &&
            !/^\.(?:webp|jpe?g|png|gif|avif)$/i.test(entry.extension)),
      )
    )
      fail("gallery_archive_receipt_mismatch");
    if (!Number.isSafeInteger(stagedBytes) || stagedBytes > MAX_GALLERY_ARCHIVE_BYTES)
      fail("gallery_archive_size_limit");
    if (receipt.ready !== undefined) {
      if (
        !receipt.ready ||
        !Number.isSafeInteger(receipt.ready.size) ||
        receipt.ready.size < 1 ||
        !Array.isArray(receipt.ready.hashes) ||
        receipt.ready.hashes.length !== total ||
        receipt.ready.hashes.some((hash) => !HASH.test(hash)) ||
        (receipt.ready.names !== undefined &&
          (!Array.isArray(receipt.ready.names) ||
            receipt.ready.names.length !== total ||
            receipt.ready.names.some((name) => typeof name !== "string")))
      )
        fail("gallery_archive_receipt_mismatch");
      if (receipt.ready.size > MAX_GALLERY_ARCHIVE_BYTES)
        fail("gallery_archive_size_limit");
    }
    return receipt;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("gallery_archive_"))
      throw error;
    if (error instanceof DOMException && error.name === "NotFoundError")
      return { version: 1, fingerprint, total, entries: [] };
    if (error instanceof DOMException || isStorageFull(error)) storageFailure(error);
    fail("gallery_archive_receipt_invalid");
  }
}
async function readVerifiedPage(
  dir: ArchiveDirectoryHandle,
  index: number,
  entry: ReceiptEntry,
): Promise<File> {
  try {
    const file = await (
      await dir.getFileHandle(`page-${index}${entry.extension || ".webp"}`)
    ).getFile();
    if (file.size !== entry.size || (await digest(file)) !== entry.contentSHA)
      fail("gallery_archive_receipt_mismatch");
    return file;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("gallery_archive_"))
      throw error;
    if ((error instanceof DOMException && error.name !== "NotFoundError") || isStorageFull(error))
      storageFailure(error);
    fail("gallery_archive_receipt_mismatch");
  }
}
async function writeBlob(file: ArchiveFileHandle, blob: Blob): Promise<void> {
  const writer = await file.createWritable();
  const stream = blob.stream().pipeTo(writer);
  await stream;
}
function sizeLimitedWritable(
  writable: WritableStream<Uint8Array>,
  maxBytes: number,
): {
  stream: WritableStream<Uint8Array>;
  abort(reason?: unknown): Promise<void>;
} {
  const writer = writable.getWriter();
  let bytes = 0;
  return {
    stream: new WritableStream<Uint8Array>({
      write(chunk) {
        const next = bytes + chunk.byteLength;
        if (!Number.isSafeInteger(next) || next > maxBytes)
          fail("gallery_archive_size_limit");
        bytes = next;
        return writer.write(chunk);
      },
      close() {
        return writer.close();
      },
      abort(reason) {
        return writer.abort(reason);
      },
    }),
    abort: (reason) => writer.abort(reason),
  };
}
async function persistReceipt(
  dir: ArchiveDirectoryHandle,
  receipt: Receipt,
): Promise<void> {
  try {
    const file = await dir.getFileHandle("receipt.json", { create: true });
    await writeBlob(
      file,
      new Blob([JSON.stringify(receipt)], { type: "application/json" }),
    );
  } catch (error) {
    storageFailure(error);
  }
}

export function createArchiveManager(
  storage: ArchiveStorage,
  fetcher: (url: string, site?: GallerySite) => Promise<Blob> = (url, site) =>
    site === undefined || site === "hitomi"
      ? fetchGalleryWebp(url)
      : fetchGalleryMedia(site, url),
) {
  const inFlight = new Map<string, Promise<unknown>>();
  const tails = new Map<string, Promise<void>>();
  const urls = new Map<string, string>();
  const active = new Set<string>();
  const root = async () =>
    (await storage.getDirectory()).getDirectoryHandle(ROOT, { create: true });
  const itemDir = async (key: string, create = true) =>
    (await root()).getDirectoryHandle(key, { create });
  const exclusive = <T>(
    key: string,
    dedupeKey: string,
    operation: () => Promise<T>,
  ): Promise<T> => {
    const prior = inFlight.get(dedupeKey);
    if (prior) return prior as Promise<T>;
    active.add(dedupeKey);
    const before = tails.get(key) ?? Promise.resolve();
    const result = before.then(operation).finally(() => {
      active.delete(dedupeKey);
      if (inFlight.get(dedupeKey) === result) inFlight.delete(dedupeKey);
    });
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    tails.set(key, tail);
    void tail.finally(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    inFlight.set(dedupeKey, result);
    return result;
  };
  return {
    get idle(): boolean {
      return active.size === 0 && urls.size === 0;
    },
    stagePage(
      input: ArchiveStageInput,
    ): Promise<{ staged: number; bytes: number }> {
      return exclusive(
        input.key,
        `${input.key}:stage:${JSON.stringify(input)}`,
        async () => {
          validateIdentity(input.key, input.fingerprint, input.total);
          const site = input.site ?? "hitomi";
          if (
            !Number.isInteger(input.index) ||
            input.index < 0 ||
            input.index >= input.total ||
            !HASH.test(input.hash) ||
            !(site === "hitomi"
              ? isSafeGalleryImageUrl(input.url) &&
                input.url.endsWith(`/${input.hash.toLowerCase()}.webp`)
              : isGalleryMediaUrl(site, input.url))
          )
            fail("gallery_archive_limit");
          let dir: ArchiveDirectoryHandle;
          try {
            dir = await itemDir(input.key);
          } catch (error) {
            storageFailure(error);
          }
          const receipt = await loadReceipt(
            dir!,
            input.fingerprint,
            input.total,
          );
          const sourceHash = input.hash.toLowerCase();
          if (input.index < receipt.entries.length) {
            const prior = receipt.entries[input.index];
            if (prior.sourceHash !== sourceHash)
              fail("gallery_archive_receipt_mismatch");
            await readVerifiedPage(dir, input.index, prior);
            return {
              staged: receipt.entries.length,
              bytes: receipt.entries.reduce((n, e) => n + e.size, 0),
            };
          }
          if (input.index !== receipt.entries.length)
            fail("gallery_archive_stage_missing");
          const blob = await fetcher(input.url, site);
          const extension = await imageExtension(blob, site);
          if (blob.size > MAX_GALLERY_IMAGE_BYTES || extension === undefined)
            fail("gallery_archive_failed");
          const stagedBytes = receipt.entries.reduce(
            (n, entry) => n + entry.size,
            0,
          );
          const nextBytes = stagedBytes + blob.size;
          if (
            !Number.isSafeInteger(nextBytes) ||
            nextBytes > MAX_GALLERY_ARCHIVE_BYTES
          )
            fail("gallery_archive_size_limit");
          const contentSHA = await digest(blob);
          try {
            await writeBlob(
              await dir!.getFileHandle(`page-${input.index}${extension}`, {
                create: true,
              }),
              blob,
            );
          } catch (error) {
            storageFailure(error);
          }
          receipt.entries.push({
            index: input.index,
            size: blob.size,
            contentSHA,
            sourceHash,
            extension,
          });
          await persistReceipt(dir!, receipt);
          return {
            staged: receipt.entries.length,
            bytes: receipt.entries.reduce((n, e) => n + e.size, 0),
          };
        },
      );
    },
    pack(input: ArchivePackInput): Promise<{ url: string; bytes: number }> {
      return exclusive(
        input.key,
        `${input.key}:pack:${JSON.stringify(input)}`,
        async () => {
          validateIdentity(input.key, input.fingerprint, input.total);
          if (
            !Array.isArray(input.hashes) ||
            input.hashes.length !== input.total ||
            input.hashes.some((hash) => !HASH.test(hash)) ||
            !Array.isArray(input.names) ||
            input.names.length !== input.total ||
            input.names.some(
              (name) =>
                typeof name !== "string" ||
                !name.trim() ||
                name.length > 512 ||
                /[\0\r\n]/.test(name),
            )
          )
            fail("gallery_archive_limit");
          let dir: ArchiveDirectoryHandle;
          try {
            dir = await itemDir(input.key, false);
          } catch (error) {
            if (error instanceof DOMException && error.name === "NotFoundError")
              fail("gallery_archive_stage_missing");
            storageFailure(error);
          }
          const receipt = await loadReceipt(
            dir,
            input.fingerprint,
            input.total,
          );
          if (receipt.entries.length !== input.total)
            fail("gallery_archive_stage_missing");
          const normalizedHashes = input.hashes.map((hash) =>
            hash.toLowerCase(),
          );
          const extensions = receipt.entries.map(
            (entry) => entry.extension || ".webp",
          );
          const names = galleryArchiveFilenames(input.names, extensions);
          let bytes = 0;
          for (let i = 0; i < input.total; i++) {
            const entry = receipt.entries[i];
            if (entry.sourceHash !== normalizedHashes[i])
              fail("gallery_archive_receipt_mismatch");
            bytes += entry.size;
            if (!Number.isSafeInteger(bytes) || bytes > MAX_GALLERY_ARCHIVE_BYTES)
              fail("gallery_archive_size_limit");
          }
          if (
            receipt.ready &&
            receipt.ready.hashes.join() === normalizedHashes.join() &&
            JSON.stringify(receipt.ready.names) === JSON.stringify(names)
          ) {
            const existingUrl = urls.get(input.key);
            if (existingUrl) {
              // Keep the existing in-memory URL reuse contract and revalidate
              // each staged page once before trusting that cached result.
              for (let i = 0; i < input.total; i++)
                await readVerifiedPage(dir, i, receipt.entries[i]);
              return { url: existingUrl, bytes: receipt.ready.size };
            }
          }
          // Remove only this item's obsolete pre-streaming temporary output.
          await removeStalePart(dir);
          let abortOutput: ((reason?: unknown) => Promise<void>) | undefined;
          try {
            const output = await dir.getFileHandle("gallery.zip", {
              create: true,
            });
            const limited = sizeLimitedWritable(
              await output.createWritable(),
              MAX_GALLERY_ARCHIVE_BYTES,
            );
            abortOutput = limited.abort;
            const writer = new ZipWriter(
              limited.stream,
              {
                level: 0,
                useWebWorkers: false,
                // Enable Zip64 above the former 2 GiB boundary so offsets and
                // the directory stay representable near and beyond 4 GiB.
                zip64: bytes > LEGACY_ZIP64_THRESHOLD_BYTES,
                bufferedWrite: false,
              },
            );
            for (let i = 0; i < input.total; i++) {
              // Verify the staged bytes and feed the same File to zip.js; do
              // not hash/read every page in a separate preflight pass.
              const page = await readVerifiedPage(dir, i, receipt.entries[i]);
              await writer.add(names[i], new BlobReader(page), {
                level: 0,
                useWebWorkers: false,
                compressionMethod: 0,
              });
            }
            // OPFS publishes the replacement file only when this close succeeds.
            await writer.close();
          } catch (error) {
            await abortOutput?.(error).catch(() => undefined);
            storageFailure(error);
          }
          let completed: File;
          try {
            completed = await (await dir.getFileHandle("gallery.zip")).getFile();
          } catch (error) {
            storageFailure(error);
          }
          if (
            !Number.isSafeInteger(completed.size) ||
            completed.size > MAX_GALLERY_ARCHIVE_BYTES
          )
            fail("gallery_archive_size_limit");
          receipt.ready = {
            size: completed.size,
            hashes: normalizedHashes,
            names,
          };
          await persistReceipt(dir, receipt);
          const zip = completed.type === "application/zip"
            ? completed
            : completed.slice(0, completed.size, "application/zip");
          const url = URL.createObjectURL(zip);
          const previousUrl = urls.get(input.key);
          if (previousUrl) URL.revokeObjectURL(previousUrl);
          urls.set(input.key, url);
          return { url, bytes: completed.size };
        },
      );
    },
    async cleanup(key: string): Promise<void> {
      if (!UUID.test(key)) return;
      const cleanupJob = `${key}:cleanup`;
      active.add(cleanupJob);
      const previous = tails.get(key) ?? Promise.resolve();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const cleanupTail = previous.then(() => gate);
      tails.set(key, cleanupTail);
      await previous;
      const url = urls.get(key);
      if (url) {
        URL.revokeObjectURL(url);
        urls.delete(key);
      }
      try {
        await (await root()).removeEntry(key, { recursive: true });
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "NotFoundError"))
          fail("gallery_archive_failed");
      } finally {
        release();
        if (tails.get(key) === cleanupTail) tails.delete(key);
        active.delete(cleanupJob);
      }
    },
  };
}

export function createOpfsArchiveStorage(): ArchiveStorage {
  return {
    getDirectory: () =>
      navigator.storage.getDirectory() as Promise<ArchiveDirectoryHandle>,
  };
}
