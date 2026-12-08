'use client';

import React, { useState, useMemo } from 'react';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Pencil,
  Send,
  X,
  AlertTriangle,
  Copy,
  Mail,
  Phone,
  ListTodo,
  ThumbsUp,
  ThumbsDown,
} from 'lucide-react';
import {
  AI_CANCEL_REASON_OPTIONS,
  isExternalCustomerStep,
  type AgentActionPlanDTO,
  type AgentActionStepDTO,
  type AgentStepDecisionInput,
  type AiCancelReasonTag,
  type AiStepPayload,
} from '@/lib/ai-agent/types';

export interface DealAiActionPlanBannerProps {
  plan: AgentActionPlanDTO;
  isAiVirtualOwner?: boolean;
  canDecide: boolean;
  isSubmitting?: boolean;
  onApprove: (decisions: AgentStepDecisionInput[]) => Promise<void>;
  onCancel: (reasonTag?: AiCancelReasonTag, feedbackNote?: string) => Promise<void>;
  onSaveAdviceAsTodo?: () => Promise<void>;
  onMarkAdviceHelpful?: () => Promise<void>;
}

function getEditableTextKey(step: AgentActionStepDTO): {
  key: string;
  label: string;
  isDate?: boolean;
} | null {
  switch (step.actionType) {
    case 'LOG_ACTIVITY':
      return { key: 'summaryText', label: 'ข้อความ Activity Log' };
    case 'SET_DUE_DATE':
      return { key: 'dueDateIso', label: 'วันนัดหมาย (YYYY-MM-DD)', isDate: true };
    case 'CREATE_TODO':
      return { key: 'content', label: 'รายละเอียด To-Do' };
    case 'DRAFT_QUOTATION':
      return { key: 'rawOrderText', label: 'รายการสินค้าสำหรับใบเสนอราคา' };
    case 'SEND_EXTERNAL_REPLY':
      return { key: 'replyText', label: 'ข้อความตอบกลับลูกค้า' };
    default:
      return null;
  }
}

function getStepPreviewText(step: AgentActionStepDTO, payload: AiStepPayload): string {
  switch (step.actionType) {
    case 'LOG_ACTIVITY':
      return String(payload.summaryText || '');
    case 'SET_DUE_DATE': {
      const dateStr = String(payload.dueDateIso || '');
      const reason = String(payload.reason || '');
      return reason ? `${dateStr} · ${reason}` : dateStr;
    }
    case 'CREATE_TODO':
      return String(payload.content || '');
    case 'MOVE_STAGE': {
      const target = String(payload.targetStageName || '');
      const reason = String(payload.reason || '');
      return reason ? `ย้ายไป "${target}" (${reason})` : `ย้ายไป "${target}"`;
    }
    case 'DRAFT_QUOTATION':
      return String(payload.rawOrderText || '');
    case 'SEND_EXTERNAL_REPLY':
      return String(payload.replyText || '');
    default:
      return step.title;
  }
}

function getStepTypeBadge(step: AgentActionStepDTO): { label: string; isExternal: boolean } {
  if (isExternalCustomerStep(step.actionType)) {
    const ch = String(step.proposedPayload?.channel || '');
    if (ch === 'WHATSAPP_COEX') {
      return { label: 'WhatsApp · รอ Confirm', isExternal: true };
    }
    if (ch === 'LINE_GROUP') {
      return { label: 'LINE กลุ่ม · รอ Confirm', isExternal: true };
    }
    return { label: 'ส่งลูกค้า · รอ Confirm', isExternal: true };
  }
  switch (step.actionType) {
    case 'LOG_ACTIVITY':
      return { label: 'Activity', isExternal: false };
    case 'SET_DUE_DATE':
      return { label: 'Due Date', isExternal: false };
    case 'CREATE_TODO':
      return { label: 'To-Do', isExternal: false };
    case 'MOVE_STAGE':
      return { label: 'Stage', isExternal: false };
    case 'DRAFT_QUOTATION':
      return { label: 'Quotation', isExternal: false };
    default:
      return { label: 'CRM', isExternal: false };
  }
}

