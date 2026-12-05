import { parseGallerySource } from "./gallery-sources";

export interface EhentaiArchiveRecord {
  url: string;
  finalUrl?: string;
  referrer?: string;
  filename?: string;
  mime?: string;
}

interface ArchiveIdentity {
  gid: string;
  token: string;
}

const EHENTAI_ORIGIN = "https://e-hentai.org";
const ZIP_MIME_TYPES = new Set([
  "application/zip",
  "application/x-zip-compressed",
  "application/x-zip",
]);

function parseHttpsUrl(raw: string | undefined): URL | undefined {
  if (typeof raw !== "string" || raw.length > 4096) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.port) {
      return undefined;
    }
    return url;
  } catch {
    return undefined;
  }
}

function isEhentaiHost(url: URL | undefined): boolean {
  return url?.origin === EHENTAI_ORIGIN;
}

function isEhentaiImpersonation(url: URL | undefined): boolean {
  if (!url || isEhentaiHost(url)) return false;
  const host = url.hostname;
  return host.startsWith("e-hentai.org.") || host.endsWith(".e-hentai.org");
}

function isSafeHttpsDestination(url: URL | undefined): url is URL {
  if (!url || url.hostname.includes(":") || !url.hostname.includes(".")) return false;
  if (
    /^(?:\d{1,3}\.){3}\d{1,3}$/.test(url.hostname) ||
    /(?:^|\.)(?:localhost|local|localdomain)$/.test(url.hostname)
  ) {
    return false;
  }
  return true;
}

function archiveIdentity(raw: string | undefined): ArchiveIdentity | undefined {
  const url = parseHttpsUrl(raw);
  if (!url || !isEhentaiHost(url) || url.pathname !== "/archiver.php") return undefined;

  const gids = url.searchParams.getAll("gid");
  const tokens = url.searchParams.getAll("token");
  if (
    gids.length !== 1 ||
    tokens.length !== 1 ||
    !/^[1-9]\d{0,9}$/.test(gids[0]) ||
    !/^[a-f0-9]{10}$/.test(tokens[0])
  ) return undefined;

  return { gid: gids[0], token: tokens[0] };
}

function isOfficialArchiverEndpoint(raw: string | undefined): boolean {
  const url = parseHttpsUrl(raw);
  return !!url && isEhentaiHost(url) && url.pathname === "/archiver.php";
}

function readArchiveEvidence(record: EhentaiArchiveRecord) {
  const url = parseHttpsUrl(record.url);
  const finalUrl = parseHttpsUrl(record.finalUrl);
  if (!isSafeHttpsDestination(url) || (record.finalUrl && !isSafeHttpsDestination(finalUrl)) ||
      isEhentaiImpersonation(url) || isEhentaiImpersonation(finalUrl)) return undefined;

  const filename = record.filename?.trim();
  const zipName = /\.zip$/i.test(filename || "") ||
    [url.pathname, finalUrl?.pathname].some((path) => !!path && /\.zip$/i.test(path));
  const mime = record.mime?.split(";", 1)[0].trim().toLowerCase();
  if (!(mime && ZIP_MIME_TYPES.has(mime)) &&
      (!zipName || (mime && mime !== "application/octet-stream"))) return undefined;

  const candidates = [record.url, record.finalUrl, record.referrer];
  const identities = candidates.map(archiveIdentity);
  if (candidates.some((candidate, i) => !identities[i] && isOfficialArchiverEndpoint(candidate)))
    return undefined;
  return {
    identities: identities.filter((identity): identity is ArchiveIdentity => identity !== undefined),
    archiveReferrer: identities[2] !== undefined,
    officialDestination: isEhentaiHost(url) || isEhentaiHost(finalUrl),
  };
}

function isOriginOnlyEhentaiReferrer(raw: string | undefined): boolean {
  const url = parseHttpsUrl(raw);
  return !!url && isEhentaiHost(url) && url.pathname === "/" && !url.search && !url.hash;
}

/** Convert a supported E-Hentai single-gallery URL to its archive page URL. */
export function ehentaiArchiveUrl(sourceUrl: string): string | undefined {
  const source = parseGallerySource(sourceUrl);
  if (source?.site !== "ehentai") return undefined;
  const token = new URL(source.url).pathname.split("/")[3];
  return `${EHENTAI_ORIGIN}/archiver.php?gid=${encodeURIComponent(source.id)}&token=${encodeURIComponent(token)}`;
}

/** Check that a tab is the exact official archive page for a gallery. */
export function isEhentaiArchivePage(sourceUrl: string, raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  const expectedUrl = ehentaiArchiveUrl(sourceUrl);
  if (!expectedUrl) return false;
  const expected = archiveIdentity(expectedUrl)!;
  const actual = archiveIdentity(raw);
  return actual?.gid === expected.gid && actual.token === expected.token;
}

/** Match a ZIP download to the exact official E-Hentai gallery archive identity. */
export function isEhentaiArchiveDownload(
  sourceUrl: string,
  record: EhentaiArchiveRecord,
): boolean {
  const expectedUrl = ehentaiArchiveUrl(sourceUrl);
  if (!expectedUrl) return false;
  const evidence = readArchiveEvidence(record);
  if (!evidence?.identities.length) return false;
  const expected = archiveIdentity(expectedUrl)!;
  // A full exact archiver referrer is evidence of a browser-started official download,
  // including when E-Hentai redirects it to an HTTPS CDN.
  return (evidence.archiveReferrer || evidence.officialDestination) &&
    evidence.identities.every(({ gid, token }) => gid === expected.gid && token === expected.token);
}

/** Identify a user-selected ZIP with a direct, origin-only E-Hentai referrer. */
export function isEhentaiArchiveCandidate(
  record: EhentaiArchiveRecord,
  sourceUrl?: string,
): boolean {
  const evidence = readArchiveEvidence(record);
  if (!evidence) return false;
  if (sourceUrl) {
    const expectedUrl = ehentaiArchiveUrl(sourceUrl);
    if (!expectedUrl) return false;
    const expected = archiveIdentity(expectedUrl)!;
    if (evidence.identities.some(({ gid, token }) => gid !== expected.gid || token !== expected.token)) {
      return false;
    }
  }
  return evidence.identities.length > 0 ||
    (record.referrer === undefined && evidence.officialDestination) ||
    isOriginOnlyEhentaiReferrer(record.referrer);
}
