"use client";

import React, { useImperativeHandle, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import type {
  PitchBlockCategory,
  PitchParagraphBlock,
} from "@/lib/plan/core/pitch-blocks";

const TOKEN_HINTS = [
  { label: "{{country}}", value: "{{country}}" },
  { label: "{{companyName}}", value: "{{companyName}}" },
  { label: "{{productCategories}}", value: "{{productCategories}}" },
  { label: "{{dutyAdvantage}}", value: "{{dutyAdvantage}}" },
  { label: "{{retailers}}", value: "{{retailers}}" },
] as const;

export interface PitchBlocksManagerHandle {
  savePendingDraft: () => Promise<{ ok: boolean; newlyAddedId?: string }>;
}

interface PitchBlocksManagerPanelProps {
  ref?: React.Ref<PitchBlocksManagerHandle>;
  blocks: PitchParagraphBlock[];
  initialAddMode?: boolean;
  isSaving: boolean;
  saveError: string | null;
  onSaveBlocks: (
    next: PitchParagraphBlock[],
    options?: {
      resetToDefaults?: boolean;
      newlyAddedId?: string;
      editedBlockId?: string;
    }
  ) => Promise<boolean>;
}

export const PitchBlocksManagerPanel = React.memo(
  function PitchBlocksManagerPanel({
    ref,
    blocks,
    initialAddMode = false,
    isSaving,
    saveError,
    onSaveBlocks,
  }: PitchBlocksManagerPanelProps) {
    const [editingBlockId, setEditingBlockId] = useState<string | null>(
      initialAddMode ? "__NEW__" : null
    );
    const [draftTitle, setDraftTitle] = useState("");
    const [draftCategory, setDraftCategory] = useState<PitchBlockCategory>("BODY");
    const [draftBody, setDraftBody] = useState("");
    const [draftDefaultOn, setDraftDefaultOn] = useState(true);
    const [localError, setLocalError] = useState<string | null>(null);

    const startAdd = () => {
      setEditingBlockId("__NEW__");
      setDraftTitle("");
      setDraftCategory("BODY");
      setDraftBody("");
      setDraftDefaultOn(true);
      setLocalError(null);
    };

    const startEdit = (block: PitchParagraphBlock) => {
      setEditingBlockId(block.id);
      setDraftTitle(block.title);
      setDraftCategory(block.category);
      setDraftBody(block.body);
      setDraftDefaultOn(block.enabledByDefault);
      setLocalError(null);
    };

    const handleSaveDraft = async (): Promise<{ ok: boolean; newlyAddedId?: string }> => {
      const title = draftTitle.trim();
      const body = draftBody.trim();
      if (!title || !body) {
        setLocalError("Title and paragraph text are required.");
        return { ok: false };
      }
      setLocalError(null);

      let next: PitchParagraphBlock[];
      let newlyAddedId: string | undefined;
      let editedBlockId: string | undefined;
      if (editingBlockId && editingBlockId !== "__NEW__") {
        editedBlockId = editingBlockId;
        next = blocks.map((b) =>
          b.id === editingBlockId
            ? {
                ...b,
                title,
                category: draftCategory,
                body,
                bodyTh: b.body.trim() === body ? b.bodyTh : undefined,
                enabledByDefault: draftDefaultOn,
              }
            : b
        );
      } else {
        newlyAddedId = `custom_${Date.now().toString(36)}`;
        next = [
          ...blocks,
          {
            id: newlyAddedId,
            title,
            category: draftCategory,
            body,
            enabledByDefault: draftDefaultOn,
          },
        ];
      }

      const ok = await onSaveBlocks(next, { newlyAddedId, editedBlockId });
      if (ok) setEditingBlockId(null);
      return { ok, newlyAddedId };
    };

    useImperativeHandle(ref, () => ({
      savePendingDraft: async () => {
        if (!editingBlockId) return { ok: true };
        const title = draftTitle.trim();
        const body = draftBody.trim();
        if (!title && !body) {
          setEditingBlockId(null);
          return { ok: true };
        }
        return handleSaveDraft();
      },
    }));

    const handleMove = async (index: number, delta: -1 | 1) => {
      const target = index + delta;
      if (target < 0 || target >= blocks.length) return;
      const next = [...blocks];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      await onSaveBlocks(next);
    };

    const handleDelete = async (id: string) => {
      if (blocks.length <= 1) return;
      const ok = await onSaveBlocks(blocks.filter((b) => b.id !== id));
      if (ok && editingBlockId === id) setEditingBlockId(null);
    };

    const handleReset = async () => {
      const ok = await onSaveBlocks([], { resetToDefaults: true });
      if (ok) setEditingBlockId(null);
    };

    const errMessage = localError || saveError;

    return (
      <div className="pt-2.5 pb-2 border-t border-b border-[#3A3B3C]/60 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-300">
            Shared SB Paragraph Patterns ({blocks.length})
          </span>
          <div className="flex items-center gap-2.5 text-[10.5px]">
            <button
              type="button"
              disabled={isSaving}
              onClick={startAdd}
              className="inline-flex items-center gap-1 text-[#C7F33C] font-medium hover:underline cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>New Block</span>
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void handleReset()}
              className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200 cursor-pointer"
              title="Restore default SB Interlab paragraphs"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {editingBlockId && (
          <div className="p-2.5 rounded-lg bg-[#1C1C1D] space-y-2 text-[11.5px]">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-300">
                {editingBlockId === "__NEW__" ? "New Paragraph Block" : "Edit Block"}
              </span>
              <button
                type="button"
                onClick={() => setEditingBlockId(null)}
                className="text-slate-500 hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="Label (e.g. Packaging Showroom)"
                className="sm:col-span-2 px-2.5 py-1.5 rounded bg-[#252728] text-slate-100 placeholder-slate-500 outline-none"
              />
              <select
                value={draftCategory}
                onChange={(e) => setDraftCategory(e.target.value as PitchBlockCategory)}
                className="px-2 py-1.5 rounded bg-[#252728] text-slate-200 outline-none"
              >
                <option value="BODY">Body</option>
                <option value="CTA">CTA</option>
                <option value="SIGNATURE">Signature</option>
              </select>
            </div>

            <textarea
              rows={3}
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              placeholder="Write talking points or standard paragraph text..."
              className="w-full px-2.5 py-1.5 rounded bg-[#252728] text-slate-100 placeholder-slate-500 outline-none resize-none leading-relaxed"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
              <div className="flex flex-wrap items-center gap-1.5 text-slate-500">
                <span>Insert:</span>
                {TOKEN_HINTS.map((t) => (
                  <button
                    key={t.value}
                    type="button"
                    onClick={() =>
                      setDraftBody((prev) => `${prev}${prev ? " " : ""}${t.value}`)
                    }
                    className="px-1.5 py-0.5 rounded bg-[#252728] text-slate-300 hover:text-[#C7F33C] cursor-pointer"
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftDefaultOn}
                  onChange={(e) => setDraftDefaultOn(e.target.checked)}
                  className="accent-[#C7F33C]"
                />
                <span>Default ON</span>
              </label>
            </div>

            {errMessage && <p className="text-[11px] text-rose-300">{errMessage}</p>}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingBlockId(null)}
                className="px-2.5 py-1 rounded text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleSaveDraft()}
                className="inline-flex items-center gap-1 px-3 py-1 rounded bg-[#C7F33C] text-black font-semibold cursor-pointer disabled:opacity-50"
              >
                {isSaving && <Loader2 className="w-3 h-3 animate-spin" />}
                <span>Save Block</span>
              </button>
            </div>
          </div>
        )}

        <div className="space-y-1">
          {blocks.map((block, idx) => (
            <div
              key={block.id}
              className="flex items-start justify-between gap-2 py-1.5 border-b border-[#3A3B3C]/30 last:border-b-0 text-[11px]"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="font-medium text-slate-200 truncate">
                    {block.title}
                  </span>
                  <span className="text-[9.5px] uppercase text-slate-500">
                    {block.category}
                  </span>
                </div>
                <p className="text-slate-500 line-clamp-1 mt-0.5">{block.body}</p>
              </div>

              <div className="flex items-center gap-1 shrink-0 text-slate-500">
                <button
                  type="button"
                  disabled={idx === 0 || isSaving}
                  onClick={() => void handleMove(idx, -1)}
                  className="p-1 hover:text-slate-200 disabled:opacity-30 cursor-pointer"
                  aria-label="Move block up"
                >
                  <ArrowUp className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  disabled={idx === blocks.length - 1 || isSaving}
                  onClick={() => void handleMove(idx, 1)}
                  className="p-1 hover:text-slate-200 disabled:opacity-30 cursor-pointer"
                  aria-label="Move block down"
                >
                  <ArrowDown className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => startEdit(block)}
                  className="p-1 hover:text-[#C7F33C] cursor-pointer"
                  aria-label="Edit block"
                >
                  <Pencil className="w-3 h-3" />
                </button>
                {blocks.length > 1 && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => void handleDelete(block.id)}
                    className="p-1 hover:text-rose-300 cursor-pointer"
                    aria-label="Delete block"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }
);
