import type { AiAdvisorMediaAttachment, AiHighlightAnnotation } from './types';

export interface DealMediaCatalogEntry {
  mediaId: string;
  url: string;
  fileName: string;
  dateThai: string;
  author: string;
  caption: string;
  source: 'ACTIVITY' | 'LINE' | 'WHATSAPP';
}

export interface RawActivityForMedia {
  content: string;
  dateThai: string;
  author: string;
}

export interface RawAttachmentForMedia {
  cloudinaryUrl: string | null;
  fileName: string;
  fileType: string;
  dateThai: string;
  author: string;
}

export interface RawExternalImageForMedia {
  mediaUrl: string | null;
  platform: 'LINE' | 'WHATSAPP';
  dateThai: string;
  author: string;
  caption: string;
}

const IMAGE_EXT_RE = /\.(?:jpe?g|png|webp|gif|heic|heif|avif)(?:[?#].*)?$/i;
const ATTACHMENT_TAG_RE = /\[ATTACHMENT:([^|\]]+)(?:\|([^|\]]*))?(?:\|([^|\]]*))?\]/g;
const VISUAL_INTENT_RE =
  /(?:ภาพ|รูป|ถ่าย|ขอดู|ดูหน่อย|กระปุก|ขวด|หลอด|ฝา|กล่อง|ฉลาก|สติ๊กเกอร์|สติกเกอร์|สีส้ม|สีฝา|แถบสี|แพ็กเกจ|บรรจุภัณฑ์|ตัวอย่าง|สลิป|ใบโอน|อาร์ตเวิร์ค|artwork|photo|image|picture|pic\b|jar\b|bottle|packaging|label|swatch|slip|receipt|show me|visual)/i;
const IMAGE_FILENAME_IN_TEXT_RE =
  /[A-Za-z0-9_.-]+\.(?:jpe?g|png|webp|gif|heic|heif|avif)\b/gi;

function isValidHttpUrl(url: string): boolean {
  return /^https?:\/\/\S+$/i.test(url.trim());
}

function isImageAttachment(url: string, fileName: string, fileType: string): boolean {
  if ((fileType || '').toLowerCase().startsWith('image/')) return true;
  if (IMAGE_EXT_RE.test(fileName || '')) return true;
  if (IMAGE_EXT_RE.test(url || '')) return true;
  return false;
}

function normalizeUrlKey(url: string): string {
  return url.trim().replace(/^http:\/\//i, 'https://');
}

function inferFileNameFromUrl(url: string, fallback: string): string {
  try {
    const pathname = new URL(url).pathname;
    const base = pathname.split('/').filter(Boolean).pop();
    if (base) return decodeURIComponent(base).slice(0, 120);
  } catch {
    // ignore URL parse error
  }
  return fallback;
}

function stripAttachmentTagsForCaption(raw: string): string {
  return (raw || '')
    .replace(/\[TIER:[^\]]+\]\s*/gi, '')
    .replace(/^\[AI(?::[^\]]+)?\]\s*/i, '')
    .replace(/\[ATTACHMENT:[^\]]+\]/g, '')
    .replace(/@\[([^\]]+)\]\([^)]+\)/g, '@$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

/**
 * Extracts verified HTTP image attachments embedded inside an ActivityLog content string.
 */
export function extractImageAttachmentsFromActivityContent(
  content: string
): Array<{ url: string; fileName: string }> {
  if (!content || !content.includes('[ATTACHMENT:')) return [];
  const results: Array<{ url: string; fileName: string }> = [];
  const re = new RegExp(ATTACHMENT_TAG_RE.source, 'g');
  let match: RegExpExecArray | null;

  while ((match = re.exec(content)) !== null) {
    const rawUrl = (match[1] || '').trim();
    const rawName = (match[2] || '').trim();
    const rawType = (match[3] || '').trim();
    if (!isValidHttpUrl(rawUrl)) continue;
    if (!isImageAttachment(rawUrl, rawName, rawType)) continue;
    results.push({
      url: rawUrl,
      fileName: rawName || inferFileNameFromUrl(rawUrl, 'image.jpg'),
    });
  }
  return results;
}

/**
 * Determines whether the user's question or highlight annotations ask for photos/visual assets.
 */
export function shouldExposeMediaIndexForQuestion(
  question: string,
  annotations?: AiHighlightAnnotation[]
): boolean {
  const combined = [
    question || '',
    ...(annotations ?? []).map((a) => `${a.exact} ${a.comment} ${a.surroundingText}`),
  ].join(' ');
  return VISUAL_INTENT_RE.test(combined);
}

/**
 * Returns true if the assistant's reply text explicitly mentions one or more image filenames.
 */
export function replyTextMentionsImageFilename(replyText: string): boolean {
  if (!replyText) return false;
  return new RegExp(IMAGE_FILENAME_IN_TEXT_RE.source, 'i').test(replyText);
}

/**
 * Builds a deduplicated, verified deal media catalog with deterministic IDs (`IMG-1`, `IMG-2`...).
 */
