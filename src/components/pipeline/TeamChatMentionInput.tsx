"use client";

import React, {
  useState,
  useRef,
  useEffect,
  useMemo,
  useCallback,
  useImperativeHandle,
  forwardRef,
} from "react";
import { Users } from "lucide-react";
import { filterAndRankBySmartSearch } from "@/lib/smart-search";
import type { DealTeamChatUserDTO } from "@/lib/actions/team-chat";
import {
  DEPT_MENTION_PREFIX,
  formatDepartmentMentionToken,
  formatMentionToken,
  parseMentionSegments,
} from "@/lib/team-chat-mentions";
import {
  DepartmentGlyph,
  resolveProgressDeptKind,
} from "@/components/pipeline/ProgressDepartmentIcon";

export interface TeamChatMentionInputHandle {
  focus: () => void;
  clear: () => void;
  setFromCanonicalText: (text: string) => void;
}

export interface TeamChatMentionInputProps {
  initialCanonicalValue: string;
  roomMembers: DealTeamChatUserDTO[];
  currentUserId?: string;
  placeholder?: string;
  onChangeCanonical: (canonical: string) => void;
  onSubmit: () => void;
  onPasteImages?: (files: File[]) => void;
}

interface RoomDepartmentOption {
  id: string;
  name: string;
  memberCount: number;
}

type MentionCandidate =
  | { kind: "dept"; dept: RoomDepartmentOption }
  | { kind: "member"; member: DealTeamChatUserDTO };

function createMentionPillElement(
  name: string,
  rawId: string,
  isDepartment: boolean
): HTMLSpanElement {
  const span = document.createElement("span");
  span.contentEditable = "false";
  span.dataset.mentionId = rawId;
  span.dataset.mentionName = name;
  span.dataset.mentionKind = isDepartment ? "dept" : "member";
  span.className = isDepartment
    ? "inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded-md bg-white/15 text-white border border-white/40 text-xs font-semibold align-baseline select-none leading-4"
    : "inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded-md bg-[#C7F33C]/15 text-[#C7F33C] border border-[#C7F33C]/40 text-xs font-semibold align-baseline select-none leading-4";
  span.textContent = `@${name}`;
  return span;
}

/**
 * Walks contentEditable DOM nodes into canonical `@[Display Name](userId)` or `@[Dept](dept:deptId)` text.
 */
function serializeEditorToCanonical(root: HTMLElement): string {
  const parts: string[] = [];

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push((node.textContent || "").replace(/\u00A0/g, " "));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.dataset.mentionId) {
      const rawId = el.dataset.mentionId;
      const name =
        el.dataset.mentionName ||
        el.textContent?.replace(/^@/, "") ||
        "Member";
      if (rawId.startsWith(DEPT_MENTION_PREFIX)) {
        parts.push(
          formatDepartmentMentionToken(
            name,
            rawId.slice(DEPT_MENTION_PREFIX.length)
          )
        );
      } else {
        parts.push(formatMentionToken(name, rawId));
      }
      return;
    }
    if (el.tagName === "BR") {
      parts.push("\n");
      return;
    }
    const isBlock = el.tagName === "DIV" || el.tagName === "P";
    if (
      isBlock &&
      parts.length > 0 &&
      !parts[parts.length - 1].endsWith("\n")
    ) {
      parts.push("\n");
    }
    for (let i = 0; i < el.childNodes.length; i++) {
      walk(el.childNodes[i]);
    }
  };

  for (let i = 0; i < root.childNodes.length; i++) {
    walk(root.childNodes[i]);
  }
  return parts.join("");
}

