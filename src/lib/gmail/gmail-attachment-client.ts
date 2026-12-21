"use client";

import {
  MAX_GMAIL_ATTACHMENTS,
  MAX_GMAIL_TOTAL_ATTACHMENT_BYTES,
  type GmailOutgoingAttachment,
} from "./gmail-mime-core";

const AUTO_COMPRESS_IMAGE_THRESHOLD_BYTES = 450_000;
const COMPRESSIBLE_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

function readFileAsBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = raw.indexOf(",");
      resolve(commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw);
    };
    reader.onerror = () => reject(new Error("Could not read attached file"));
    reader.readAsDataURL(file);
  });
}

function buildReadableFileName(file: File, fromClipboard: boolean): string {
  const rawName = (file.name || "").trim();
  if (rawName && !(fromClipboard && /^image\.(png|jpe?g|webp)$/i.test(rawName))) {
    return rawName;
  }
  const now = new Date();
  const stamp = `${String(now.getHours()).padStart(2, "0")}${String(
    now.getMinutes()
  ).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;
  const ext = file.type.includes("jpeg")
    ? "jpg"
    : file.type.includes("webp")
      ? "webp"
      : file.type.includes("pdf")
        ? "pdf"
        : "png";
  return `pasted-${file.type.startsWith("image/") ? "image" : "file"}-${stamp}.${ext}`;
}

/**
 * Extracts files that should be attached from a clipboard paste event.
 * Smartly avoids hijacking plain-text pastes from spreadsheets (Excel/Sheets/Numbers),
 * which place both `text/plain` cell text AND an auto-rendered `image/png` onto the clipboard.
 */
export function extractClipboardAttachableFiles(
  clipboardData: DataTransfer | null
): File[] {
  if (!clipboardData) return [];
  const items = Array.from(clipboardData.items ?? []);
  const files: File[] = [];
  for (const item of items) {
    if (item.kind === "file") {
      const f = item.getAsFile();
      if (f) files.push(f);
    }
  }
  if (files.length === 0) return [];

  const hasNonImageFile = files.some((f) => !f.type.toLowerCase().startsWith("image/"));
  if (hasNonImageFile) return files;

  const plainText = (clipboardData.getData("text/plain") || "").trim();
  if (!plainText) return files;

  // Finder image copy puts the file's own name (or path) in text/plain — attach those!
  const isJustFileName = files.some(
    (f) => f.name && plainText.toLowerCase() === f.name.trim().toLowerCase()
  );
  if (isJustFileName) return files;

  // Real text + synthetic image (e.g. Excel/Sheets/Docs copy) -> let browser paste text normally
  return [];
}

async function maybeCompressImageFile(file: File): Promise<{
  blob: Blob;
  mimeType: string;
  compressed: boolean;
}> {
  const mime = (file.type || "application/octet-stream").toLowerCase();
  if (
    !COMPRESSIBLE_IMAGE_MIMES.has(mime) ||
    file.size <= AUTO_COMPRESS_IMAGE_THRESHOLD_BYTES
  ) {
    return { blob: file, mimeType: mime, compressed: false };
  }

  try {
    const imageCompression = (await import("browser-image-compression")).default;
    const compressedBlob = await imageCompression(file, {
      maxSizeMB: 0.45,
      maxWidthOrHeight: 1920,
      useWebWorker: true,
      initialQuality: 0.82,
    });
    if (compressedBlob.size < file.size) {
      return {
        blob: compressedBlob,
        mimeType: compressedBlob.type || mime,
        compressed: true,
      };
    }
  } catch {
    // Fallback cleanly to original file if browser worker/canvas compression fails
  }
  return { blob: file, mimeType: mime, compressed: false };
}

/**
 * Prepares local, Drag & Drop, or Clipboard-pasted files for UnifiedGmailComposer:
 * - Auto-compresses large photos (>450 KB) via `browser-image-compression`
 * - Enforces attachment count (max 8) and total payload budget (3 MB)
 */
export async function prepareOutgoingGmailFiles(
  incomingFiles: File[],
  existingAttachments: GmailOutgoingAttachment[],
  options?: { fromClipboard?: boolean }
): Promise<{
  added: GmailOutgoingAttachment[];
  error: string | null;
  compressedCount: number;
}> {
  if (incomingFiles.length === 0) {
    return { added: [], error: null, compressedCount: 0 };
  }

  let runningBytes = existingAttachments.reduce((sum, a) => sum + a.sizeBytes, 0);
  const added: GmailOutgoingAttachment[] = [];
  let error: string | null = null;
  let compressedCount = 0;

  for (const file of incomingFiles) {
    if (existingAttachments.length + added.length >= MAX_GMAIL_ATTACHMENTS) {
      error = `Up to ${MAX_GMAIL_ATTACHMENTS} attachments allowed per email.`;
      break;
    }

    const { blob, mimeType, compressed } = await maybeCompressImageFile(file);
    if (compressed) compressedCount += 1;

    if (runningBytes + blob.size > MAX_GMAIL_TOTAL_ATTACHMENT_BYTES) {
      error = `Attachments must total under ${(
        MAX_GMAIL_TOTAL_ATTACHMENT_BYTES / 1_000_000
      ).toFixed(0)} MB. Share larger files via Google Drive link.`;
      break;
    }

    try {
      const base64Data = await readFileAsBase64(blob);
      const fileName = buildReadableFileName(file, Boolean(options?.fromClipboard));
      runningBytes += blob.size;
      added.push({
        id: `${fileName}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        fileName,
        mimeType,
        base64Data,
        sizeBytes: blob.size,
      });
    } catch (err) {
      error = err instanceof Error ? err.message : "Could not attach file";
    }
  }

  return { added, error, compressedCount };
}