export function buildDealMediaCatalog(params: {
  activities: RawActivityForMedia[];
  attachments: RawAttachmentForMedia[];
  externalImages: RawExternalImageForMedia[];
}): DealMediaCatalogEntry[] {
  const seenUrls = new Set<string>();
  const entries: DealMediaCatalogEntry[] = [];

  const pushEntry = (item: Omit<DealMediaCatalogEntry, 'mediaId'>) => {
    if (!isValidHttpUrl(item.url)) return;
    const key = normalizeUrlKey(item.url);
    if (seenUrls.has(key)) return;
    seenUrls.add(key);
    entries.push({
      mediaId: `IMG-${entries.length + 1}`,
      ...item,
    });
  };

  for (const act of params.activities) {
    const extracted = extractImageAttachmentsFromActivityContent(act.content);
    if (extracted.length === 0) continue;
    const caption = stripAttachmentTagsForCaption(act.content);
    for (const img of extracted) {
      pushEntry({
        url: img.url,
        fileName: img.fileName,
        dateThai: act.dateThai,
        author: act.author,
        caption,
        source: 'ACTIVITY',
      });
    }
  }

  for (const ext of params.externalImages) {
    if (!ext.mediaUrl || !isValidHttpUrl(ext.mediaUrl)) continue;
    pushEntry({
      url: ext.mediaUrl,
      fileName: inferFileNameFromUrl(ext.mediaUrl, `${ext.platform.toLowerCase()}-image.jpg`),
      dateThai: ext.dateThai,
      author: ext.author,
      caption: (ext.caption || '').replace(/\s+/g, ' ').trim().slice(0, 140),
      source: ext.platform,
    });
  }

  for (const att of params.attachments) {
    if (!att.cloudinaryUrl || !isValidHttpUrl(att.cloudinaryUrl)) continue;
    if (!isImageAttachment(att.cloudinaryUrl, att.fileName, att.fileType)) continue;
    pushEntry({
      url: att.cloudinaryUrl,
      fileName: att.fileName || inferFileNameFromUrl(att.cloudinaryUrl, 'image.jpg'),
      dateThai: att.dateThai,
      author: att.author,
      caption: '',
      source: 'ACTIVITY',
    });
  }

  return entries;
}

/**
 * Compact token-efficient index for Gemini prompts (no raw URLs exposed to the LLM).
 */
export function formatDealMediaIndexForPrompt(
  catalog: DealMediaCatalogEntry[],
  maxItems = 30
): string {
  if (catalog.length === 0) return '';
  const sliced = catalog.slice(0, maxItems);
  const lines = [
    `=== รูปภาพจริงที่แนบในการ์ดนี้ (Verified Deal Images: ${catalog.length} รูป) ===`,
    'หากผู้ใช้ขอดูภาพ/รูปตัวอย่าง/กระปุก/สลิป/บรรจุภัณฑ์ ให้ระบุ mediaId ที่เกี่ยวข้อง (เช่น ["IMG-1", "IMG-4"]) ลงในฟิลด์ `attachedMediaIds` ของ `submit_advisor_response` เพื่อให้ระบบแสดงรูปภาพจริงจากฐานข้อมูลให้ผู้ใช้ดูทันที (ห้ามพิมพ์ URL เอง)',
  ];
  for (const item of sliced) {
    const cap = item.caption ? ` | บริบท: ${item.caption}` : '';
    lines.push(
      `- ${item.mediaId} | ${item.dateThai} (${item.author}, ${item.source}) | ${item.fileName}${cap}`
    );
  }
  return lines.join('\n');
}

/**
 * Resolves verified deal images strictly against the deal's own server-built catalog.
 * Matches both explicit `attachedMediaIds` from Gemini AND exact filenames mentioned in `replyText`
 * when the user asked for images (zero-hallucination safety net).
 */
export function resolveVerifiedResponseMedia(params: {
  catalog: DealMediaCatalogEntry[];
  requestedIdsOrNames?: string[];
  replyText: string;
  userAskedForImages: boolean;
  maxReturn?: number;
}): AiAdvisorMediaAttachment[] {
  const { catalog, requestedIdsOrNames, replyText, userAskedForImages, maxReturn = 12 } = params;
  if (catalog.length === 0) return [];

  const byId = new Map<string, DealMediaCatalogEntry>();
  const byFileName = new Map<string, DealMediaCatalogEntry[]>();

  for (const entry of catalog) {
    byId.set(entry.mediaId.toUpperCase(), entry);
    const fnKey = entry.fileName.trim().toLowerCase();
    const list = byFileName.get(fnKey) ?? [];
    list.push(entry);
    byFileName.set(fnKey, list);
  }

  const resolved: AiAdvisorMediaAttachment[] = [];
  const addedUrls = new Set<string>();

  const pushMatch = (entry: DealMediaCatalogEntry) => {
    const urlKey = normalizeUrlKey(entry.url);
    if (addedUrls.has(urlKey) || resolved.length >= maxReturn) return;
    addedUrls.add(urlKey);
    resolved.push({
      id: entry.mediaId,
      url: entry.url,
      fileName: entry.fileName,
      dateThai: entry.dateThai,
      author: entry.author,
      caption: entry.caption || null,
      source: entry.source,
    });
  };

  if (Array.isArray(requestedIdsOrNames)) {
    for (const token of requestedIdsOrNames) {
      if (typeof token !== 'string') continue;
      const trimmed = token.trim();
      if (!trimmed) continue;
      const byIdHit = byId.get(trimmed.toUpperCase());
      if (byIdHit) {
        pushMatch(byIdHit);
        continue;
      }
      const byNameHits = byFileName.get(trimmed.toLowerCase());
      if (byNameHits) {
        for (const hit of byNameHits) pushMatch(hit);
      }
    }
  }

  // Safety net: if Gemini cited exact verified filenames in replyText (e.g. "697005_0_0.jpg", "S__13074441.webp")
  // and the user asked for images (or Gemini referenced them), attach those real thumbnails automatically!
  if (replyText && (userAskedForImages || resolved.length > 0)) {
    const matches = replyText.match(new RegExp(IMAGE_FILENAME_IN_TEXT_RE.source, 'gi')) ?? [];
    for (const rawName of matches) {
      const hits = byFileName.get(rawName.trim().toLowerCase());
      if (!hits) continue;
      for (const hit of hits) pushMatch(hit);
    }
  }

  return resolved;
}