function populateEditorFromCanonical(root: HTMLElement, canonical: string) {
  root.innerHTML = "";
  if (!canonical) return;

  const segments = parseMentionSegments(canonical);
  for (const seg of segments) {
    if (seg.type === "dept_mention") {
      const pill = createMentionPillElement(
        seg.name,
        `${DEPT_MENTION_PREFIX}${seg.departmentId}`,
        true
      );
      root.appendChild(pill);
    } else if (seg.type === "mention") {
      const pill = createMentionPillElement(seg.name, seg.userId, false);
      root.appendChild(pill);
    } else {
      const lines = seg.value.split("\n");
      lines.forEach((line, idx) => {
        if (idx > 0) root.appendChild(document.createElement("br"));
        if (line.length > 0) {
          root.appendChild(document.createTextNode(line));
        }
      });
    }
  }
}

interface ActiveMentionTrigger {
  query: string;
  textNode: Text;
  atOffset: number;
  caretOffset: number;
}

function detectMentionTrigger(root: HTMLElement): ActiveMentionTrigger | null {
  const sel = window.getSelection();
  if (!sel || !sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer)) return null;
  if (range.startContainer.nodeType !== Node.TEXT_NODE) return null;

  const textNode = range.startContainer as Text;
  const caretOffset = range.startOffset;
  const textBefore = (textNode.textContent || "").slice(0, caretOffset);

  const match = textBefore.match(/(?:^|[\s\u00A0])@([^\s@\u00A0]{0,30})$/);
  if (!match) return null;

  const query = match[1];
  const atOffset = caretOffset - query.length - 1;
  if (atOffset < 0) return null;

  return { query, textNode, atOffset, caretOffset };
}

export const TeamChatMentionInput = forwardRef<
  TeamChatMentionInputHandle,
  TeamChatMentionInputProps
