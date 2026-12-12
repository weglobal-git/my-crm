"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, Loader2, Plus, Tag as TagIcon, Trash2, X } from "lucide-react";
import {
  TRACKING_TAG_PRESET_COLORS,
  type TrackingTagDto,
} from "@/lib/plan/core/tracking-types";

interface TrackingTagPickerProps {
  availableTags: TrackingTagDto[];
  selectedTagIds: string[];
  onChangeSelected: (nextTagIds: string[]) => Promise<void> | void;
  onCreateTag: (name: string, color: string) => Promise<TrackingTagDto | null>;
  onDeleteTag?: (tagId: string) => Promise<void>;
  disabled?: boolean;
}

export const TrackingTagPicker = React.memo(function TrackingTagPicker({
  availableTags,
  selectedTagIds,
  onChangeSelected,
  onCreateTag,
  onDeleteTag,
  disabled = false,
}: TrackingTagPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState<string>(TRACKING_TAG_PRESET_COLORS[0]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setIsCreating(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [isOpen]);

  const selectedTags = availableTags.filter((t) => selectedTagIds.includes(t.id));

  const toggleTag = (tagId: string) => {
    const exists = selectedTagIds.includes(tagId);
    const next = exists
      ? selectedTagIds.filter((id) => id !== tagId)
      : [...selectedTagIds, tagId];
    void onChangeSelected(next);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const created = await onCreateTag(trimmed, newColor);
      if (created) {
        if (!selectedTagIds.includes(created.id)) {
          await onChangeSelected([...selectedTagIds, created.id]);
        }
        setNewName("");
        setIsCreating(false);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div ref={containerRef} className="relative flex flex-wrap items-center gap-1.5">
      {selectedTags.map((tag) => (
        <span
          key={tag.id}
          className="inline-flex items-center gap-1 h-6 px-2 rounded-full text-[10px] font-bold border"
          style={{
            backgroundColor: `${tag.color}22`,
            borderColor: `${tag.color}80`,
            color: tag.color,
          }}
        >
          <span className="truncate max-w-[110px]">{tag.name}</span>
          {!disabled && (
            <button
              type="button"
              onClick={() => toggleTag(tag.id)}
              className="hover:opacity-75 cursor-pointer"
              aria-label={`Remove ${tag.name} tag`}
            >
              <X className="w-2.5 h-2.5" />
            </button>
          )}
        </span>
      ))}

      <button
        type="button"
        disabled={disabled}
        onClick={() => setIsOpen((v) => !v)}
        className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full border border-[#4E4F50] bg-[#252728] text-[10px] font-semibold text-slate-300 hover:border-[#C7F33C] hover:text-[#C7F33C] transition-colors cursor-pointer disabled:opacity-50"
      >
        <TagIcon className="w-2.5 h-2.5" />
        <span>{selectedTags.length > 0 ? "+ Tag" : "Add Tags"}</span>
      </button>

      {isOpen && (
        <div className="absolute left-0 top-8 z-40 w-64 rounded-xl border border-[#4E4F50] bg-[#1C1C1D] p-2.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Reusable Tags
            </span>
            <button
              type="button"
              onClick={() => setIsCreating((v) => !v)}
              className="inline-flex items-center gap-1 text-[10px] font-bold text-[#C7F33C] hover:underline cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>{isCreating ? "Back" : "New Tag"}</span>
            </button>
          </div>

          {isCreating ? (
            <form onSubmit={handleCreate} className="space-y-2">
              <input
                type="text"
                autoFocus
                maxLength={40}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. OBM Dist, 3PL, China Booth"
                className="w-full rounded-lg bg-[#252728] border border-[#4E4F50] px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-[#C7F33C]"
              />
              <div className="flex flex-wrap gap-1.5">
                {TRACKING_TAG_PRESET_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setNewColor(c)}
                    className={`w-5 h-5 rounded-full border-2 cursor-pointer ${
                      newColor === c ? "border-white" : "border-transparent"
                    }`}
                    style={{ backgroundColor: c }}
                    aria-label={`Select color ${c}`}
                  />
                ))}
              </div>
              <button
                type="submit"
                disabled={!newName.trim() || isSubmitting}
                className="w-full h-7 rounded-full bg-[#C7F33C] hover:bg-[#b5dc35] text-black text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
              >
                {isSubmitting ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Check className="w-3 h-3" />
                )}
                <span>Create &amp; Apply</span>
              </button>
            </form>
          ) : (
            <div className="max-h-48 overflow-y-auto hide-scrollbar space-y-1 pr-0.5">
              {availableTags.length === 0 ? (
                <p className="text-[11px] text-slate-500 py-2 text-center">
                  No tags yet. Click &quot;New Tag&quot; to create one.
                </p>
              ) : (
                availableTags.map((tag) => {
                  const active = selectedTagIds.includes(tag.id);
                  return (
                    <div
                      key={tag.id}
                      className="flex items-center justify-between gap-1 rounded-lg hover:bg-[#252728] px-1.5 py-1"
                    >
                      <button
                        type="button"
                        onClick={() => toggleTag(tag.id)}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: tag.color }}
                        />
                        <span className="text-xs font-medium text-slate-200 truncate">
                          {tag.name}
                        </span>
                        <span className="text-[10px] text-slate-500 tabular-nums">
                          ({tag.usageCount})
                        </span>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        {active && <Check className="w-3.5 h-3.5 text-[#C7F33C]" />}
                        {onDeleteTag && (
                          <button
                            type="button"
                            onClick={() => void onDeleteTag(tag.id)}
                            className="p-0.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                            title="Delete tag permanently"
                            aria-label={`Delete ${tag.name}`}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
