import type { AiHighlightAnnotation } from './types';
import {
  extractW3cTextQuoteSelector,
  HIGHLIGHT_MAX_CONTEXT_CHARS,
  HIGHLIGHT_MIN_CHARS,
  locateTextQuoteOffset,
  normalizeHighlightText,
} from './highlight-annotations';

interface TextNodeSegment {
  node: Text;
  start: number;
  end: number;
}

export interface CapturedHighlightSelection {
  exact: string;
  prefix: string;
  suffix: string;
  surroundingText: string;
  sourceTurnId: string | null;
  clonedRange: Range;
  /** Viewport coordinates for floating Ask AI / Comment popover */
  popoverTop: number;
  popoverLeft: number;
  /** Coordinates relative to containerEl for preview pin badge */
  pinTop: number;
  pinLeft: number;
}

export interface MeasuredPinBadge {
  id: string;
  index: number;
  top: number;
  left: number;
}

const IGNORED_ANCESTOR_SELECTOR =
  '[data-annotation-ignore="true"], [contenteditable="true"], input, textarea, button, select';

function isNodeInsideIgnoredElement(node: Node, root: HTMLElement): boolean {
  let curr: Node | null = node.nodeType === Node.ELEMENT_NODE ? node : node.parentNode;
  while (curr && curr !== root) {
    if (curr.nodeType === Node.ELEMENT_NODE) {
      const el = curr as HTMLElement;
      if (el.matches(IGNORED_ANCESTOR_SELECTOR)) return true;
    }
    curr = curr.parentNode;
  }
  return false;
}

function collectTextSegments(root: HTMLElement): {
  segments: TextNodeSegment[];
  flatText: string;
} {
  const segments: TextNodeSegment[] = [];
  const parts: string[] = [];
  let offset = 0;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (isNodeInsideIgnoredElement(node, root)) continue;
    const textNode = node as Text;
    const value = textNode.nodeValue ?? '';
    if (!value) continue;
    const start = offset;
    offset += value.length;
    segments.push({ node: textNode, start, end: offset });
    parts.push(value);
  }

  return { segments, flatText: parts.join('') };
}

function extractCleanElementText(el: HTMLElement): string {
  const { flatText } = collectTextSegments(el);
  return normalizeHighlightText(flatText, HIGHLIGHT_MAX_CONTEXT_CHARS);
}

function rangePinPositionRelativeToContainer(
  range: Range,
  containerEl: HTMLElement
): { top: number; left: number } | null {
  const rects = Array.from(range.getClientRects()).filter(
    (r) => r.width > 0.5 && r.height > 0.5
  );
  const anchorRect = rects[rects.length - 1] ?? range.getBoundingClientRect();
  if (!anchorRect || (anchorRect.width === 0 && anchorRect.height === 0)) {
    return null;
  }
  const containerRect = containerEl.getBoundingClientRect();
  return {
    top: Math.max(-6, anchorRect.top - containerRect.top - 12),
    left: Math.max(
      4,
      Math.min(containerRect.width - 22, anchorRect.right - containerRect.left - 8)
    ),
  };
}

/**
 * Captures the user's active DOM text selection inside `containerEl` and extracts
 * a W3C `TextQuoteSelector` (`exact`, `prefix`, `suffix`) + surrounding block text
 * without mutating any DOM nodes.
 */
export function captureSelectionInContainer(
  containerEl: HTMLElement
): CapturedHighlightSelection | null {
  if (typeof window === 'undefined') return null;
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;

  const range = selection.getRangeAt(0);
  if (
    !containerEl.contains(range.startContainer) ||
    !containerEl.contains(range.endContainer)
  ) {
    return null;
  }
  if (
    isNodeInsideIgnoredElement(range.startContainer, containerEl) ||
    isNodeInsideIgnoredElement(range.endContainer, containerEl)
  ) {
    return null;
  }

  const rawText = selection.toString().trim();
  if (rawText.length < HIGHLIGHT_MIN_CHARS) return null;

  // Scope anchoring to the closest assistant turn when available (AI Mode multi-turn stream)
  const commonEl =
    range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? (range.commonAncestorContainer as HTMLElement)
      : range.commonAncestorContainer.parentElement;
  const turnContainer = commonEl?.closest<HTMLElement>('[data-annotation-turn-id]') ?? null;
  const anchorRoot =
    turnContainer && containerEl.contains(turnContainer) ? turnContainer : containerEl;
  const sourceTurnId = turnContainer?.getAttribute('data-annotation-turn-id') ?? null;

  const { segments, flatText } = collectTextSegments(anchorRoot);
  if (segments.length === 0) return null;

  let flatStart = -1;
  let flatEnd = -1;

  for (const seg of segments) {
    if (!range.intersectsNode(seg.node)) continue;
    const isStart = seg.node === range.startContainer;
    const isEnd = seg.node === range.endContainer;
    const localStart = isStart ? Math.min(range.startOffset, seg.node.length) : 0;
    const localEnd = isEnd ? Math.min(range.endOffset, seg.node.length) : seg.node.length;
    if (localEnd <= localStart) continue;

    if (flatStart === -1) flatStart = seg.start + localStart;
    flatEnd = seg.start + localEnd;
  }

  if (flatStart === -1 || flatEnd <= flatStart) return null;

  const selector = extractW3cTextQuoteSelector(flatText, flatStart, flatEnd);
  if (!selector) return null;

  const blockEl =
    commonEl?.closest<HTMLElement>('[data-annotation-block="true"], tr, li, p, h2, h3, h4') ??
    null;
  const surroundingText =
    blockEl && containerEl.contains(blockEl)
      ? extractCleanElementText(blockEl)
      : normalizeHighlightText(
          `${selector.prefix}${selector.exact}${selector.suffix}`,
          HIGHLIGHT_MAX_CONTEXT_CHARS
        );

  const bbox = range.getBoundingClientRect();
  if (bbox.width === 0 && bbox.height === 0) return null;

  const pinPos = rangePinPositionRelativeToContainer(range, containerEl) ?? {
    top: Math.max(0, bbox.top - containerEl.getBoundingClientRect().top - 12),
    left: Math.max(4, bbox.right - containerEl.getBoundingClientRect().left - 8),
  };

  return {
    exact: selector.exact,
    prefix: selector.prefix,
    suffix: selector.suffix,
    surroundingText: surroundingText || selector.exact,
    sourceTurnId,
    clonedRange: range.cloneRange(),
    popoverTop: Math.max(12, bbox.top - 10),
    popoverLeft: Math.max(16, Math.min(window.innerWidth - 16, bbox.left + bbox.width / 2)),
    pinTop: pinPos.top,
    pinLeft: pinPos.left,
  };
}

