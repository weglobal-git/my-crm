'use client';

import React, { useState } from 'react';
import useSWR from 'swr';
import { ModalShell } from '@/components/ui/overlays';
import {
  Check,
  Loader2,
  Lock,
  Pin,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  createAgentLearningRule,
  deleteAgentLearningRule,
  reviewProposedAgentLearningRule,
  runAgentMemoryConsolidation,
  updateAgentLearningRuleFlags,
} from '@/lib/actions/ai-agent';
import { fetchAgentLearningRulesGet } from '@/lib/pipeline-drawer-fetchers';
import type {
  AgentLearningRuleDTO,
  AiLearningRuleCategory,
} from '@/lib/ai-agent/types';
import { useDialog } from '@/providers/DialogProvider';
import { FlatSelect } from '@/components/ui/FormControls';
import { GeminiIcon } from '@/components/ui/GeminiIcon';

export interface DealAiMemoryContentProps {
  companyId?: string | null;
  companyName?: string | null;
  isAdmin: boolean;
  canManageRules: boolean;
  onClose?: () => void;
  embedded?: boolean;
}

export interface DealAiMemoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  companyId?: string | null;
  companyName?: string | null;
  isAdmin: boolean;
  canManageRules: boolean;
}

const CATEGORY_OPTIONS: Array<{ value: AiLearningRuleCategory; label: string }> = [
  { value: 'REPLY_STYLE', label: 'Reply Style' },
  { value: 'ACTIVITY_SUMMARY', label: 'Activity Summary' },
  { value: 'STAGE_RULE', label: 'Stage Transition' },
  { value: 'DUE_DATE_RULE', label: 'Due Date Rule' },
  { value: 'TODO_RULE', label: 'To-Do Rule' },
  { value: 'QUOTATION_RULE', label: 'Quotation Rule' },
  { value: 'ROUTING_RULE', label: 'Deal Routing' },
  { value: 'RISK_RULE', label: 'Risk Detection' },
];

