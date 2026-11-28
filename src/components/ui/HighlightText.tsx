import React from 'react';
import { tokenizeSearchQuery } from '@/lib/smart-search';

interface HighlightTextProps {
  text: string;
  highlight?: string;
  highlightClassName?: string;
}

export function HighlightText({ 
  text, 
  highlight = '',
  highlightClassName = 'bg-[#C7F33C] text-black font-bold px-1 rounded-sm'
}: HighlightTextProps) {
  if (!text) return null;
  if (!highlight.trim()) return <>{text}</>;
  
  // Highlight every matched token in multi-token Smart Search queries (longest token first)
  const tokens = tokenizeSearchQuery(highlight).sort((a, b) => b.length - a.length);
  const terms = tokens.length > 0 ? tokens : [highlight.trim()];
  const escapedPattern = terms
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  const regex = new RegExp(`(${escapedPattern})`, 'gi');
  const parts = text.split(regex);
  
  return (
    <>
      {parts.map((part, i) => 
        i % 2 === 1 ? (
          <span key={i} className={highlightClassName}>
            {part}
          </span>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </>
  );
}

export const renderCommentText = (
  text: string, 
  highlight: string = '',
  linkClassName: string = 'text-blue-400 hover:text-blue-300 underline underline-offset-2 break-all transition-colors cursor-pointer',
  highlightClassName?: string,
  mentionClassName: string = 'font-bold text-black bg-[#C7F33C] px-1.5 py-1 rounded-md text-xs mx-0.5 inline-block'
) => {
  if (!text) return null;
  const parts = text.split(/(@\S+|(?:https?:\/\/|www\.)[^\s]+)/g);
  return parts.map((part, index) => {
    if (!part) return null;
    if (part.startsWith('@')) {
      return (
        <span key={index} className={mentionClassName}>
          {part}
        </span>
      );
    }
    if (/^(?:https?:\/\/|www\.)/i.test(part)) {
      const trailingMatch = part.match(/[.,;!?)]+$/);
      const trailingPunctuation = trailingMatch ? trailingMatch[0] : '';
      const cleanUrl = trailingPunctuation ? part.slice(0, -trailingPunctuation.length) : part;
      const href = cleanUrl.startsWith('www.') ? `https://${cleanUrl}` : cleanUrl;
      return (
        <React.Fragment key={index}>
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClassName}
            onClick={(e) => e.stopPropagation()}
          >
            <HighlightText text={cleanUrl} highlight={highlight} highlightClassName={highlightClassName} />
          </a>
          {trailingPunctuation && <HighlightText text={trailingPunctuation} highlight={highlight} highlightClassName={highlightClassName} />}
        </React.Fragment>
      );
    }
    return <HighlightText key={index} text={part} highlight={highlight} highlightClassName={highlightClassName} />;
  });
};