function offsetsToDomRange(
  segments: TextNodeSegment[],
  startOffset: number,
  endOffset: number
): Range | null {
  let startNode: Text | null = null;
  let startLocal = 0;
  let endNode: Text | null = null;
  let endLocal = 0;

  for (const seg of segments) {
    if (!startNode && startOffset >= seg.start && startOffset < seg.end) {
      startNode = seg.node;
      startLocal = startOffset - seg.start;
    }
    if (endOffset > seg.start && endOffset <= seg.end) {
      endNode = seg.node;
      endLocal = endOffset - seg.start;
      break;
    }
  }

  if (!startNode || !endNode) return null;
  try {
    const range = document.createRange();
    range.setStart(startNode, startLocal);
    range.setEnd(endNode, endLocal);
    return range;
  } catch {
    return null;
  }
}

/**
 * Re-anchors all saved W3C `TextQuoteSelector` annotations to live DOM `Range`s
 * and computes relative pin badge coordinates without mutating the React DOM tree.
 */
export function resolveAndMeasureAnnotations(
  containerEl: HTMLElement,
  annotations: AiHighlightAnnotation[]
): { ranges: Range[]; pins: MeasuredPinBadge[] } {
  if (annotations.length === 0) return { ranges: [], pins: [] };

  const rootCache = new Map<HTMLElement, { segments: TextNodeSegment[]; flatText: string }>();
  const getSegments = (el: HTMLElement) => {
    const existing = rootCache.get(el);
    if (existing) return existing;
    const built = collectTextSegments(el);
    rootCache.set(el, built);
    return built;
  };

  const ranges: Range[] = [];
  const pins: MeasuredPinBadge[] = [];

  for (const ann of annotations) {
    let targetRoot: HTMLElement = containerEl;
    if (ann.sourceTurnId) {
      const turnEl = containerEl.querySelector<HTMLElement>(
        `[data-annotation-turn-id="${CSS.escape(ann.sourceTurnId)}"]`
      );
      if (turnEl) targetRoot = turnEl;
    }

    let { segments, flatText } = getSegments(targetRoot);
    let offset = locateTextQuoteOffset(flatText, {
      exact: ann.exact,
      prefix: ann.prefix,
      suffix: ann.suffix,
    });

    if (!offset && targetRoot !== containerEl) {
      ({ segments, flatText } = getSegments(containerEl));
      offset = locateTextQuoteOffset(flatText, {
        exact: ann.exact,
        prefix: ann.prefix,
        suffix: ann.suffix,
      });
    }

    if (!offset) continue;
    const range = offsetsToDomRange(segments, offset.start, offset.end);
    if (!range) continue;

    ranges.push(range);
    const pos = rangePinPositionRelativeToContainer(range, containerEl);
    if (pos) {
      pins.push({ id: ann.id, index: ann.index, top: pos.top, left: pos.left });
    }
  }

  return { ranges, pins };
}

/**
 * Registers Ranges in the W3C CSS Custom Highlight API (`CSS.highlights`).
 * Gracefully no-ops on legacy browsers without CSS Custom Highlight support.
 */
export function syncCssCustomHighlight(registryKey: string, ranges: Range[]): void {
  if (typeof window === 'undefined' || typeof CSS === 'undefined') return;
  const cssWithHighlights = CSS as unknown as {
    highlights?: Map<string, unknown>;
  };
  const HighlightCtor = (
    window as unknown as { Highlight?: new (...items: AbstractRange[]) => unknown }
  ).Highlight;

  if (!cssWithHighlights.highlights || !HighlightCtor) return;

  if (ranges.length === 0) {
    cssWithHighlights.highlights.delete(registryKey);
    return;
  }
  cssWithHighlights.highlights.set(registryKey, new HighlightCtor(...ranges));
}

export function clearCssCustomHighlight(registryKey: string): void {
  syncCssCustomHighlight(registryKey, []);
}