export function DealAiMemoryContent({
  companyId,
  companyName,
  isAdmin,
  canManageRules,
  onClose,
  embedded = false,
}: DealAiMemoryContentProps) {
  const { toast } = useDialog();
  const [search, setSearch] = useState('');
  const [scopeFilter, setScopeFilter] = useState<'ALL' | 'COMPANY' | 'GLOBAL'>('ALL');
  const [isAdding, setIsAdding] = useState(false);
  const [newScope, setNewScope] = useState<'GLOBAL' | 'COMPANY'>(
    companyId ? 'COMPANY' : 'GLOBAL'
  );
  const [newCategory, setNewCategory] = useState<AiLearningRuleCategory>('REPLY_STYLE');
  const [newInstruction, setNewInstruction] = useState('');
  const [isSavingNew, setIsSavingNew] = useState(false);
  const [isConsolidating, setIsConsolidating] = useState(false);
  const [busyRuleId, setBusyRuleId] = useState<string | null>(null);

  const { data: rules = [], isLoading, mutate } = useSWR<AgentLearningRuleDTO[]>(
    ['ai-agent-memory', companyId || 'ALL'],
    () => fetchAgentLearningRulesGet(companyId || undefined),
    { revalidateOnFocus: false }
  );

  const filteredRules = rules.filter((r) => {
    if (scopeFilter === 'GLOBAL' && r.scopeKey !== 'GLOBAL') return false;
    if (scopeFilter === 'COMPANY' && !r.scopeKey.startsWith('COMPANY:')) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        r.instructionText.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        (r.companyName || '').toLowerCase().includes(q) ||
        (r.sourceSummary || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const proposedRules = filteredRules.filter((r) => r.status === 'PROPOSED');
  const activeRules = filteredRules.filter((r) => r.status === 'ACTIVE');

  const handleCreateRule = async () => {
    if (!newInstruction.trim() || isSavingNew) return;
    setIsSavingNew(true);
    try {
      await createAgentLearningRule({
        scope: newScope,
        companyId: newScope === 'COMPANY' ? companyId : null,
        category: newCategory,
        instructionText: newInstruction.trim(),
        isPinned: true,
      });
      setNewInstruction('');
      setIsAdding(false);
      await mutate();
      toast({ title: 'Playbook rule saved', type: 'success' });
    } catch (err) {
      toast({
        title: 'Failed to save rule',
        description: err instanceof Error ? err.message : 'Unexpected error',
        type: 'error',
      });
    } finally {
      setIsSavingNew(false);
    }
  };

  const handleConsolidateNow = async () => {
    if (!canManageRules || isConsolidating) return;
    setIsConsolidating(true);
    try {
      const res = await runAgentMemoryConsolidation({
        companyId: companyId || undefined,
        force: true,
      });
      if (!res.success || !res.data) {
        toast({
          title: 'Memory sync failed',
          description: res.error || 'Unexpected error',
          type: 'error',
        });
        return;
      }
      const d = res.data;
      await mutate();
      if (d.skippedReason === 'NO_NEW_SIGNALS') {
        toast({
          title: 'Memory is up to date',
          description: 'No new edits or feedback signals to consolidate yet.',
          type: 'info',
        });
      } else {
        toast({
          title: 'AI Memory consolidated',
          description: `Reviewed ${d.inspectedStepCount + d.inspectedPlanCount} items · Proposed ${d.proposedCount} · Reinforced ${d.reinforcedCount}`,
          type: 'success',
        });
      }
    } catch (err) {
      toast({
        title: 'Memory sync failed',
        description: err instanceof Error ? err.message : 'Unexpected error',
        type: 'error',
      });
    } finally {
      setIsConsolidating(false);
    }
  };

  const handleReviewProposed = async (
    rule: AgentLearningRuleDTO,
    decision: 'APPROVE' | 'DISMISS'
  ) => {
    if (!canManageRules || busyRuleId) return;
    setBusyRuleId(rule.id);
    try {
      const res = await reviewProposedAgentLearningRule({
        ruleId: rule.id,
        decision,
      });
      if (!res.success) {
        toast({
          title: 'Action failed',
          description: res.error || 'Unexpected error',
          type: 'error',
        });
        return;
      }
      await mutate();
      toast({
        title:
          decision === 'APPROVE'
            ? res.supersededRuleId
              ? 'Rule approved & previous rule replaced'
              : 'Rule approved into Playbook'
            : 'Proposed rule dismissed',
        type: 'success',
      });
    } catch (err) {
      toast({
        title: 'Action failed',
        description: err instanceof Error ? err.message : 'Unexpected error',
        type: 'error',
      });
    } finally {
      setBusyRuleId(null);
    }
  };

  const handleTogglePin = async (rule: AgentLearningRuleDTO) => {
    if (!canManageRules || busyRuleId) return;
    setBusyRuleId(rule.id);
    try {
      await updateAgentLearningRuleFlags(rule.id, { isPinned: !rule.isPinned });
      await mutate();
    } catch (err) {
      toast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Unexpected error',
        type: 'error',
      });
    } finally {
      setBusyRuleId(null);
    }
  };

  const handleToggleAutoExecute = async (rule: AgentLearningRuleDTO) => {
    if (!isAdmin || busyRuleId) return;
    setBusyRuleId(rule.id);
    try {
      await updateAgentLearningRuleFlags(rule.id, {
        autoExecuteEnabled: !rule.autoExecuteEnabled,
      });
      await mutate();
      toast({
        title: !rule.autoExecuteEnabled ? 'Auto-Execute enabled' : 'Auto-Execute disabled',
        type: 'success',
      });
    } catch (err) {
      toast({
        title: 'Cannot enable Auto-Execute',
        description: err instanceof Error ? err.message : 'Safety threshold not met yet.',
        type: 'error',
      });
    } finally {
      setBusyRuleId(null);
    }
  };

  const handleDelete = async (ruleId: string) => {
    if (!canManageRules || busyRuleId) return;
    setBusyRuleId(ruleId);
    try {
      await deleteAgentLearningRule(ruleId);
      await mutate();
    } catch (err) {
      toast({
        title: 'Failed to delete rule',
        description: err instanceof Error ? err.message : 'Unexpected error',
        type: 'error',
      });
    } finally {
      setBusyRuleId(null);
    }
  };

  return (
    <div
      className={
        embedded
          ? 'w-full flex flex-col gap-2.5'
          : 'w-full max-w-2xl max-h-[85vh] rounded-2xl bg-[#252728] border border-[#3A3B3C] flex flex-col overflow-hidden'
      }
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header / Section Bar */}
      {embedded ? (
        <div className="flex items-center justify-between gap-2 pl-1">
          <div className="flex items-center gap-2 min-w-0">
            <label className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider truncate">
              AI Playbook &amp; Memory
            </label>
            {rules.length > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-[#1E1F20] border border-[#3A3B3C] text-[10px] font-semibold text-slate-300 tabular-nums">
                {rules.length}
              </span>
            )}
          </div>
          {canManageRules && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isConsolidating}
                onClick={() => void handleConsolidateNow()}
                title="Analyze recent edits and consolidate conflicting rules"
                className="text-[11px] font-medium text-slate-400 hover:text-slate-100 inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
              >
                {isConsolidating ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <RefreshCw className="w-3 h-3" />
                )}
                <span>Sync</span>
              </button>
              <button
                type="button"
                onClick={() => setIsAdding((v) => !v)}
                className="text-[11px] font-semibold text-slate-300 hover:text-[#C7F33C] inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                {isAdding ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                <span>{isAdding ? 'Close' : 'Add'}</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#3A3B3C]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-xl bg-[#1C1C1D] border border-[#4E4F50] flex items-center justify-center text-slate-200 shrink-0">
              <GeminiIcon thinking={isConsolidating} className="w-4 h-4 text-[#8AB4F8]" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-slate-100 truncate">
                AI Playbook &amp; Memory
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                Global &amp; Account Rules · Dynamic Few-Shot
                {companyName ? ` · ${companyName}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {canManageRules && (
              <>
                <button
                  type="button"
                  disabled={isConsolidating}
                  onClick={() => void handleConsolidateNow()}
                  title="Analyze recent edits and consolidate conflicting rules"
                  className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[#1C1C1D] hover:bg-[#3A3B3C] border border-[#4E4F50] text-slate-200 flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                >
                  {isConsolidating ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3 h-3" />
                  )}
                  <span>Sync</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsAdding((v) => !v)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[#3A3B3C] hover:bg-[#4E4F50] text-slate-100 flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Rule</span>
                </button>
              </>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#3A3B3C] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}

      <div
        className={
          embedded
            ? 'rounded-xl bg-[#1E1F20] border border-[#3A3B3C] overflow-hidden flex flex-col'
            : 'flex-1 flex flex-col overflow-hidden'
        }
      >
        {/* Add Manual Rule Form */}
        {isAdding && canManageRules && (
          <div className="p-3.5 border-b border-[#3A3B3C] bg-[#18191B] flex flex-col gap-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <FlatSelect
                compact
                value={newScope}
                onChange={(val) => setNewScope(val as 'GLOBAL' | 'COMPANY')}
                ariaLabel="Rule scope"
                options={[
                  { value: 'GLOBAL', label: 'Global (All accounts)' },
                  ...(companyId
                    ? [{ value: 'COMPANY', label: `Account: ${companyName || 'Company'}` }]
                    : []),
                ]}
              />
              <FlatSelect
                compact
                value={newCategory}
                onChange={(val) => setNewCategory(val as AiLearningRuleCategory)}
                ariaLabel="Rule category"
                options={CATEGORY_OPTIONS}
              />
            </div>
            <textarea
              rows={2}
              value={newInstruction}
              onChange={(e) => setNewInstruction(e.target.value)}
              placeholder="e.g. Always quote in USD FOB Bangkok and reply in concise polite English."
              className="w-full bg-[#252728] border border-[#4E4F50] rounded-xl px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C] resize-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsAdding(false)}
                className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSavingNew || !newInstruction.trim()}
                onClick={() => void handleCreateRule()}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#C7F33C] hover:bg-[#b0d635] text-black flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                {isSavingNew && <Loader2 className="w-3 h-3 animate-spin" />}
                <span>Save Rule</span>
              </button>
            </div>
          </div>
        )}

        {/* Filter & Search Bar */}
        <div className="px-3.5 py-2.5 border-b border-[#3A3B3C] flex items-center gap-2 flex-wrap">
          <div className="relative flex-1 min-w-[140px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search AI memory rules..."
              className="w-full bg-[#252728] border border-[#3A3B3C] rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#C7F33C]"
            />
          </div>
          <div className="flex items-center gap-0.5 bg-[#141516] p-0.5 rounded-lg text-xs">
            {(['ALL', 'COMPANY', 'GLOBAL'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setScopeFilter(s)}
                className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                  scopeFilter === s
                    ? 'bg-[#3A3B3C] text-[#C7F33C]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {s === 'ALL' ? 'All' : s === 'COMPANY' ? 'Account' : 'Global'}
              </button>
            ))}
          </div>
        </div>

        {/* Rules List */}
        <div
          className={
            embedded
              ? 'p-3.5 flex flex-col gap-3'
              : 'flex-1 overflow-y-auto p-4 flex flex-col gap-3 custom-scrollbar'
          }
        >
          {isLoading ? (
            <div className="py-8 flex items-center justify-center text-slate-400 gap-2 text-xs">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading AI memory...</span>
            </div>
          ) : proposedRules.length === 0 && activeRules.length === 0 ? (
            <div className="py-6 px-2 text-center text-xs text-slate-400 leading-relaxed">
              No saved playbook rules yet. Whenever your team approves or edits an AI draft, style preferences are learned automatically and proposed here for review.
            </div>
          ) : (
            <>
              {/* Pending Review Queue (PROPOSED by Consolidator or Sales) */}
              {proposedRules.length > 0 && (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold tracking-wide uppercase text-slate-300">
                      Pending Review ({proposedRules.length})
                    </span>
                  </div>
                  {proposedRules.map((rule) => {
                    const isBusy = busyRuleId === rule.id;
                    return (
                      <div
                        key={rule.id}
                        className="rounded-xl bg-[#252728] border border-[#4E4F50] p-3 flex flex-col gap-2"
                      >
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#3A3B3C] text-slate-100">
                            PROPOSED
                          </span>
                          <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] text-slate-300">
                            {rule.scopeKey === 'GLOBAL'
                              ? 'GLOBAL'
                              : rule.companyName || rule.scopeKey}
                          </span>
                          <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] text-slate-400">
                            {rule.category}
                          </span>
                        </div>

                        <p className="text-xs text-slate-100 leading-relaxed whitespace-pre-wrap">
                          {rule.instructionText}
                        </p>

                        {rule.supersedesRuleText && (
                          <div className="text-[11px] text-slate-400 bg-[#1C1C1D] rounded-lg px-2.5 py-1.5 border border-[#3A3B3C]">
                            <span className="text-slate-300 font-medium mr-1">Replaces:</span>
                            <span className="line-through text-slate-500">
                              {rule.supersedesRuleText}
                            </span>
                          </div>
                        )}

                        {rule.sourceSummary && (
                          <p className="text-[11px] text-slate-400">{rule.sourceSummary}</p>
                        )}

                        {canManageRules && (
                          <div className="flex items-center justify-end gap-2 pt-1.5 border-t border-[#3A3B3C]/60">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleReviewProposed(rule, 'DISMISS')}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-medium text-slate-300 bg-[#1E1F20] hover:bg-[#3A3B3C] border border-[#4E4F50] cursor-pointer disabled:opacity-50"
                            >
                              Dismiss
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleReviewProposed(rule, 'APPROVE')}
                              className="px-3 py-1 rounded-lg text-[11px] font-semibold bg-[#C7F33C] hover:bg-[#b0d635] text-black flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Check className="w-3 h-3" />
                              )}
                              <span>
                                {rule.supersedesRuleId ? 'Approve & Replace' : 'Approve Rule'}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Active Playbook Rules */}
              {activeRules.length > 0 && (
                <div className="flex flex-col gap-2">
                  {proposedRules.length > 0 && (
                    <span className="text-[11px] font-semibold tracking-wide uppercase text-slate-400 pt-1">
                      Active Playbook ({activeRules.length})
                    </span>
                  )}
                  {activeRules.map((rule) => {
                    const isReplyLocked = rule.category === 'REPLY_STYLE';
                    const isBusy = busyRuleId === rule.id;
                    return (
                      <div
                        key={rule.id}
                        className="rounded-xl bg-[#252728] border border-[#3A3B3C] p-3 flex flex-col gap-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#3A3B3C] text-slate-200">
                              {rule.scopeKey === 'GLOBAL'
                                ? 'GLOBAL'
                                : rule.companyName || rule.scopeKey}
                            </span>
                            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#1C1C1D] border border-[#3A3B3C] text-slate-300">
                              {rule.category}
                            </span>
                            <span className="text-[11px] font-mono text-slate-400">
                              ✓{rule.approveCount} · ✎{rule.editCount} · ✕{rule.rejectCount} (
                              {rule.approvalRatePct}%)
                            </span>
                          </div>

                          {canManageRules && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleTogglePin(rule)}
                                title={rule.isPinned ? 'Unpin rule' : 'Pin rule (always apply)'}
                                className={`p-1 rounded-lg transition-colors cursor-pointer ${
                                  rule.isPinned
                                    ? 'text-[#C7F33C] bg-[#1C1C1D]'
                                    : 'text-slate-500 hover:text-slate-200 hover:bg-[#3A3B3C]'
                                }`}
                              >
                                <Pin className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDelete(rule.id)}
                                title="Delete rule"
                                className="p-1 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-[#3A3B3C] transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>

                        <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap">
                          {rule.instructionText}
                        </p>

                        {rule.rawExamples.length > 0 && (
                          <div className="text-[11px] text-slate-400 bg-[#1C1C1D] rounded-lg px-2.5 py-1.5 border border-[#3A3B3C]/60">
                            <span className="text-slate-500 mr-1">Recent example:</span>
                            <span className="break-words">{rule.rawExamples[0]}</span>
                          </div>
                        )}

                        {/* Auto-Execute Trust Gate Footer */}
                        <div className="flex items-center justify-between pt-1 border-t border-[#3A3B3C]/50 text-[11px]">
                          {isReplyLocked ? (
                            <span className="text-slate-400 flex items-center gap-1">
                              <Lock className="w-3 h-3" />
                              Customer replies always require confirmation
                            </span>
                          ) : (
                            <span className="text-slate-400 flex items-center gap-1">
                              <ShieldCheck className="w-3 h-3 text-slate-400" />
                              {rule.eligibleForAutoExecute
                                ? 'Auto-Execute eligible (≥90%, ≥20 runs)'
                                : 'Learning mode (needs ≥90% & ≥20 runs)'}
                            </span>
                          )}

                          {isAdmin && !isReplyLocked && (
                            <button
                              type="button"
                              disabled={
                                isBusy || (!rule.autoExecuteEnabled && !rule.eligibleForAutoExecute)
                              }
                              onClick={() => void handleToggleAutoExecute(rule)}
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                rule.autoExecuteEnabled
                                  ? 'bg-[#C7F33C]/15 border-[#C7F33C]/60 text-[#C7F33C]'
                                  : 'bg-[#1E1F20] border-[#4E4F50] text-slate-300 hover:border-slate-300'
                              }`}
                            >
                              {rule.autoExecuteEnabled ? 'Auto-Execute: ON' : 'Auto-Execute: OFF'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function DealAiMemoryModal({
  isOpen,
  onClose,
  companyId,
  companyName,
  isAdmin,
  canManageRules,
}: DealAiMemoryModalProps) {
  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      size="default"
      layer="modal"
      hideHeader
      noBodyPadding
      ariaLabel="AI Memory"
    >
      <DealAiMemoryContent
        companyId={companyId}
        companyName={companyName}
        isAdmin={isAdmin}
        canManageRules={canManageRules}
        onClose={onClose}
      />
    </ModalShell>
  );
}
