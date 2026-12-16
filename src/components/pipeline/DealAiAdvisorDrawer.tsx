'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  Copy,
  FileText,
  ListTodo,
  Loader2,
  MessageSquarePlus,
  Package,
  RotateCcw,
  Search,
  Send,
  X,
} from 'lucide-react';
import {
  askDealAiAdvisor,
  executeDealAiAdvisorAction,
  getCatalogOptionsForAiProductMapping,
  resolveDealUnknownProductTerm,
} from '@/lib/actions/ai-agent';
import {
  parseAdvisorSlashCommand,
  type AdvisorSlashCommandName,
} from '@/lib/ai-agent/slash-commands';
import { buildSmartOverviewChips } from '@/lib/ai-agent/overview-chips';
import { expandThaiCosmeticSearchText } from '@/lib/ai-agent/product-brain-policy';
import { FlatSelect } from '@/components/ui/FormControls';
import { GeminiIcon } from '@/components/ui/GeminiIcon';
import { DrawerChatDock } from '@/components/ui/DrawerChatDock';
import type {
  AiAdvisorActionType,
  AiAdvisorDraftAction,
  AiOverviewSourceKind,
  AiOverviewUnknownProduct,
  CatalogProductPickerOption,
  DealAiOverviewDTO,
} from '@/lib/ai-agent/types';

export interface AiAdvisorEmailContext {
  to: string;
  subject: string;
  mailboxSlot: 'primary' | 'secondary';
  threadId?: string | null;
  inReplyTo?: string | null;
  references?: string | null;
}

export interface AiAdvisorTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  sources?: AiOverviewSourceKind[];
  clarifyingQuestions?: string[];
  suggestedNextCommand?: AdvisorSlashCommandName | null;
  draftAction?: AiAdvisorDraftAction | null;
  editedDraftText?: string;
  editedEmailTo?: string;
  editedEmailSubject?: string;
  editedEmailMailboxSlot?: 'primary' | 'secondary';
  actionStatus?: 'IDLE' | 'EXECUTING' | 'DONE' | 'DISMISSED';
  actionNote?: string | null;
  unknownProducts?: AiOverviewUnknownProduct[];
}

export interface AiAdvisorLaunchRequest {
  id: number;
  mode: 'ask' | 'resume';
  prompt?: string;
  requestedActionType?: AiAdvisorActionType;
  displayLabel?: string;
  emailContext?: AiAdvisorEmailContext;
}

export interface DealAiAdvisorDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  dealId: string;
  dealTopic: string;
  companyId?: string | null;
  companyName?: string | null;
  overview: DealAiOverviewDTO | null;
  canDecide: boolean;
  hasPendingAiPlan?: boolean;
  isEmptyNewCard?: boolean;
  turns: AiAdvisorTurn[];
  setTurns: React.Dispatch<React.SetStateAction<AiAdvisorTurn[]>>;
  launchRequest: AiAdvisorLaunchRequest | null;
  onLaunchHandled: () => void;
  onRefreshOverview?: () => Promise<void>;
  onOverviewUpdated?: (next: DealAiOverviewDTO) => void;
  onActionExecuted?: (result: {
    actionType: AiAdvisorActionType;
    channel?: 'LINE_GROUP' | 'WHATSAPP_COEX' | 'EMAIL' | null;
    createdActivityLog?: unknown;
    createdNote?: unknown;
    updatedDeal?: unknown;
  }) => void;
  toast: (options: {
    title: string;
    description?: string;
    type?: 'success' | 'error' | 'warning' | 'info';
  }) => void;
}

function GeminiStar({ className = 'w-4 h-4' }: { className?: string }) {
  return <GeminiIcon className={`${className} text-[#8AB4F8]`} />;
}

function SourcePill({ source }: { source: AiOverviewSourceKind }) {
  const icon =
    source === 'LINE' ? (
      <Image src="/line-icon.svg" alt="" width={12} height={12} unoptimized className="shrink-0" />
    ) : source === 'WHATSAPP' ? (
      <Image src="/whatsapp-icon.svg" alt="" width={12} height={12} unoptimized className="shrink-0" />
    ) : source === 'EMAIL' ? (
      <Image src="/gmail-icon.svg" alt="" width={12} height={12} unoptimized className="shrink-0" />
    ) : source === 'CATALOG' ? (
      <Package className="w-3 h-3 text-[#8AB4F8] shrink-0" />
    ) : (
      <FileText className="w-3 h-3 text-[#9AA0A6] shrink-0" />
    );

  const label =
    source === 'LINE'
      ? 'LINE'
      : source === 'WHATSAPP'
      ? 'WhatsApp'
      : source === 'EMAIL'
      ? 'Email'
      : source === 'QUOTATION'
      ? 'Quotation'
      : source === 'CATALOG'
      ? 'Catalog'
      : 'Activity';

  return (
    <span className="inline-flex items-center gap-1 ml-1.5 px-2 py-0.5 rounded-full bg-[#2B2C30] text-[11px] font-medium text-[#BDC1C6] align-middle leading-none">
      {icon}
      <span>{label}</span>
    </span>
  );
}

/**
 * Lightweight inline bold + bullet renderer so AI Advisor replies read cleanly
 * like Google AI Mode without heavy markdown dependencies.
 */
