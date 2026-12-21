"use client";

import React from "react";
import {
  AiOverviewSourcePill,
  type AiOverviewShellSourceKind,
} from "@/components/ui/AiOverviewShell";
import { parseAiModeMarkdown } from "@/lib/ai-agent/ai-mode-markdown";

function renderInlineFormatting(line: string) {
  // Gemini often emits `<br>` / `<br/>` inside Markdown table cells; split cleanly into real line breaks.
  const segments = line.split(/<br\s*\/?>/gi);
  return segments.map((segment, segIdx) => {
    const parts = segment.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return (
      <React.Fragment key={segIdx}>
        {segIdx > 0 && <br />}
        {parts.map((part, idx) => {
          if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
            return (
              <strong key={idx} className="font-semibold text-[#F1F3F4]">
                {part.slice(2, -2)}
              </strong>
            );
          }
          if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
            return (
              <code
                key={idx}
                className="px-1.5 py-0.5 rounded bg-[#28292C] text-[12.5px] font-mono text-[#E8EAED]"
              >
                {part.slice(1, -1)}
              </code>
            );
          }
          return <React.Fragment key={idx}>{part}</React.Fragment>;
        })}
      </React.Fragment>
    );
  });
}

/**
 * Shared Google AI Mode formatted message body:
 * headings (##/###/####), flat 1px-hairline Markdown tables, ordered/unordered lists,
 * paragraphs with inline **bold** / `code`, and source pills.
 */
export function AiModeFormattedText({
  text,
  sources,
}: {
  text: string;
  sources?: AiOverviewShellSourceKind[];
}) {
  const blocks = parseAiModeMarkdown(text);

  return (
    <div className="flex flex-col gap-3 text-[14px] leading-[1.75] text-[#E8EAED]">
      {blocks.map((block, bIdx) => {
        const isLastBlock = bIdx === blocks.length - 1;
        if (block.type === "divider") {
          return <hr key={bIdx} className="border-t border-[#323438] my-1" />;
        }
        if (block.type === "heading") {
          const cls =
            block.level === 2
              ? "text-[16px] font-semibold text-[#F1F3F4] tracking-[-0.01em] pt-1"
              : block.level === 3
                ? "text-[14.5px] font-semibold text-[#F1F3F4] pt-0.5"
                : "text-[13.5px] font-semibold text-[#D8DBE0]";
          return (
            <h3 key={bIdx} data-annotation-block="true" className={cls}>
              {renderInlineFormatting(block.text)}
            </h3>
          );
        }
        if (block.type === "table") {
          return (
            <div key={bIdx} className="w-full overflow-x-auto custom-scrollbar my-0.5">
              <table className="w-full border-collapse text-left text-[13px] leading-[1.6]">
                <thead>
                  <tr className="border-b border-[#3C4043]" data-annotation-block="true">
                    {block.headers.map((header, hIdx) => (
                      <th
                        key={hIdx}
                        className="py-2 pr-4 first:pl-0 last:pr-0 font-semibold text-[#E8EAED] align-top whitespace-nowrap"
                      >
                        {renderInlineFormatting(header)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rIdx) => (
                    <tr
                      key={rIdx}
                      data-annotation-block="true"
                      className="border-b border-[#323438]/80 last:border-b-0"
                    >
                      {row.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className="py-2.5 pr-4 first:pl-0 last:pr-0 text-[#D8DBE0] align-top"
                        >
                          {renderInlineFormatting(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {isLastBlock && sources && sources.length > 0 && (
                <div
                  className="mt-2 flex flex-wrap items-center gap-1"
                  data-annotation-ignore="true"
                >
                  {sources.map((src) => (
                    <AiOverviewSourcePill key={src} source={src} variant="mode" />
                  ))}
                </div>
              )}
            </div>
          );
        }
        if (block.type === "ordered") {
          return (
            <ol key={bIdx} className="flex flex-col gap-2 pl-0.5">
              {block.items.map((item, iIdx) => {
                const showSourcesHere = isLastBlock && iIdx === block.items.length - 1;
                return (
                  <li
                    key={iIdx}
                    data-annotation-block="true"
                    className="flex items-start gap-2.5 text-[#D8DBE0]"
                  >
                    <span
                      data-annotation-ignore="true"
                      className="text-[#9AA0A6] font-medium tabular-nums select-none shrink-0"
                    >
                      {item.num}.
                    </span>
                    <span className="min-w-0">
                      {renderInlineFormatting(item.text)}
                      {showSourcesHere &&
                        sources?.map((src) => (
                          <AiOverviewSourcePill key={src} source={src} variant="mode" />
                        ))}
                    </span>
                  </li>
                );
              })}
            </ol>
          );
        }
        if (block.type === "bullets") {
          return (
            <ul key={bIdx} className="flex flex-col gap-2 pl-1">
              {block.items.map((item, iIdx) => {
                const showSourcesHere = isLastBlock && iIdx === block.items.length - 1;
                return (
                  <li
                    key={iIdx}
                    data-annotation-block="true"
                    className="flex items-start gap-2.5 text-[#D8DBE0]"
                  >
                    <span
                      data-annotation-ignore="true"
                      className="text-[#9AA0A6] mt-0.5 select-none shrink-0"
                    >
                      •
                    </span>
                    <span className="min-w-0">
                      {renderInlineFormatting(item)}
                      {showSourcesHere &&
                        sources?.map((src) => (
                          <AiOverviewSourcePill key={src} source={src} variant="mode" />
                        ))}
                    </span>
                  </li>
                );
              })}
            </ul>
          );
        }
        return (
          <p key={bIdx} data-annotation-block="true" className="text-[#E8EAED]">
            {renderInlineFormatting(block.text)}
            {isLastBlock &&
              sources?.map((src) => (
                <AiOverviewSourcePill key={src} source={src} variant="mode" />
              ))}
          </p>
        );
      })}
    </div>
  );
}
