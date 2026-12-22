export interface GmailDriveFileLink {
  id: string;
  url: string;
  fileName: string;
  fileTypeLabel: string | null;
}

/**
 * RFC 5987 / RFC 6266 compliant Content-Disposition header.
 * Guarantees strictly ASCII-safe bytes (<= 0x7E) so Node/Undici Headers NEVER throws
 * `TypeError: Cannot convert argument to a ByteString` on Arabic, Thai, or Chinese filenames,
 * while modern browsers preserve the exact Unicode filename via `filename*=UTF-8''...`.
 */
export function buildSafeContentDisposition(
  type: "inline" | "attachment",
  rawFileName: string
): string {
  const clean =
    (rawFileName || "attachment")
      .replace(/[\r\n"\\/]+/g, "_")
      .trim()
      .slice(0, 140) || "attachment";

  const extMatch = clean.match(/(\.[A-Za-z0-9]{1,8})$/);
  const ext = extMatch ? extMatch[1] : "";
  const asciiBase = clean
    .slice(0, ext ? clean.length - ext.length : clean.length)
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  const asciiFallback = `${asciiBase || "attachment"}${ext}`;
  const encodedUtf8 = encodeURIComponent(clean).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );

  return `${type}; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`;
}

function extractDriveFileId(url: string): string {
  const fileMatch = url.match(/\/(?:file|document|spreadsheets|presentation)\/d\/([A-Za-z0-9_-]+)/i);
  if (fileMatch) return fileMatch[1];
  const openMatch = url.match(/[?&]id=([A-Za-z0-9_-]+)/i);
  if (openMatch) return openMatch[1];
  return url.toLowerCase();
}

function defaultDriveFileLabel(url: string): string {
  if (/docs\.google\.com\/spreadsheets/i.test(url)) return "Google Sheet";
  if (/docs\.google\.com\/document/i.test(url)) return "Google Doc";
  if (/docs\.google\.com\/presentation/i.test(url)) return "Google Slides";
  return "Google Drive File";
}

function cleanDriveUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/[)>.,;]+$/, "");
}

/**
 * Parses Gmail's plain-text Google Drive file attachment blocks, e.g.:
 *   [image: ملف PostScript]
 *   <https://drive.google.com/file/d/1OBzt...>
 *   العلبة الداخلي 125 جرام copy.ps
 *   <https://drive.google.com/file/d/1OBzt...>
 * as well as standalone Drive/Docs links, turning them into structured Drive file cards
 * while stripping raw duplicated `<https://drive.google.com/...>` noise from the body.
 */
export function extractGoogleDriveLinksFromEmailBody(rawText: string): {
  cleanedText: string;
  driveFiles: GmailDriveFileLink[];
} {
  if (!rawText || !/(?:drive|docs)\.google\.com/i.test(rawText)) {
    return { cleanedText: rawText, driveFiles: [] };
  }

  const normalized = rawText.replace(/\r\n/g, "\n");
  const driveFiles: GmailDriveFileLink[] = [];
  const seenIds = new Set<string>();

  const pushDriveFile = (urlRaw: string, nameCandidate?: string | null, typeLabel?: string | null) => {
    const url = cleanDriveUrl(urlRaw);
    if (!/^https:\/\/(?:drive|docs)\.google\.com\//i.test(url)) return;
    const id = extractDriveFileId(url);
    if (seenIds.has(id)) return;
    seenIds.add(id);
    const cleanName = (nameCandidate || "").replace(/^<|>$/g, "").trim();
    driveFiles.push({
      id,
      url,
      fileName: cleanName || defaultDriveFileLabel(url),
      fileTypeLabel: typeLabel?.trim() || null,
    });
  };

  // Pass 1: Gmail plain-text Drive chip blocks (with optional `[image: ...]` prefix & duplicated URL)
  let work = normalized.replace(
    /(?:^|\n)[ \t]*(?:\[image:\s*([^\]]+)\][ \t]*\n)?[ \t]*<(https:\/\/(?:drive|docs)\.google\.com\/[^\s>]+)>[ \t]*\n[ \t]*([^\n<>]{1,200})[ \t]*\n[ \t]*<(https:\/\/(?:drive|docs)\.google\.com\/[^\s>]+)>[ \t]*(?=\n|$)/gi,
    (full, imgLabel: string | undefined, url1: string, nameLine: string, url2: string) => {
      if (extractDriveFileId(url1) !== extractDriveFileId(url2)) {
        return full;
      }
      pushDriveFile(url1, nameLine, imgLabel || null);
      return "\n";
    }
  );

  // Pass 2: Two-line Drive block: `[image: ...]` or filename line followed by `<https://drive.google.com/...>`
  work = work.replace(
    /(?:^|\n)[ \t]*(?:\[image:\s*([^\]]+)\][ \t]*\n)?[ \t]*<(https:\/\/(?:drive|docs)\.google\.com\/[^\s>]+)>[ \t]*(?=\n|$)/gi,
    (_full, imgLabel: string | undefined, url: string) => {
      pushDriveFile(url, imgLabel || null, imgLabel || null);
      return "\n";
    }
  );

  // Pass 3: Bare standalone Drive/Docs URL on its own line
  work = work.replace(
    /(?:^|\n)[ \t]*(https:\/\/(?:drive|docs)\.google\.com\/(?:file|document|spreadsheets|presentation|open)[^\s<>]+)[ \t]*(?=\n|$)/gi,
    (_full, url: string) => {
      pushDriveFile(url, null, null);
      return "\n";
    }
  );

  const cleanedText = work
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { cleanedText, driveFiles };
}
