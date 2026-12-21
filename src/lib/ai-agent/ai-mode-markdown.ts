export type AiModeMarkdownBlock =
  | { type: 'heading'; level: 2 | 3 | 4; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'bullets'; items: string[] }
  | { type: 'ordered'; items: Array<{ num: string; text: string }> }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'divider' };

function splitTableRow(line: string): string[] {
  const stripped = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return stripped.split('|').map((cell) => cell.trim());
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  if (cells.length < 2) return false;
  return cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}

function looksLikeTableRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length >= 2 && cells.some((c) => c.length > 0);
}

/**
 * Pure Markdown block parser for AI Mode replies.
 * Supports headings (##/###/####), Markdown tables (| A | B |),
 * unordered lists (- / • / *), ordered lists (1. 2.), horizontal rules (---), and paragraphs.
 */
export function parseAiModeMarkdown(text: string): AiModeMarkdownBlock[] {
  const rawLines = (text || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: AiModeMarkdownBlock[] = [];

  let i = 0;
  while (i < rawLines.length) {
    const trimmed = rawLines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal divider
    if (/^(?:---+|___+|\*\*\*+)$/.test(trimmed)) {
      blocks.push({ type: 'divider' });
      i += 1;
      continue;
    }

    // Headings (# / ## / ### / ####)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const hashLen = headingMatch[1].length;
      const level: 2 | 3 | 4 = hashLen <= 2 ? 2 : hashLen === 3 ? 3 : 4;
      blocks.push({ type: 'heading', level, text: headingMatch[2].trim() });
      i += 1;
      continue;
    }

    // Markdown table: header row + separator row (+ 0..N body rows)
    if (
      i + 1 < rawLines.length &&
      looksLikeTableRow(trimmed) &&
      isTableSeparatorLine(rawLines[i + 1])
    ) {
      const headers = splitTableRow(trimmed);
      const colCount = headers.length;
      const rows: string[][] = [];
      i += 2;
      while (i < rawLines.length) {
        const rowLine = rawLines[i].trim();
        if (!rowLine || !looksLikeTableRow(rowLine)) break;
        const cells = splitTableRow(rowLine);
        const normalized = Array.from({ length: colCount }, (_, idx) => cells[idx] ?? '');
        rows.push(normalized);
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Unordered bullet list (-, •, *)
    const bulletMatch = trimmed.match(/^(?:[-•*])\s+(.+)$/);
    if (bulletMatch) {
      const last = blocks[blocks.length - 1];
      if (last && last.type === 'bullets') {
        last.items.push(bulletMatch[1]);
      } else {
        blocks.push({ type: 'bullets', items: [bulletMatch[1]] });
      }
      i += 1;
      continue;
    }

    // Ordered list (1. ..., 2. ...)
    const orderedMatch = trimmed.match(/^(\d+)\.\s+(.+)$/);
    if (orderedMatch) {
      const last = blocks[blocks.length - 1];
      if (last && last.type === 'ordered') {
        last.items.push({ num: orderedMatch[1], text: orderedMatch[2] });
      } else {
        blocks.push({
          type: 'ordered',
          items: [{ num: orderedMatch[1], text: orderedMatch[2] }],
        });
      }
      i += 1;
      continue;
    }

    // Default paragraph
    blocks.push({ type: 'paragraph', text: trimmed });
    i += 1;
  }

  return blocks;
}