export function DealAiActionPlanBanner({
  plan,
  isAiVirtualOwner = false,
  canDecide,
  isSubmitting = false,
  onApprove,
  onCancel,
  onSaveAdviceAsTodo,
  onMarkAdviceHelpful,
}: DealAiActionPlanBannerProps) {
  const [selectedStepIds, setSelectedStepIds] = useState<Set<string>>(
    () => new Set(plan.steps.map((s) => s.id))
  );
  const [editedPayloads, setEditedPayloads] = useState<Record<string, AiStepPayload>>({});
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const [showSourcePreview, setShowSourcePreview] = useState(false);
  const [showCancelReasons, setShowCancelReasons] = useState(false);
  const [cancelFeedbackNote, setCancelFeedbackNote] = useState('');
  const [copiedStepId, setCopiedStepId] = useState<string | null>(null);
  const [markedHelpful, setMarkedHelpful] = useState(false);

  // Reset local step selections if a newer plan replaces this one
  const [prevPlanId, setPrevPlanId] = useState(plan.id);
  if (plan.id !== prevPlanId) {
    setPrevPlanId(plan.id);
    setSelectedStepIds(new Set(plan.steps.map((s) => s.id)));
    setEditedPayloads({});
    setEditingStepId(null);
    setShowCancelReasons(false);
    setMarkedHelpful(false);
  }

  const selectedCount = useMemo(() => {
    let count = 0;
    for (const s of plan.steps) {
      if (selectedStepIds.has(s.id)) count += 1;
    }
    return count;
  }, [plan.steps, selectedStepIds]);

  const toggleStep = (stepId: string) => {
    setSelectedStepIds((prev) => {
      const next = new Set(prev);
      if (next.has(stepId)) next.delete(stepId);
      else next.add(stepId);
      return next;
    });
  };

  const updateStepField = (step: AgentActionStepDTO, field: string, value: string) => {
    setEditedPayloads((prev) => {
      const base = prev[step.id] || { ...step.proposedPayload };
      return {
        ...prev,
        [step.id]: {
          ...base,
          [field]: value,
        },
      };
    });
  };

  const handleApproveClick = async () => {
    if (!canDecide || isSubmitting || selectedCount === 0) return;
    const decisions: AgentStepDecisionInput[] = plan.steps.map((s) => ({
      stepId: s.id,
      approved: selectedStepIds.has(s.id),
      ...(editedPayloads[s.id] ? { editedPayload: editedPayloads[s.id] } : {}),
    }));
    await onApprove(decisions);
  };

  const handleCopyReply = async (stepId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedStepId(stepId);
      setTimeout(() => setCopiedStepId(null), 1500);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div
      role="region"
      aria-label="AI Agent Action Plan"
      className="shrink-0 w-full rounded-2xl border border-rose-500/70 bg-[#252728] text-slate-100 overflow-hidden"
    >
      {/* Minimal Header — short label so user focuses on body content */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-[#3A3B3C] bg-[#1C1C1D]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
          <Bot className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="text-[11px] font-bold tracking-wider uppercase text-slate-200 truncate">
            AI SUGGESTION &amp; PLAN
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {plan.steps.length > 0 && (
            <span className="text-[11px] font-mono text-slate-400">
              {selectedCount}/{plan.steps.length}
            </span>
          )}
          {plan.sourcePreviews.length > 0 && (
            <button
              type="button"
              onClick={() => setShowSourcePreview((v) => !v)}
              className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
            >
              <span>ต้นฉบับ</span>
              {showSourcePreview ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Expandable Source Chat Provenance */}
      {showSourcePreview && plan.sourcePreviews.length > 0 && (
        <div className="px-3.5 py-2.5 border-b border-[#3A3B3C] bg-[#1C1C1D]/60 flex flex-col gap-1.5 max-h-36 overflow-y-auto custom-scrollbar">
          {plan.sourcePreviews.map((msg, idx) => (
            <div key={msg.id || idx} className="text-[11px] leading-relaxed">
              <span className="font-semibold text-slate-200">{msg.senderName}: </span>
              <span className="text-slate-400 whitespace-pre-wrap break-words">{msg.text}</span>
            </div>
          ))}
        </div>
      )}

      {/* Human Advice Section (Clean Focus — zero redundant sub-headers) */}
      {plan.humanAdvice && (
        <div className="px-3.5 py-3 bg-[#252728] border-b border-[#3A3B3C] flex flex-col gap-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="text-xs font-semibold text-slate-100 leading-relaxed min-w-0 flex-1 basis-[200px]">
              {plan.humanAdvice.recommendedAction}
            </p>
            {plan.humanAdvice.contactRef && (
              <span className="px-2 py-0.5 rounded-lg bg-[#3A3B3C] border border-[#4E4F50] text-[11px] font-mono font-medium text-slate-200 inline-flex items-center gap-1.5 max-w-full break-all">
                {plan.humanAdvice.contactRef.includes('@') ? (
                  <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                ) : (
                  <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                )}
                <span className="break-all">{plan.humanAdvice.contactRef}</span>
              </span>
            )}
          </div>
          {plan.humanAdvice.talkingPoints.length > 0 && (
            <ol className="flex flex-col gap-1.5 pl-0.5">
              {plan.humanAdvice.talkingPoints.map((pt, idx) => (
                <li
                  key={idx}
                  className="text-xs text-slate-300 leading-relaxed flex items-start gap-2"
                >
                  <span className="text-[11px] font-mono text-slate-500 mt-0.5 shrink-0">
                    {idx + 1}.
                  </span>
                  <span>{pt}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      {/* Ordered Steps List (Only real AI executable Actions) */}
      {plan.steps.length > 0 && (
      <div className="p-3 flex flex-col gap-2 max-h-72 overflow-y-auto custom-scrollbar">
        {plan.steps.map((step) => {
          const isChecked = selectedStepIds.has(step.id);
          const currentPayload = editedPayloads[step.id] || step.proposedPayload;
          const isEditing = editingStepId === step.id;
          const editableMeta = getEditableTextKey(step);
          const badge = getStepTypeBadge(step);
          const previewText = getStepPreviewText(step, currentPayload);
          const wasEdited = Boolean(
            editedPayloads[step.id] &&
              JSON.stringify(editedPayloads[step.id]) !== JSON.stringify(step.proposedPayload)
          );

          return (
            <div
              key={step.id}
              className={`rounded-xl border px-3 py-2.5 transition-colors ${
                !isChecked
                  ? 'border-[#3A3B3C]/60 bg-[#1C1C1D]/40 opacity-50'
                  : 'border-[#4E4F50] bg-[#3A3B3C]/70'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {/* Step Checkbox (CRM native primary accent) */}
                <button
                  type="button"
                  disabled={!canDecide || isSubmitting}
                  onClick={() => toggleStep(step.id)}
                  aria-label={`Toggle Step ${step.stepOrder}`}
                  className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
                    isChecked
                      ? 'bg-[#C7F33C] border-[#C7F33C] text-black'
                      : 'border-[#4E4F50] bg-transparent text-transparent hover:border-slate-300'
                  }`}
                >
                  <Check className="w-3 h-3 stroke-[2.5]" />
                </button>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      <span className="text-[11px] font-semibold text-slate-400 shrink-0">
                        Step {step.stepOrder}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 border ${
                          badge.isExternal
                            ? 'bg-[#252728] text-slate-100 border-rose-500/50'
                            : 'bg-[#252728] text-slate-300 border-[#4E4F50]'
                        }`}
                      >
                        {badge.label}
                      </span>
                      {wasEdited && (
                        <span className="text-[10px] text-slate-400 font-medium">
                          · แก้ไขแล้ว
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {badge.isExternal && previewText && (
                        <button
                          type="button"
                          onClick={() => void handleCopyReply(step.id, previewText)}
                          title="Copy drafted reply"
                          className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#4E4F50] transition-colors cursor-pointer"
                        >
                          {copiedStepId === step.id ? (
                            <Check className="w-3 h-3 text-[#C7F33C]" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      )}
                      {canDecide && editableMeta && (
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => setEditingStepId(isEditing ? null : step.id)}
                          title={isEditing ? 'เสร็จสิ้นการแก้ไข' : 'แก้ไขก่อนอนุมัติ'}
                          className={`p-1 rounded-lg transition-colors cursor-pointer ${
                            isEditing
                              ? 'text-[#C7F33C] bg-[#252728]'
                              : 'text-slate-400 hover:text-slate-100 hover:bg-[#4E4F50]'
                          }`}
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Preview or Inline Editor */}
                  {isEditing && editableMeta ? (
                    <div className="mt-2 flex flex-col gap-1.5">
                      {editableMeta.isDate ? (
                        <>
                          <input
                            type="date"
                            value={String(currentPayload.dueDateIso || '')}
                            onChange={(e) => updateStepField(step, 'dueDateIso', e.target.value)}
                            className="bg-[#252728] border border-[#4E4F50] rounded-lg px-2.5 py-1 text-xs text-slate-100 focus:outline-none focus:border-[#C7F33C] w-44"
                          />
                          <input
                            type="text"
                            value={String(currentPayload.reason || '')}
                            onChange={(e) => updateStepField(step, 'reason', e.target.value)}
                            placeholder="เหตุผล..."
                            className="w-full bg-[#252728] border border-[#4E4F50] rounded-lg px-2.5 py-1 text-xs text-slate-100 focus:outline-none focus:border-[#C7F33C]"
                          />
                        </>
                      ) : (
                        <textarea
                          rows={2}
                          value={String(currentPayload[editableMeta.key] || '')}
                          onChange={(e) =>
                            updateStepField(step, editableMeta.key, e.target.value)
                          }
                          className="w-full bg-[#252728] border border-[#4E4F50] rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-[#C7F33C] resize-y leading-relaxed"
                        />
                      )}
                    </div>
                  ) : (
                    <p className="mt-1.5 text-xs text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                      {badge.isExternal && (
                        <Send className="w-3 h-3 inline-block mr-1.5 text-slate-400 -mt-0.5" />
                      )}
                      {previewText}
                    </p>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      )}

      {/* Optional 1-click Cancel Reason + Direct Teach Bar (for Self-Learning) */}
      {showCancelReasons && canDecide && (
        <div className="px-3.5 py-2.5 border-t border-[#3A3B3C] bg-[#1C1C1D] flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] text-slate-400">เหตุผล:</span>
              {AI_CANCEL_REASON_OPTIONS.map((opt) => (
                <button
                  key={opt.tag}
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void onCancel(opt.tag, cancelFeedbackNote.trim() || undefined)}
                  className="px-2.5 py-0.5 rounded-full text-[11px] bg-[#252728] border border-[#4E4F50] text-slate-300 hover:border-slate-200 hover:text-white transition-colors cursor-pointer"
                >
                  {opt.label}
                </button>
              ))}
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void onCancel('OTHER', cancelFeedbackNote.trim() || undefined)}
                className="px-2 py-0.5 rounded-full text-[11px] text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                ยกเลิกเลย
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowCancelReasons(false)}
              className="p-0.5 text-slate-500 hover:text-slate-300 cursor-pointer"
              aria-label="Close cancel options"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={cancelFeedbackNote}
              onChange={(e) => setCancelFeedbackNote(e.target.value)}
              placeholder="สอน AI เพิ่มเติม (ไม่บังคับ) เช่น 'งาน General Tasks ห้ามย้าย Stage'..."
              className="flex-1 bg-[#252728] border border-[#3A3B3C] rounded-lg px-2.5 py-1.5 text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C]"
            />
            {cancelFeedbackNote.trim() && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void onCancel('UNNECESSARY_STEP', cancelFeedbackNote.trim())}
                className="px-3 py-1.5 rounded-lg bg-[#C7F33C] hover:bg-[#b0d635] text-black text-[11px] font-bold shrink-0 cursor-pointer"
              >
                สอน & ยกเลิก
              </button>
            )}
          </div>
        </div>
      )}

      {/* Clean Minimal Footer */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-t border-[#3A3B3C] bg-[#1C1C1D]/70 flex-wrap">
        {isAiVirtualOwner ? (
          <div className="text-[11px] text-slate-300 min-w-0 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-slate-300 shrink-0" />
            <span className="truncate">กด Approve เพื่อรับเป็นเจ้าของการ์ด</span>
          </div>
        ) : canDecide && plan.steps.length === 0 ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={isSubmitting || markedHelpful}
              onClick={async () => {
                setMarkedHelpful(true);
                await onMarkAdviceHelpful?.();
              }}
              title="แนะนำดีมาก (+2 ให้ AI เรียนรู้)"
              className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer disabled:cursor-default ${
                markedHelpful
                  ? 'text-[#C7F33C] bg-[#3A3B3C]'
                  : 'text-slate-500 hover:text-slate-100 hover:bg-[#3A3B3C]'
              }`}
            >
              <ThumbsUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => setShowCancelReasons((v) => !v)}
              title="ไม่ตรงจุด (-2 สอน AI ให้ปรับปรุง)"
              className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                showCancelReasons
                  ? 'text-slate-100 bg-[#3A3B3C]'
                  : 'text-slate-500 hover:text-slate-100 hover:bg-[#3A3B3C]'
              }`}
            >
              <ThumbsDown className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <div />
        )}

        {canDecide && (
          <div className="flex items-center gap-2 shrink-0 ml-auto">
            {plan.steps.length > 0 ? (
              <>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => {
                    if (showCancelReasons) {
                      void onCancel('OTHER', cancelFeedbackNote.trim() || undefined);
                    } else {
                      setShowCancelReasons(true);
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl text-xs font-medium text-slate-300 hover:text-white hover:bg-[#3A3B3C] border border-[#4E4F50] transition-colors cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSubmitting || selectedCount === 0}
                  onClick={() => void handleApproveClick()}
                  className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-[#C7F33C] hover:bg-[#b0d635] text-black transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>Approve ({selectedCount})</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void onCancel('OTHER')}
                  className="px-3 py-1.5 rounded-xl text-xs font-medium text-slate-300 hover:text-white hover:bg-[#3A3B3C] border border-[#4E4F50] transition-colors cursor-pointer disabled:opacity-50"
                >
                  ปิด
                </button>
                {plan.humanAdvice && onSaveAdviceAsTodo && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void onSaveAdviceAsTodo()}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-[#C7F33C] hover:bg-[#b0d635] text-black transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isSubmitting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ListTodo className="w-3.5 h-3.5" />
                    )}
                    <span>บันทึกเป็น To-Do</span>
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