function renderInlineBold(line: string) {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#F1F3F4]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FormattedAdvisorText({
  text,
  sources,
}: {
  text: string;
  sources?: AiOverviewSourceKind[];
}) {
  const lines = text.split('\n');
  const blocks: Array<{ type: 'paragraph' | 'bullets'; items: string[] }> = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const bulletMatch = trimmed.match(/^(?:[-•*]|\d+\.)\s+(.+)$/);
    if (bulletMatch) {
      const last = blocks[blocks.length - 1];
      if (last && last.type === 'bullets') {
        last.items.push(bulletMatch[1]);
      } else {
        blocks.push({ type: 'bullets', items: [bulletMatch[1]] });
      }
    } else {
      blocks.push({ type: 'paragraph', items: [trimmed] });
    }
  }

  return (
    <div className="flex flex-col gap-3 text-[14px] leading-[1.75] text-[#E8EAED]">
      {blocks.map((block, bIdx) => {
        const isLastBlock = bIdx === blocks.length - 1;
        if (block.type === 'bullets') {
          return (
            <ul key={bIdx} className="flex flex-col gap-2 pl-1">
              {block.items.map((item, iIdx) => {
                const showSourcesHere = isLastBlock && iIdx === block.items.length - 1;
                return (
                  <li key={iIdx} className="flex items-start gap-2.5 text-[#D8DBE0]">
                    <span className="text-[#9AA0A6] mt-0.5 select-none shrink-0">•</span>
                    <span className="min-w-0">
                      {renderInlineBold(item)}
                      {showSourcesHere &&
                        sources?.map((src) => <SourcePill key={src} source={src} />)}
                    </span>
                  </li>
                );
              })}
            </ul>
          );
        }
        return (
          <p key={bIdx} className="text-[#E8EAED]">
            {renderInlineBold(block.items[0])}
            {isLastBlock && sources?.map((src) => <SourcePill key={src} source={src} />)}
          </p>
        );
      })}
    </div>
  );
}

function actionTypeIcon(actionType: AiAdvisorActionType, className = 'w-3.5 h-3.5') {
  switch (actionType) {
    case 'SEND_EXTERNAL_REPLY':
      return <Send className={className} />;
    case 'LOG_ACTIVITY':
      return <MessageSquarePlus className={className} />;
    case 'CREATE_TODO':
      return <ListTodo className={className} />;
    case 'SET_DUE_DATE':
      return <CalendarClock className={className} />;
  }
}

function actionBadgeLabel(draft: AiAdvisorDraftAction): string {
  switch (draft.actionType) {
    case 'LOG_ACTIVITY':
      return 'Activity Update Draft';
    case 'CREATE_TODO':
      return 'To-Do Draft';
    case 'SET_DUE_DATE':
      return draft.dueDateIso ? `Due Date · ${draft.dueDateIso}` : 'Due Date Draft';
    case 'SEND_EXTERNAL_REPLY':
      return draft.channel === 'EMAIL'
        ? 'Gmail Reply Draft'
        : draft.channel === 'WHATSAPP_COEX'
        ? 'WhatsApp Reply Draft'
        : draft.channel === 'LINE_GROUP'
        ? 'LINE Reply Draft (Read-only)'
        : 'Customer Reply Draft';
  }
}

function approveButtonLabel(draft: AiAdvisorDraftAction): string {
  switch (draft.actionType) {
    case 'LOG_ACTIVITY':
      return 'Approve & Post';
    case 'CREATE_TODO':
      return 'Approve & Save To-Do';
    case 'SET_DUE_DATE':
      return 'Approve Due Date';
    case 'SEND_EXTERNAL_REPLY':
      return draft.channel === 'EMAIL'
        ? 'Send via Gmail'
        : draft.channel === 'WHATSAPP_COEX'
        ? 'Send to WhatsApp'
        : draft.channel === 'LINE_GROUP'
        ? 'Copy for LINE'
        : 'Confirm Reply';
  }
}

function suggestedNextActionMeta(cmd: AdvisorSlashCommandName): {
  label: string;
  actionType: AiAdvisorActionType;
  prompt: string;
} {
  switch (cmd) {
    case 'reply':
      return {
        label: 'Draft customer reply',
        actionType: 'SEND_EXTERNAL_REPLY',
        prompt: 'ช่วยร่างข้อความตอบกลับลูกค้าจากข้อมูลที่คุยกันล่าสุดให้พร้อมส่ง',
      };
    case 'activity':
      return {
        label: 'Save to Activity',
        actionType: 'LOG_ACTIVITY',
        prompt: 'ช่วยสรุปความคืบหน้าล่าสุดเป็นบันทึก Activity สั้นกระชับ',
      };
    case 'todo':
      return {
        label: 'Create To-Do',
        actionType: 'CREATE_TODO',
        prompt: 'ช่วยสร้างรายการ To-Do ที่ต้องทำต่อจากเรื่องที่คุยกัน',
      };
    case 'due':
      return {
        label: 'Set follow-up date',
        actionType: 'SET_DUE_DATE',
        prompt: 'ช่วยแนะนำและตั้งวันติดตามงาน (Due Date) ที่เหมาะสม',
      };
  }
}

function buildOverviewSeedHistoryText(overview: DealAiOverviewDTO): string {
  const lead = [
    overview.leadBeforeHighlight,
    overview.highlightedPhrase,
    overview.leadAfterHighlight,
  ]
    .filter(Boolean)
    .join(' ');
  const bullets = overview.bullets.map((b) => `- ${b.label}: ${b.text}`).join('\n');
  return [lead, bullets, overview.closingNote || ''].filter(Boolean).join('\n');
}