>(function TeamChatMentionInput(
  {
    initialCanonicalValue,
    roomMembers,
    currentUserId,
    placeholder = "พิมพ์ข้อความ... พิมพ์ @ เพื่อแท็กแผนกหรือสมาชิก",
    onChangeCanonical,
    onSubmit,
    onPasteImages,
  },
  ref
) {
  const editorRef = useRef<HTMLDivElement>(null);
  const dropupListRef = useRef<HTMLDivElement>(null);
  const [isEmpty, setIsEmpty] = useState(!initialCanonicalValue.trim());
  const [trigger, setTrigger] = useState<ActiveMentionTrigger | null>(null);
  const [highlightIndex, setHighlightIndex] = useState(0);

  // Hydrate initial draft once on mount
  const hydratedRef = useRef(false);
  useEffect(() => {
    if (hydratedRef.current || !editorRef.current) return;
    hydratedRef.current = true;
    if (initialCanonicalValue) {
      populateEditorFromCanonical(editorRef.current, initialCanonicalValue);
      setIsEmpty(false);
    }
  }, [initialCanonicalValue]);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        editorRef.current?.focus();
      },
      clear: () => {
        if (editorRef.current) {
          editorRef.current.innerHTML = "";
        }
        setIsEmpty(true);
        setTrigger(null);
      },
      setFromCanonicalText: (text: string) => {
        if (editorRef.current) {
          populateEditorFromCanonical(editorRef.current, text);
          setIsEmpty(!text.trim());
        }
      },
    }),
    []
  );

  // Extract unique departments represented in this chat room
  const roomDepartments = useMemo<RoomDepartmentOption[]>(() => {
    const map = new Map<string, RoomDepartmentOption>();
    for (const member of roomMembers) {
      for (const d of member.departments || []) {
        const existing = map.get(d.id);
        if (existing) {
          existing.memberCount += 1;
        } else {
          map.set(d.id, { id: d.id, name: d.name, memberCount: 1 });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }, [roomMembers]);

  // Build combined dropup candidates: 1) Departments, 2) Individual Members
  const { deptCandidates, memberCandidates, allCandidates } = useMemo(() => {
    if (!trigger) {
      return {
        deptCandidates: [] as RoomDepartmentOption[],
        memberCandidates: [] as DealTeamChatUserDTO[],
        allCandidates: [] as MentionCandidate[],
      };
    }
    const rawQuery = trigger.query.trim();

    const filteredDepts = rawQuery
      ? filterAndRankBySmartSearch(roomDepartments, rawQuery, (d) => ({
          primary: [d.name],
        }))
      : roomDepartments;

    const others = roomMembers.filter((m) => m.id !== currentUserId);
    const pool = others.length > 0 ? others : roomMembers;
    const filteredMembers = rawQuery
      ? filterAndRankBySmartSearch(pool, rawQuery, (m) => ({
          primary: [m.name],
          secondary: (m.departments || []).map((d) => d.name),
        }))
      : pool;

    const combined: MentionCandidate[] = [
      ...filteredDepts.map(
        (dept): MentionCandidate => ({ kind: "dept", dept })
      ),
      ...filteredMembers.map(
        (member): MentionCandidate => ({ kind: "member", member })
      ),
    ];

    return {
      deptCandidates: filteredDepts,
      memberCandidates: filteredMembers,
      allCandidates: combined,
    };
  }, [trigger, roomDepartments, roomMembers, currentUserId]);

  const safeHighlightIndex =
    allCandidates.length > 0
      ? Math.min(highlightIndex, allCandidates.length - 1)
      : 0;

  useEffect(() => {
    if (!trigger || !dropupListRef.current) return;
    const activeEl = dropupListRef.current.querySelector<HTMLElement>(
      `[data-mention-idx="${safeHighlightIndex}"]`
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [safeHighlightIndex, trigger]);

  const syncValueFromDom = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const canonical = serializeEditorToCanonical(el);
    setIsEmpty(
      canonical.trim().length === 0 && !el.querySelector("[data-mention-id]")
    );
    onChangeCanonical(canonical);
    const detected = detectMentionTrigger(el);
    setTrigger(detected);
    if (detected) {
      setHighlightIndex(0);
    }
  }, [onChangeCanonical]);

  const insertCandidatePill = useCallback(
    (candidate: MentionCandidate) => {
      const el = editorRef.current;
      if (!el || !trigger) return;

      const { textNode, atOffset, caretOffset } = trigger;
      if (!el.contains(textNode)) {
        setTrigger(null);
        return;
      }

      const fullText = textNode.textContent || "";
      const before = fullText.slice(0, atOffset);
      const after = fullText.slice(caretOffset);

      const parent = textNode.parentNode;
      if (!parent) return;

      const pill =
        candidate.kind === "dept"
          ? createMentionPillElement(
              candidate.dept.name,
              `${DEPT_MENTION_PREFIX}${candidate.dept.id}`,
              true
            )
          : createMentionPillElement(
              candidate.member.name || "Member",
              candidate.member.id,
              false
            );

      const trailingSpace = document.createTextNode(
        after.startsWith(" ") || after.startsWith("\u00A0")
          ? after
          : `\u00A0${after}`
      );

      if (before.length > 0) {
        textNode.textContent = before;
        parent.insertBefore(pill, textNode.nextSibling);
      } else {
        parent.replaceChild(pill, textNode);
      }
      parent.insertBefore(trailingSpace, pill.nextSibling);

      const sel = window.getSelection();
      if (sel) {
        const nextRange = document.createRange();
        nextRange.setStart(trailingSpace, 1);
        nextRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nextRange);
      }

      setTrigger(null);
      setHighlightIndex(0);
      el.focus();

      const canonical = serializeEditorToCanonical(el);
      setIsEmpty(false);
      onChangeCanonical(canonical);
    },
    [trigger, onChangeCanonical]
  );

  // Close dropup on outside click
  useEffect(() => {
    if (!trigger) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        editorRef.current?.contains(target) ||
        dropupListRef.current?.contains(target)
      ) {
        return;
      }
      setTrigger(null);
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [trigger]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // 1. Keyboard navigation when @ dropup is open
    if (trigger && allCandidates.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setHighlightIndex((prev) => (prev + 1) % allCandidates.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setHighlightIndex(
          (prev) => (prev - 1 + allCandidates.length) % allCandidates.length
        );
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const chosen = allCandidates[safeHighlightIndex];
        if (chosen) insertCandidatePill(chosen);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setTrigger(null);
        return;
      }
    } else if (trigger && e.key === "Escape") {
      e.preventDefault();
      setTrigger(null);
      return;
    }

    // 2. Atomic Backspace removal for inline mention pills
    if (e.key === "Backspace") {
      const sel = window.getSelection();
      const el = editorRef.current;
      if (sel && sel.isCollapsed && sel.rangeCount > 0 && el) {
        const range = sel.getRangeAt(0);
        const container = range.startContainer;
        const offset = range.startOffset;

        if (container.nodeType === Node.TEXT_NODE && offset === 0) {
          const prev = container.previousSibling;
          if (prev instanceof HTMLElement && prev.dataset.mentionId) {
            e.preventDefault();
            prev.remove();
            syncValueFromDom();
            return;
          }
        }
        if (
          container.nodeType === Node.TEXT_NODE &&
          offset === 1 &&
          (container.textContent?.[0] === "\u00A0" ||
            container.textContent?.[0] === " ")
        ) {
          const prev = container.previousSibling;
          if (prev instanceof HTMLElement && prev.dataset.mentionId) {
            e.preventDefault();
            container.textContent = (container.textContent || "").slice(1);
            prev.remove();
            syncValueFromDom();
            return;
          }
        }
        if (container === el && offset > 0) {
          const prev = el.childNodes[offset - 1];
          if (prev instanceof HTMLElement && prev.dataset.mentionId) {
            e.preventDefault();
            prev.remove();
            syncValueFromDom();
            return;
          }
        }
      }
    }

    // 3. Submit on Enter (without Shift, desktop only)
    if (e.key === "Enter" && !e.shiftKey) {
      const isMobileDevice =
        typeof window !== "undefined" &&
        ("ontouchstart" in window || navigator.maxTouchPoints > 0) &&
        window.innerWidth < 768;
      if (!isMobileDevice) {
        e.preventDefault();
        onSubmit();
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items;
    const plainText = e.clipboardData?.getData("text/plain") || "";

    if (items && items.length > 0 && !plainText.trim() && onPasteImages) {
      const pastedImages: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            const ext =
              item.type === "image/jpeg"
                ? "jpg"
                : item.type === "image/webp"
                ? "webp"
                : "png";
            pastedImages.push(
              new File([blob], `teamchat-${Date.now()}-${i + 1}.${ext}`, {
                type: item.type || "image/png",
              })
            );
          }
        }
      }
      if (pastedImages.length > 0) {
        e.preventDefault();
        onPasteImages(pastedImages);
        return;
      }
    }

    e.preventDefault();
    if (!plainText) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const textNode = document.createTextNode(plainText);
    range.insertNode(textNode);
    range.setStartAfter(textNode);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    syncValueFromDom();
  };

  return (
    <div className="relative flex-1 min-w-0">
      {/* @Mention Dropup Menu (Departments + Individual Members, flat dark, zero shadows) */}
      {trigger && (
        <div
          ref={dropupListRef}
          role="listbox"
          aria-label="Mention department or room member"
          className="absolute bottom-full left-0 right-0 mb-2 rounded-xl border border-[#4E4F50] bg-[#3A3B3C] overflow-hidden z-40"
        >
          <div className="px-3 py-1.5 border-b border-[#4E4F50] flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <span>แท็กแผนก / สมาชิก</span>
            <span className="font-normal normal-case text-slate-500">
              ↑↓ เลือก · Enter ยืนยัน
            </span>
          </div>

          <div className="max-h-[240px] overflow-y-auto custom-scrollbar">
            {allCandidates.length === 0 ? (
              <div className="px-3 py-3 text-xs text-slate-400 text-center">
                ไม่พบแผนกหรือสมาชิกในห้องนี้
              </div>
            ) : (
              <>
                {/* Section 1: Departments */}
                {deptCandidates.length > 0 && (
                  <div>
                    <div className="px-3 py-1 bg-[#2E3031] text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                      <Users className="w-3 h-3" />
                      <span>แผนก (Departments)</span>
                    </div>
                    <div className="divide-y divide-[#4E4F50]/30">
                      {deptCandidates.map((dept, idx) => {
                        const isSelected = idx === safeHighlightIndex;
                        const kind = resolveProgressDeptKind({
                          departmentName: dept.name,
                        });
                        return (
                          <button
                            key={`dept-${dept.id}`}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            data-mention-idx={idx}
                            onMouseEnter={() => setHighlightIndex(idx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              insertCandidatePill({ kind: "dept", dept });
                            }}
                            className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                              isSelected
                                ? "bg-[#4E4F50]"
                                : "hover:bg-[#454748]"
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="w-6 h-6 rounded-lg bg-[#252728] border border-[#4E4F50] text-white flex items-center justify-center shrink-0">
                                <DepartmentGlyph
                                  kind={kind}
                                  className="w-3.5 h-3.5"
                                />
                              </span>
                              <span className="text-xs font-semibold text-white truncate">
                                @{dept.name}
                              </span>
                            </div>
                            <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">
                              {dept.memberCount} คน
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Section 2: Individual Members */}
                {memberCandidates.length > 0 && (
                  <div>
                    <div className="px-3 py-1 bg-[#2E3031] text-[10px] font-semibold uppercase tracking-wider text-slate-400 border-t border-[#4E4F50]/50">
                      สมาชิก (Members)
                    </div>
                    <div className="divide-y divide-[#4E4F50]/30">
                      {memberCandidates.map((member, mIdx) => {
                        const flatIdx = deptCandidates.length + mIdx;
                        const isSelected = flatIdx === safeHighlightIndex;
                        const deptLabel =
                          member.departments && member.departments.length > 0
                            ? member.departments.map((d) => d.name).join(", ")
                            : member.role === "ADMIN"
                            ? "Admin"
                            : "";

                        return (
                          <button
                            key={member.id}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            data-mention-idx={flatIdx}
                            onMouseEnter={() => setHighlightIndex(flatIdx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              insertCandidatePill({ kind: "member", member });
                            }}
                            className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                              isSelected
                                ? "bg-[#4E4F50]"
                                : "hover:bg-[#454748]"
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <div className="w-6 h-6 rounded-full bg-[#252728] border border-[#4E4F50] overflow-hidden shrink-0 flex items-center justify-center text-[10px] font-bold text-slate-300">
                                {member.image ? (
                                  <img
                                    src={member.image}
                                    alt={member.name || "Member"}
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  (member.name?.charAt(0) || "?").toUpperCase()
                                )}
                              </div>
                              <span className="text-xs font-medium text-slate-100 truncate">
                                {member.name || "Member"}
                              </span>
                            </div>
                            {deptLabel && (
                              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#252728] text-slate-300 border border-[#4E4F50] shrink-0">
                                {deptLabel}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Placeholder overlay */}
      {isEmpty && (
        <div className="pointer-events-none absolute inset-y-0 left-1 right-1 flex items-center text-sm text-slate-400 truncate">
          {placeholder}
        </div>
      )}

      {/* ContentEditable Inline-Pill Input */}
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label="Team chat message"
        onInput={syncValueFromDom}
        onKeyUp={() => {
          if (editorRef.current) {
            const detected = detectMentionTrigger(editorRef.current);
            setTrigger((prev) => {
              if (!detected) return null;
              if (
                prev &&
                prev.query === detected.query &&
                prev.atOffset === detected.atOffset
              ) {
                return prev;
              }
              setHighlightIndex(0);
              return detected;
            });
          }
        }}
        onClick={() => {
          if (editorRef.current) {
            setTrigger(detectMentionTrigger(editorRef.current));
          }
        }}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        className="w-full bg-transparent border-none pl-1 text-white text-sm focus:outline-none min-w-0 overflow-y-auto leading-5 hide-scrollbar py-1 min-h-[28px] max-h-[120px] whitespace-pre-wrap break-words"
      />
    </div>
  );
});
