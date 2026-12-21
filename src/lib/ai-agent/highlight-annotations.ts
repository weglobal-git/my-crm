import type { AiHighlightAnnotation } from './types';

export const HIGHLIGHT_MIN_CHARS = 3;
export const HIGHLIGHT_MAX_QUOTE_CHARS = 400;
export const HIGHLIGHT_MAX_CONTEXT_CHARS = 600;
export const HIGHLIGHT_MAX_COMMENT_CHARS = 400;
export const HIGHLIGHT_SELECTOR_AFFIX_CHARS = 40;
export const HIGHLIGHT_MAX_BATCH_COUNT = 8;

/**
 * Collapses repeated spaces/tabs while preserving meaningful Thai/English text.
 */
export function normalizeHighlightText(raw: string, maxLen: number): string {
  return (raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Extracts a W3C Web Annotation Data Model `TextQuoteSelector` (`exact`, `prefix`, `suffix`)
 * from a container's flattened text and character offsets.
 */
export function extractW3cTextQuoteSelector(
  containerText: string,
  startOffset: number,
  endOffset: number,
  affixChars = HIGHLIGHT_SELECTOR_AFFIX_CHARS
): { exact: string; prefix: string; suffix: string } | null {
  if (!containerText) return null;
  const safeStart = Math.max(0, Math.min(startOffset, containerText.length));
  const safeEnd = Math.max(safeStart, Math.min(endOffset, containerText.length));
  const rawExact = containerText.slice(safeStart, safeEnd);
  if (rawExact.trim().length < HIGHLIGHT_MIN_CHARS) return null;

  const prefixStart = Math.max(0, safeStart - affixChars);
  const suffixEnd = Math.min(containerText.length, safeEnd + affixChars);

  return {
    exact: rawExact.slice(0, HIGHLIGHT_MAX_QUOTE_CHARS),
    prefix: containerText.slice(prefixStart, safeStart),
    suffix: containerText.slice(safeEnd, suffixEnd),
  };
}

function commonSuffixLength(a: string, b: string): number {
  let matched = 0;
  let ia = a.length - 1;
  let ib = b.length - 1;
  while (ia >= 0 && ib >= 0 && a[ia] === b[ib]) {
    matched += 1;
    ia -= 1;
    ib -= 1;
  }
  return matched;
}

function commonPrefixLength(a: string, b: string): number {
  let matched = 0;
  const len = Math.min(a.length, b.length);
  while (matched < len && a[matched] === b[matched]) {
    matched += 1;
  }
  return matched;
}

/**
 * Anchors a W3C `TextQuoteSelector` (`exact`, `prefix`, `suffix`) back to exact
 * `[start, end]` character offsets in `containerText`, disambiguating duplicate occurrences
 * by maximizing prefix + suffix match scores (Hypothesis-style anchoring).
 */
export function locateTextQuoteOffset(
  containerText: string,
  selector: { exact: string; prefix?: string; suffix?: string }
): { start: number; end: number } | null {
  const exact = selector.exact;
  if (!containerText || !exact) return null;

  const candidates: number[] = [];
  let cursor = 0;
  while (cursor <= containerText.length - exact.length) {
    const idx = containerText.indexOf(exact, cursor);
    if (idx === -1) break;
    candidates.push(idx);
    cursor = idx + 1;
  }

  if (candidates.length === 0) return null;
  if (candidates.length === 1) {
    return { start: candidates[0], end: candidates[0] + exact.length };
  }

  const targetPrefix = selector.prefix ?? '';
  const targetSuffix = selector.suffix ?? '';
  let bestStart = candidates[0];
  let bestScore = -1;

  for (const start of candidates) {
    const actualPrefix = containerText.slice(
      Math.max(0, start - Math.max(targetPrefix.length, HIGHLIGHT_SELECTOR_AFFIX_CHARS)),
      start
    );
    const actualSuffix = containerText.slice(
      start + exact.length,
      Math.min(
        containerText.length,
        start + exact.length + Math.max(targetSuffix.length, HIGHLIGHT_SELECTOR_AFFIX_CHARS)
      )
    );
    const score =
      commonSuffixLength(actualPrefix, targetPrefix) +
      commonPrefixLength(actualSuffix, targetSuffix);
    if (score > bestScore) {
      bestScore = score;
      bestStart = start;
    }
  }

  return { start: bestStart, end: bestStart + exact.length };
}

/**
 * Re-indexes pending annotations sequentially (1, 2, 3...) after add/delete operations.
 */
export function reindexAnnotations(
  list: AiHighlightAnnotation[]
): AiHighlightAnnotation[] {
  return list.slice(0, HIGHLIGHT_MAX_BATCH_COUNT).map((item, idx) => ({
    ...item,
    index: idx + 1,
  }));
}

/**
 * Server-side sanitizer for incoming highlight annotations from the client.
 */
export function sanitizeHighlightAnnotations(
  raw: AiHighlightAnnotation[] | undefined | null
): AiHighlightAnnotation[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const cleaned: AiHighlightAnnotation[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const exact = normalizeHighlightText(item.exact, HIGHLIGHT_MAX_QUOTE_CHARS);
    if (exact.length < HIGHLIGHT_MIN_CHARS) continue;
    cleaned.push({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : `ann_${cleaned.length + 1}`,
      index: cleaned.length + 1,
      surface:
        item.surface === 'overview'
          ? 'overview'
          : item.surface === 'workspace'
            ? 'workspace'
            : 'advisor',
      sourceTurnId:
        typeof item.sourceTurnId === 'string' && item.sourceTurnId.trim()
          ? item.sourceTurnId.trim().slice(0, 64)
          : null,
      exact,
      prefix: (item.prefix || '').slice(-HIGHLIGHT_SELECTOR_AFFIX_CHARS),
      suffix: (item.suffix || '').slice(0, HIGHLIGHT_SELECTOR_AFFIX_CHARS),
      surroundingText: normalizeHighlightText(
        item.surroundingText || exact,
        HIGHLIGHT_MAX_CONTEXT_CHARS
      ),
      comment: normalizeHighlightText(item.comment || '', HIGHLIGHT_MAX_COMMENT_CHARS),
    });
    if (cleaned.length >= HIGHLIGHT_MAX_BATCH_COUNT) break;
  }
  return cleaned;
}

/**
 * Truncates text cleanly with ellipsis for compact composer chips.
 */
export function truncateAnnotationLabel(text: string, maxLen: number): string {
  const clean = normalizeHighlightText(text, maxLen + 20);
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

/**
 * Builds the structured multi-point annotation prompt section sent to Gemini.
 * Forces tool-grounded deep dives and numbered responses matching pins 1..N.
 */
export function buildHighlightAnnotationsPromptBlock(
  annotations: AiHighlightAnnotation[],
  additionalQuestion?: string
): string {
  const clean = sanitizeHighlightAnnotations(annotations);
  if (clean.length === 0) return '';

  const lines: string[] = [
    `=== จุดข้อความที่ผู้ใช้ไฮไลต์และปักหมุดถามเจาะจง (${clean.length} จุด) ===`,
    'กฎการตอบจุดที่ปักหมุด (MANDATORY PIN-GROUNDED RESPONSE):',
    '1. ต้องเรียก JIT tools อ่านข้อมูลต้นฉบับที่เกี่ยวข้องกับแต่ละจุดก่อนตอบเสมอ (เช่น get_quotation_details, get_activity_details, search_deal_messages, search_account_gmail, search_product_catalog) — ห้ามเอาประโยคสรุปเดิมมาทวนซ้ำ!',
    clean.length > 1
      ? `2. แยกหัวข้อคำตอบเรียงตามหมายเลขหมุดชัดเจน (ใช้หัวข้อ ### 1. ..., ### 2. ..., ถึง ### ${clean.length}. ...) ให้ครบทุกหมุด พร้อมระบุวันที่/ผู้ส่ง/ตัวเลขจริง และใช้ตาราง Markdown เมื่อมีรายการสินค้า/ราคา/เงื่อนไขหลายรายการ`
      : '2. เจาะลึกประเด็นที่ผู้ใช้ไฮไลต์อย่างละเอียดเป็นโครงสร้างชัดเจน (ระบุวันที่/ผู้ส่ง/ตัวเลขจริง และใช้ตาราง Markdown เมื่อมีรายการสินค้า/ราคา/เงื่อนไขหลายรายการ)',
    '',
  ];

  for (const ann of clean) {
    const surfaceLabel =
      ann.surface === 'overview'
        ? 'AI Overview'
        : ann.surface === 'workspace'
          ? 'Workspace Message (Activity / Gmail / WhatsApp / LINE)'
          : 'AI Mode reply';
    lines.push(`[หมุด #${ann.index} จาก ${surfaceLabel}]`);
    lines.push(`- ข้อความที่ไฮไลต์: "${ann.exact}"`);
    if (ann.surroundingText && ann.surroundingText !== ann.exact) {
      lines.push(`- บริบทย่อหน้า/แถวต้นทาง: "${ann.surroundingText}"`);
    }
    lines.push(
      `- คำถามจากผู้ใช้: ${
        ann.comment
          ? `"${ann.comment}"`
          : '(ไม่ได้พิมพ์คำถามเพิ่มเติม -> ให้อธิบายและเจาะลึกรายละเอียดจุดนี้จากหลักฐานจริงทั้งหมด)'
      }`
    );
    lines.push('');
  }

  const extra = (additionalQuestion || '').trim();
  if (extra) {
    lines.push(`คำถาม/คำสั่งเพิ่มเติมที่ผู้ใช้พิมพ์ต่อท้าย: "${extra}"`);
  }

  return lines.join('\n').trim();
}

/**
 * Builds a concise fallback display text when the user sends highlight annotations
 * (used for conversation history & user bubble rendering).
 */
export function buildHighlightTurnDisplayText(
  annotations: AiHighlightAnnotation[],
  freeText: string
): string {
  const clean = sanitizeHighlightAnnotations(annotations);
  const trimmed = (freeText || '').trim();
  if (clean.length === 0) return trimmed;
  if (trimmed) return trimmed;
  if (clean.length === 1) {
    return clean[0].comment || `อธิบายจุดที่ไฮไลต์: "${truncateAnnotationLabel(clean[0].exact, 48)}"`;
  }
  return `ถามเจาะลึก ${clean.length} จุดที่ปักหมุด`;
}