export function DealAiAdvisorDrawer({
  isOpen,
  onClose,
  dealId,
  dealTopic,
  companyId,
  companyName,
  overview,
  canDecide,
  hasPendingAiPlan = false,
  isEmptyNewCard = false,
  turns,
  setTurns,
  launchRequest,
  onLaunchHandled,
  onRefreshOverview,
  onOverviewUpdated,
  onActionExecuted,
  toast,
}: DealAiAdvisorDrawerProps) {
  const [internalIsOpen, setInternalIsOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [isAsking, setIsAsking] = useState(false);
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);

  // Shared Product Brain mapper state
  const [mappingPhrase, setMappingPhrase] = useState<string | null>(null);
  const [catalogOptions, setCatalogOptions] = useState<CatalogProductPickerOption[]>([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [mappingScope, setMappingScope] = useState<'GLOBAL' | 'CUSTOMER'>('GLOBAL');
  const [resolvingPhrase, setResolvingPhrase] = useState<string | null>(null);

  const drawerRef = useRef<HTMLDivElement>(null);
  const feedEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastDispatchedLaunchIdRef = useRef<number>(0);

  // Smooth horizontal slide-in / slide-out animation (guarantees initial offscreen frame on first mount)
  useEffect(() => {
    if (isOpen) {
      let innerRaf = 0;
      const outerRaf = requestAnimationFrame(() => {
        innerRaf = requestAnimationFrame(() => setInternalIsOpen(true));
      });
      return () => {
        cancelAnimationFrame(outerRaf);
        cancelAnimationFrame(innerRaf);
      };
    }
    const timer = setTimeout(() => setInternalIsOpen(false), 0);
    return () => clearTimeout(timer);
  }, [isOpen]);

  const runAsk = async (
    rawPrompt: string,
    requestedActionType?: AiAdvisorActionType,
    displayLabel?: string,
    snapshotTurns: AiAdvisorTurn[] = turns,
    emailContext?: AiAdvisorEmailContext
  ) => {
    const trimmed = rawPrompt.trim();
    if (!trimmed) return;

    const parsedSlash = parseAdvisorSlashCommand(trimmed);
    const effectiveActionType = requestedActionType ?? parsedSlash.actionType ?? undefined;
    const userText = displayLabel || trimmed;
    const baseSeq = snapshotTurns.length + 1;
    const userTurnId = `u_${baseSeq}_${userText.length}`;

    // Include the AI Overview as silent Turn-0 context when starting a fresh drill-down
    // (matches Google AI Overview -> AI Mode continuity for follow-ups like "แล้วภาษาจีนล่ะ")
    const overviewSeed =
      snapshotTurns.length === 0 && overview
        ? [{ role: 'assistant' as const, text: buildOverviewSeedHistoryText(overview) }]
        : [];

    const historySnapshot = [
      ...overviewSeed,
      ...snapshotTurns.map((t) => ({
        role: t.role,
        text:
          t.role === 'assistant' && t.clarifyingQuestions && t.clarifyingQuestions.length > 0
            ? `${t.text}\n${t.clarifyingQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n')}`
            : t.text,
      })),
    ];

    setTurns((prev) => [...prev, { id: userTurnId, role: 'user', text: userText }]);
    setQuestion('');
    setIsAsking(true);

    try {
      const res = await askDealAiAdvisor({
        dealId,
        question: trimmed,
        history: historySnapshot,
        requestedActionType: effectiveActionType,
      });

      if (!res.success || !res.data) {
        toast({
          title: 'AI Advisor error',
          description: res.error || 'Could not generate a response.',
          type: 'error',
        });
        return;
      }

      const data = res.data;
      const mergedDraft: AiAdvisorDraftAction | null = data.draftAction
        ? emailContext && data.draftAction.actionType === 'SEND_EXTERNAL_REPLY'
          ? {
              ...data.draftAction,
              channel: 'EMAIL',
              emailTo: data.draftAction.emailTo || emailContext.to,
              emailSubject: data.draftAction.emailSubject || emailContext.subject,
              emailMailboxSlot: emailContext.mailboxSlot,
              emailThreadId: emailContext.threadId ?? null,
              emailInReplyTo: emailContext.inReplyTo ?? null,
              emailReferences: emailContext.references ?? null,
            }
          : data.draftAction
        : null;

      setTurns((prev) => [
        ...prev,
        {
          id: `a_${prev.length + 1}_${data.replyText.length}`,
          role: 'assistant',
          text: data.replyText,
          sources: data.sources,
          clarifyingQuestions: data.clarifyingQuestions ?? [],
          suggestedNextCommand: data.suggestedNextCommand ?? null,
          draftAction: mergedDraft,
          editedDraftText: mergedDraft?.draftText ?? '',
          editedEmailTo: mergedDraft?.emailTo ?? emailContext?.to ?? '',
          editedEmailSubject: mergedDraft?.emailSubject ?? emailContext?.subject ?? '',
          editedEmailMailboxSlot:
            mergedDraft?.emailMailboxSlot ?? emailContext?.mailboxSlot ?? 'primary',
          actionStatus: 'IDLE',
          unknownProducts: data.unknownProducts,
        },
      ]);
    } catch (err) {
      toast({
        title: 'AI Advisor error',
        description: err instanceof Error ? err.message : 'Unexpected error',
        type: 'error',
      });
    } finally {
      setIsAsking(false);
    }
  };

  // Dispatch incoming launchRequest safely without cancelling its own execution via cleanup!
  useEffect(() => {
    if (!isOpen || !launchRequest) return;
    if (launchRequest.id === lastDispatchedLaunchIdRef.current) return;
    lastDispatchedLaunchIdRef.current = launchRequest.id;

    const req = launchRequest;
    const currentTurns = turns;

    queueMicrotask(() => {
      onLaunchHandled();
      if (req.mode === 'ask' && req.prompt?.trim()) {
        void runAsk(
          req.prompt,
          req.requestedActionType,
          req.displayLabel,
          currentTurns,
          req.emailContext
        );
      } else {
        inputRef.current?.focus();
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, launchRequest]);

  // Auto-scroll to latest message
  useEffect(() => {
    if (!isOpen) return;
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [isOpen, turns.length, isAsking]);

  // Escape slides AI Mode back to Activity without closing the parent Deal Drawer
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, onClose]);

  const handleSubmitInput = () => {
    const trimmed = question.trim();
    if (!trimmed || isAsking) return;
    void runAsk(trimmed);
  };

  const handleApproveDraft = async (turn: AiAdvisorTurn) => {
    if (!canDecide || !turn.draftAction || turn.actionStatus === 'EXECUTING') return;
    const finalText = (turn.editedDraftText ?? turn.draftAction.draftText).trim();
    if (!finalText) return;

    setTurns((prev) =>
      prev.map((t) => (t.id === turn.id ? { ...t, actionStatus: 'EXECUTING' } : t))
    );

    try {
      if (
        turn.draftAction.actionType === 'SEND_EXTERNAL_REPLY' &&
        turn.draftAction.channel === 'LINE_GROUP'
      ) {
        try {
          await navigator.clipboard.writeText(finalText);
        } catch {
          // ignore clipboard error
        }
      }

      const res = await executeDealAiAdvisorAction({
        dealId,
        actionType: turn.draftAction.actionType,
        draftText: finalText,
        originalDraftText: turn.draftAction.draftText,
        channel: turn.draftAction.channel,
        emailTo:
          turn.draftAction.channel === 'EMAIL'
            ? (turn.editedEmailTo ?? turn.draftAction.emailTo ?? '').trim()
            : null,
        emailSubject:
          turn.draftAction.channel === 'EMAIL'
            ? (turn.editedEmailSubject ?? turn.draftAction.emailSubject ?? '').trim()
            : null,
        emailMailboxSlot:
          turn.draftAction.channel === 'EMAIL'
            ? (turn.editedEmailMailboxSlot ?? turn.draftAction.emailMailboxSlot ?? 'primary')
            : null,
        emailThreadId: turn.draftAction.emailThreadId ?? null,
        emailInReplyTo: turn.draftAction.emailInReplyTo ?? null,
        emailReferences: turn.draftAction.emailReferences ?? null,
        grade: turn.draftAction.grade,
        dueDateIso: turn.draftAction.dueDateIso,
        dueDateReason: turn.draftAction.dueDateReason,
      });

      if (!res.success) {
        setTurns((prev) =>
          prev.map((t) => (t.id === turn.id ? { ...t, actionStatus: 'IDLE' } : t))
        );
        toast({
          title: 'Action failed',
          description: res.error || 'Could not execute action.',
          type: 'error',
        });
        return;
      }

      setTurns((prev) =>
        prev.map((t) =>
          t.id === turn.id
            ? { ...t, actionStatus: 'DONE', actionNote: res.deliveryNote || 'Approved' }
            : t
        )
      );
      onActionExecuted?.({
        actionType: turn.draftAction.actionType,
        channel: turn.draftAction.channel ?? null,
        createdActivityLog: res.createdActivityLog,
        createdNote: res.createdNote,
        updatedDeal: res.updatedDeal,
      });
      toast({ title: res.deliveryNote || 'Action completed', type: 'success' });
    } catch (err) {
      setTurns((prev) =>
        prev.map((t) => (t.id === turn.id ? { ...t, actionStatus: 'IDLE' } : t))
      );
      toast({
        title: 'Action failed',
        description: err instanceof Error ? err.message : 'Unexpected error',
        type: 'error',
      });
    }
  };

  const handleOpenProductMapper = async (rawPhrase: string) => {
    setMappingPhrase(rawPhrase);
    setCatalogSearch(rawPhrase);
    setSelectedProductId('');
    setSelectedVariantId('');
    setMappingScope('GLOBAL');

    if (catalogOptions.length === 0 && !isLoadingCatalog) {
      setIsLoadingCatalog(true);
      try {
        const res = await getCatalogOptionsForAiProductMapping();
        if (res.success && res.data) {
          setCatalogOptions(res.data);
        }
      } finally {
        setIsLoadingCatalog(false);
      }
    }
  };

  const removeUnknownPhraseLocally = (phrase: string) => {
    const lower = phrase.trim().toLowerCase();
    if (overview && onOverviewUpdated) {
      onOverviewUpdated({
        ...overview,
        unknownProducts: overview.unknownProducts.filter(
          (u) => u.rawPhrase.trim().toLowerCase() !== lower
        ),
      });
    }
    setTurns((prev) =>
      prev.map((t) =>
        t.unknownProducts
          ? {
              ...t,
              unknownProducts: t.unknownProducts.filter(
                (u) => u.rawPhrase.trim().toLowerCase() !== lower
              ),
            }
          : t
      )
    );
  };

  const handleSaveProductMapping = async () => {
    if (!mappingPhrase || !selectedProductId || resolvingPhrase) return;
    setResolvingPhrase(mappingPhrase);
    try {
      const res = await resolveDealUnknownProductTerm({
        dealId,
        rawPhrase: mappingPhrase,
        decision: 'MAP_TO_PRODUCT',
        productId: selectedProductId,
        variantId: selectedVariantId || null,
        scope: mappingScope,
      });
      if (!res.success) {
        toast({ title: 'Failed to save product mapping', description: res.error, type: 'error' });
        return;
      }
      removeUnknownPhraseLocally(mappingPhrase);
      setMappingPhrase(null);
      toast({
        title: 'Saved to Shared AI Product Memory',
        description: 'Both AI Advisor and AI Quick Quote now recognize this term.',
        type: 'success',
      });
      void onRefreshOverview?.();
    } finally {
      setResolvingPhrase(null);
    }
  };

  const handleDismissNotOurProduct = async (rawPhrase: string) => {
    if (resolvingPhrase) return;
    setResolvingPhrase(rawPhrase);
    try {
      const res = await resolveDealUnknownProductTerm({
        dealId,
        rawPhrase,
        decision: 'NOT_OUR_PRODUCT',
      });
      if (!res.success) {
        toast({ title: 'Could not dismiss term', description: res.error, type: 'error' });
        return;
      }
      removeUnknownPhraseLocally(rawPhrase);
      if (mappingPhrase === rawPhrase) setMappingPhrase(null);
      toast({
        title: 'Marked as non-catalog product',
        description: `"${rawPhrase}" will not be saved to Product Memory.`,
        type: 'info',
      });
    } finally {
      setResolvingPhrase(null);
    }
  };

  const filteredCatalog = catalogOptions
    .filter((p) => {
      const q = catalogSearch.trim().toLowerCase();
      if (!q) return true;
      const expandedTokens = expandThaiCosmeticSearchText(q)
        .split(/\s+/)
        .filter((tok) => tok.length >= 2);
      const target = [p.productName, p.brand || '', ...p.variants.map((v) => v.formula)]
        .join(' ')
        .toLowerCase();
      return target.includes(q) || expandedTokens.some((tok) => target.includes(tok));
    })
    .slice(0, 12);

  const selectedProductObj = catalogOptions.find((p) => p.productId === selectedProductId) || null;

  const turnUnknownProducts: AiOverviewUnknownProduct[] = [];
  const seenUnknowns = new Set<string>();
  for (const item of turns.flatMap((t) => t.unknownProducts ?? [])) {
    const key = item.rawPhrase.trim().toLowerCase();
    if (!key || seenUnknowns.has(key)) continue;
    seenUnknowns.add(key);
    turnUnknownProducts.push(item);
  }

  const hasCustomerChat = Boolean(
    overview?.sourcePreviews.some((s) => s.senderType === 'CUSTOMER')
  );
  const smartChips = buildSmartOverviewChips({
    hasPendingAiPlan,
    hasCustomerChat,
    hasInteractiveChat: Boolean(overview?.hasInteractiveChat),
    activeInteractiveChannel: overview?.activeInteractiveChannel ?? null,
    riskLevel: overview?.riskLevel ?? 'NONE',
    isEmptyNewCard,
  });

  const isLaunchingPrompt = Boolean(
    isOpen && launchRequest && launchRequest.mode !== 'resume' && launchRequest.prompt?.trim()
  );

  const slideHost =
    typeof document !== 'undefined'
      ? document.getElementById('deal-panel-slide-host')
      : null;

  const slideCanvas = (
    <div
      ref={drawerRef}
      data-deal-slide-open={isOpen ? 'true' : undefined}
      aria-hidden={!isOpen}
      className={`absolute inset-0 z-30 bg-[#1F2023] flex flex-col overflow-hidden text-[#E8EAED] transition-transform duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] ${
        internalIsOpen ? 'translate-x-0' : 'translate-x-full pointer-events-none'
      }`}
    >
      {/* Minimal Floating Top Bar inside the existing Deal Drawer */}
      <div className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to Activity"
            className="p-2 -ml-1 rounded-full text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#28292C] transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-2 min-w-0">
            <GeminiStar className="w-4 h-4 shrink-0" />
            <span className="text-[14px] font-medium text-[#E8EAED] shrink-0">AI Mode</span>
            <span className="text-[12px] text-[#9AA0A6] truncate">
              · {dealTopic}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {turns.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setTurns([]);
              }}
              title="New conversation"
              className="px-2.5 py-1.5 rounded-full text-[11px] font-medium text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#28292C] inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>New</span>
            </button>
          )}
        </div>
      </div>

          {/* Open Borderless Conversation Stream */}
          <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-5 py-4 flex flex-col gap-6">
            {turns.length === 0 && !isAsking && !isLaunchingPrompt ? (
              <div className="my-auto flex flex-col items-center text-center px-4 py-8 gap-3">
                <GeminiStar className="w-7 h-7" />
                <div className="space-y-1.5 max-w-sm">
                  <h3 className="text-[15px] font-medium text-[#E8EAED]">
                    Ask anything about this deal
                  </h3>
                  <p className="text-[13px] text-[#9AA0A6] leading-relaxed">
                    Ask follow-ups, check catalog specs, verify quotations, or tell AI what to reply.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                  {smartChips.map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => void runAsk(chip.prompt, chip.actionType, chip.label)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-[#28292C] hover:bg-[#323438] text-[#E8EAED] transition-colors cursor-pointer"
                    >
                      {actionTypeIcon(chip.actionType, 'w-3.5 h-3.5 text-[#8AB4F8]')}
                      <span>{chip.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {turns.map((turn) => {
                  const nextActionMeta =
                    turn.suggestedNextCommand && !turn.draftAction
                      ? suggestedNextActionMeta(turn.suggestedNextCommand)
                      : null;

                  return (
                    <div
                      key={turn.id}
                      className={`flex flex-col gap-3 ${
                        turn.role === 'user' ? 'items-end' : 'items-start'
                      }`}
                    >
                      {turn.role === 'user' ? (
                        <div className="max-w-[85%] rounded-[20px] rounded-tr-[6px] bg-[#28292C] px-4 py-2.5 text-[14px] text-[#E8EAED] leading-relaxed whitespace-pre-wrap">
                          {turn.text}
                        </div>
                      ) : (
                        <div className="w-full flex flex-col gap-3.5">
                          <FormattedAdvisorText text={turn.text} sources={turn.sources} />

                          {/* Clarifying Questions (clean typography, minimal surface) */}
                          {turn.clarifyingQuestions && turn.clarifyingQuestions.length > 0 && (
                            <div className="rounded-2xl bg-[#252728] px-4 py-3 flex flex-col gap-1.5">
                              <span className="text-[11px] font-medium text-[#8AB4F8]">
                                Quick details to confirm
                              </span>
                              <ol className="flex flex-col gap-1 text-[13px] leading-relaxed text-[#E8EAED]">
                                {turn.clarifyingQuestions.map((q, idx) => (
                                  <li key={idx} className="flex items-start gap-2">
                                    <span className="text-[#8AB4F8] font-medium shrink-0">
                                      {idx + 1}.
                                    </span>
                                    <span>{q}</span>
                                  </li>
                                ))}
                              </ol>
                            </div>
                          )}

                          {/* Optional 1-Click Follow-Up Action Pill */}
                          {nextActionMeta && (
                            <div className="flex items-center">
                              <button
                                type="button"
                                disabled={isAsking}
                                onClick={() =>
                                  void runAsk(
                                    nextActionMeta.prompt,
                                    nextActionMeta.actionType,
                                    nextActionMeta.label
                                  )
                                }
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#28292C] hover:bg-[#323438] text-xs font-medium text-[#8AB4F8] transition-colors cursor-pointer disabled:opacity-40"
                              >
                                {actionTypeIcon(nextActionMeta.actionType, 'w-3.5 h-3.5')}
                                <span>{nextActionMeta.label}</span>
                              </button>
                            </div>
                          )}

                          {/* Clean Borderless-Feel Editable Draft Surface */}
                          {turn.draftAction && turn.actionStatus !== 'DISMISSED' && (
                            <div className="rounded-2xl bg-[#252728] p-3.5 flex flex-col gap-2.5">
                              <div className="flex items-center justify-between gap-2 px-0.5">
                                <span className="text-[11px] font-semibold text-[#BDC1C6]">
                                  {actionBadgeLabel(turn.draftAction)}
                                </span>
                                {turn.actionStatus === 'DONE' && (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#C7F33C]">
                                    <Check className="w-3 h-3" />
                                    <span>{turn.actionNote || 'Approved'}</span>
                                  </span>
                                )}
                              </div>

                              {turn.draftAction.actionType === 'SEND_EXTERNAL_REPLY' &&
                                turn.draftAction.channel === 'EMAIL' && (
                                  <div className="space-y-1.5 text-xs">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-[11px] text-slate-400">From:</span>
                                      {(['primary', 'secondary'] as const).map((slot) => {
                                        const active =
                                          (turn.editedEmailMailboxSlot ?? 'primary') === slot;
                                        return (
                                          <button
                                            key={slot}
                                            type="button"
                                            disabled={turn.actionStatus === 'DONE'}
                                            onClick={() =>
                                              setTurns((prev) =>
                                                prev.map((t) =>
                                                  t.id === turn.id
                                                    ? { ...t, editedEmailMailboxSlot: slot }
                                                    : t
                                                )
                                              )
                                            }
                                            className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium transition-colors cursor-pointer ${
                                              active
                                                ? 'bg-[#C7F33C]/12 border border-[#C7F33C]/25 text-[#C7F33C]'
                                                : 'border border-[#4E4F50] text-slate-400 hover:text-slate-200'
                                            }`}
                                          >
                                            {slot === 'primary' ? 'export@' : 'salesexport@'}
                                          </button>
                                        );
                                      })}
                                    </div>
                                    <input
                                      type="email"
                                      disabled={turn.actionStatus === 'DONE' || !canDecide}
                                      value={turn.editedEmailTo ?? turn.draftAction.emailTo ?? ''}
                                      onChange={(e) =>
                                        setTurns((prev) =>
                                          prev.map((t) =>
                                            t.id === turn.id
                                              ? { ...t, editedEmailTo: e.target.value }
                                              : t
                                          )
                                        )
                                      }
                                      placeholder="Recipient email (To)"
                                      className="w-full rounded-lg bg-[#1F2023] border border-[#323438] focus:border-[#C7F33C] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:opacity-65"
                                    />
                                    <input
                                      type="text"
                                      disabled={turn.actionStatus === 'DONE' || !canDecide}
                                      value={
                                        turn.editedEmailSubject ??
                                        turn.draftAction.emailSubject ??
                                        ''
                                      }
                                      onChange={(e) =>
                                        setTurns((prev) =>
                                          prev.map((t) =>
                                            t.id === turn.id
                                              ? { ...t, editedEmailSubject: e.target.value }
                                              : t
                                          )
                                        )
                                      }
                                      placeholder="Email subject"
                                      className="w-full rounded-lg bg-[#1F2023] border border-[#323438] focus:border-[#C7F33C] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:opacity-65"
                                    />
                                  </div>
                                )}

                              <textarea
                                rows={turn.draftAction.actionType === 'SEND_EXTERNAL_REPLY' ? 5 : 4}
                                disabled={turn.actionStatus === 'DONE' || !canDecide}
                                value={turn.editedDraftText ?? turn.draftAction.draftText}
                                onChange={(e) =>
                                  setTurns((prev) =>
                                    prev.map((t) =>
                                      t.id === turn.id
                                        ? { ...t, editedDraftText: e.target.value }
                                        : t
                                    )
                                  )
                                }
                                className="w-full rounded-xl bg-[#1F2023] border border-[#323438] focus:border-[#8AB4F8]/60 px-3.5 py-2.5 text-[13px] text-[#E8EAED] leading-relaxed focus:outline-none resize-y disabled:opacity-65"
                              />

                              {turn.actionStatus !== 'DONE' && canDecide && (
                                <div className="flex items-center justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await navigator.clipboard.writeText(
                                          turn.editedDraftText ?? turn.draftAction!.draftText
                                        );
                                        setCopiedTurnId(turn.id);
                                        setTimeout(() => setCopiedTurnId(null), 1500);
                                      } catch {
                                        // ignore clipboard error
                                      }
                                    }}
                                    className="px-2.5 py-1.5 rounded-full text-[11px] text-[#BDC1C6] hover:text-white hover:bg-[#303134] inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    {copiedTurnId === turn.id ? (
                                      <Check className="w-3 h-3 text-[#C7F33C]" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                    <span>{copiedTurnId === turn.id ? 'Copied' : 'Copy'}</span>
                                  </button>

                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={turn.actionStatus === 'EXECUTING'}
                                      onClick={() =>
                                        setTurns((prev) =>
                                          prev.map((t) =>
                                            t.id === turn.id
                                              ? { ...t, actionStatus: 'DISMISSED' }
                                              : t
                                          )
                                        )
                                      }
                                      className="px-3 py-1.5 rounded-full text-[11px] text-[#9AA0A6] hover:text-[#E8EAED] cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      disabled={turn.actionStatus === 'EXECUTING'}
                                      onClick={() => void handleApproveDraft(turn)}
                                      className="px-4 py-1.5 rounded-full text-[11px] font-semibold bg-[#C7F33C] hover:bg-[#b0d635] text-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                    >
                                      {turn.actionStatus === 'EXECUTING' ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Check className="w-3 h-3" />
                                      )}
                                      <span>{approveButtonLabel(turn.draftAction)}</span>
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Shared Product Brain Clarification */}
                {turnUnknownProducts.length > 0 && canDecide && (
                  <div className="flex flex-col gap-2">
                    {turnUnknownProducts.map((item) => {
                      const isMappingThis = mappingPhrase === item.rawPhrase;
                      const isBusy = resolvingPhrase === item.rawPhrase;
                      return (
                        <div
                          key={item.rawPhrase}
                          className="rounded-2xl bg-[#28292C] px-3.5 py-3 flex flex-col gap-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-xs text-[#D2D5DA] min-w-0">
                              <span className="text-[#9AA0A6]">Not in Product Catalog: </span>
                              <span className="font-semibold text-[#E8EAED]">
                                &ldquo;{item.rawPhrase}&rdquo;
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleOpenProductMapper(item.rawPhrase)}
                                className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#35373A] hover:bg-[#424549] text-[#E8EAED] cursor-pointer disabled:opacity-40"
                              >
                                Map to Catalog
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDismissNotOurProduct(item.rawPhrase)}
                                className="px-2.5 py-1 rounded-full text-[11px] font-medium text-[#9AA0A6] hover:text-[#E8EAED] hover:bg-[#35373A] cursor-pointer disabled:opacity-40"
                              >
                                Not our product
                              </button>
                            </div>
                          </div>

                          {isMappingThis && (
                            <div className="pt-2 flex flex-col gap-2">
                              <div className="relative">
                                <Search className="w-3.5 h-3.5 text-[#9AA0A6] absolute left-2.5 top-1/2 -translate-y-1/2" />
                                <input
                                  type="text"
                                  value={catalogSearch}
                                  onChange={(e) => setCatalogSearch(e.target.value)}
                                  placeholder="Search SB Interlab product catalog..."
                                  className="w-full bg-[#1F2023] border border-[#3C4043] rounded-xl pl-8 pr-7 py-1.5 text-xs text-[#E8EAED] placeholder:text-[#9AA0A6] focus:outline-none focus:border-[#C7F33C]"
                                />
                                {catalogSearch && (
                                  <button
                                    type="button"
                                    onClick={() => setCatalogSearch('')}
                                    aria-label="Clear search"
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#9AA0A6] hover:text-[#E8EAED] cursor-pointer"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>

                              {isLoadingCatalog ? (
                                <div className="py-3 flex items-center justify-center gap-2 text-xs text-[#9AA0A6]">
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  <span>Loading catalog...</span>
                                </div>
                              ) : (
                                <div className="max-h-36 overflow-y-auto flex flex-col gap-1 custom-scrollbar">
                                  {filteredCatalog.length === 0 ? (
                                    <span className="text-[11px] text-[#9AA0A6] py-2 text-center">
                                      No matching products in catalog
                                    </span>
                                  ) : (
                                    filteredCatalog.map((prod) => {
                                      const active = selectedProductId === prod.productId;
                                      return (
                                        <button
                                          key={prod.productId}
                                          type="button"
                                          onClick={() => {
                                            setSelectedProductId(prod.productId);
                                            setSelectedVariantId(
                                              prod.variants.length === 1 ? prod.variants[0].id : ''
                                            );
                                          }}
                                          className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                                            active
                                              ? 'bg-[#35373A] text-white border border-[#C7F33C]/70'
                                              : 'bg-[#1F2023] text-[#D2D5DA] hover:bg-[#303134] border border-transparent'
                                          }`}
                                        >
                                          <span className="truncate font-medium">
                                            {prod.productName}
                                          </span>
                                          {prod.cartonQuantity && (
                                            <span className="text-[10px] text-[#9AA0A6] shrink-0">
                                              {prod.cartonQuantity}/ctn
                                            </span>
                                          )}
                                        </button>
                                      );
                                    })
                                  )}
                                </div>
                              )}

                              {selectedProductObj && selectedProductObj.variants.length > 1 && (
                                <FlatSelect
                                  compact
                                  value={selectedVariantId}
                                  onChange={setSelectedVariantId}
                                  ariaLabel="Select product formula"
                                  options={[
                                    { value: '', label: 'All formulas (product-level)' },
                                    ...selectedProductObj.variants.map((v) => ({
                                      value: v.id,
                                      label: `${v.formula}${v.price > 0 ? ` (฿${v.price})` : ''}`,
                                    })),
                                  ]}
                                />
                              )}

                              <div className="flex items-center justify-between gap-2 pt-1">
                                {companyId ? (
                                  <div className="flex items-center gap-1 text-[11px]">
                                    <button
                                      type="button"
                                      onClick={() => setMappingScope('GLOBAL')}
                                      className={`px-2 py-0.5 rounded-md cursor-pointer ${
                                        mappingScope === 'GLOBAL'
                                          ? 'bg-[#35373A] text-[#E8EAED] font-medium'
                                          : 'text-[#9AA0A6]'
                                      }`}
                                    >
                                      Global
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setMappingScope('CUSTOMER')}
                                      className={`px-2 py-0.5 rounded-md cursor-pointer ${
                                        mappingScope === 'CUSTOMER'
                                          ? 'bg-[#35373A] text-[#E8EAED] font-medium'
                                          : 'text-[#9AA0A6]'
                                      }`}
                                    >
                                      {companyName || 'This customer'}
                                    </button>
                                  </div>
                                ) : (
                                  <span className="text-[10px] text-[#9AA0A6]">
                                    Shared with AI Quick Quote
                                  </span>
                                )}

                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setMappingPhrase(null)}
                                    className="px-2.5 py-1 rounded-full text-[11px] text-[#9AA0A6] hover:text-[#E8EAED] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!selectedProductId || isBusy}
                                    onClick={() => void handleSaveProductMapping()}
                                    className="px-3 py-1 rounded-full text-[11px] font-semibold bg-[#C7F33C] text-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                                  >
                                    {isBusy ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Check className="w-3 h-3" />
                                    )}
                                    <span>Save</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Google-Style Shimmer While Thinking */}
                {(isAsking || isLaunchingPrompt) && (
                  <div className="flex flex-col gap-2.5 py-1">
                    <div className="flex items-center gap-2 text-xs text-[#9AA0A6]">
                      <GeminiStar className="w-4 h-4 animate-pulse" />
                      <span>Thinking...</span>
                    </div>
                    <div className="flex flex-col gap-2 animate-pulse pl-6">
                      <div className="h-3 w-4/5 rounded-full bg-[#28292C]" />
                      <div className="h-3 w-3/5 rounded-full bg-[#28292C]" />
                    </div>
                  </div>
                )}
              </>
            )}
            <div ref={feedEndRef} />
          </div>

          {/* Activity-Matched Bottom Chat Composer */}
          <DrawerChatDock
            inputRef={inputRef}
            value={question}
            onChange={setQuestion}
            onSubmit={handleSubmitInput}
            isSending={isAsking}
            placeholder="Ask anything..."
            sendTitle="Send (Enter)"
            sendAriaLabel="Send message"
            topBanner={
              smartChips.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 px-0.5">
                  {smartChips.slice(0, 3).map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      disabled={isAsking}
                      onClick={() => void runAsk(chip.prompt, chip.actionType, chip.label)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#28292C] hover:bg-[#3A3B3C] border border-[#3A3B3C] text-slate-300 hover:text-white transition-colors cursor-pointer disabled:opacity-40"
                    >
                      {actionTypeIcon(chip.actionType, 'w-3 h-3 text-[#8AB4F8]')}
                      <span>{chip.label}</span>
                    </button>
                  ))}
                </div>
              ) : undefined
            }
          />
    </div>
  );

  return slideHost ? createPortal(slideCanvas, slideHost) : slideCanvas;
}
