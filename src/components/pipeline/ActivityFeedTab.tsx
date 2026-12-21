'use client';

import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import { useSWRConfig } from 'swr';
import { useDropzone } from 'react-dropzone';
import {
  BellRing,
  Send,
  Loader2,
  X,
  Paperclip,
} from 'lucide-react';
import { GeminiIcon } from '@/components/ui/GeminiIcon';
import { AiOverviewEmptyCtaBar } from '@/components/ui/AiOverviewShell';
import { ScrollableOverviewViewport } from '@/components/ui/ScrollableOverviewViewport';
import type { Session } from 'next-auth';
import type { OpportunityWithRelations } from '@/components/pipeline/KanbanCard';
import type {
  AiAdvisorActionType,
  AiOverviewSourceKind,
  DealAiOverviewDTO,
} from '@/lib/ai-agent/types';
import { DealAiOverviewCard } from './DealAiOverviewCard';
import type { AiAdvisorLaunchRequest } from './DealAiAdvisorDrawer';

const ActivityRewritePanel = dynamic(
  () => import('./ActivityRewritePanel').then((m) => m.ActivityRewritePanel),
  { ssr: false }
);
import { matchesSmartSearch, prepareSmartSearchQuery } from '@/lib/smart-search';
import { addActivityLog, updateDueDateWithLog } from '@/lib/actions/opportunity';
import {
  type ActivityLogPage,
  type ActivityLogWithRelations,
  replaceOptimisticActivity,
} from '@/lib/pipeline-activity-cache';
import {
  ActivityComment,
  formatShortDueDate,
  MIN_DUE_DATE_REASON_LENGTH,
} from './ActivityCommentItem';
import {
  ActivityUpdateQualityBar,
  type PostSendCoachingFeedback,
} from './ActivityUpdateQualityBar';
import { ChatAttachmentButton } from './ChatAttachmentButton';
import { useDealDraft } from '@/lib/deal-draft-store';
import { rollbackDueDate } from '@/lib/pipeline-delete-rollback';
import {
  createBangkokDate,
  formatBangkokDueDateDisplay,
  isDueDateFulfilled,
  MAX_DUE_DATE_HORIZON_DAYS,
  MAX_LONG_LEAD_DUE_DATE_HORIZON_DAYS,
  MIN_LONG_LEAD_DUE_DATE_REASON_LENGTH,
  toBangkokDateParts,
} from '@/lib/business-days';
import {
  analyzeDueDateTimeline,
  classifyUpdateQuality,
  computeCommentBubbleBadges,
  DUPLICATE_LOOKBACK_LIMIT,
  encodeTierPrefix,
  parseTierPrefix,
  type PreviousCommentRef,
  type UpdateGrade,
  type UpdateQualityReason,
} from '@/lib/pipeline-update-quality';

export interface ActivityFeedTabProps {
  deal: OpportunityWithRelations;
  localActivityLogs: ActivityLogWithRelations[];
  loadActivityLogs: (
    data?: (currentPages?: ActivityLogPage[]) => ActivityLogPage[] | undefined,
    opts?: { revalidate?: boolean }
  ) => Promise<ActivityLogPage[] | undefined>;
  isLoadingLogs: boolean;
  hasMoreLogs: boolean;
  isLoadingMore?: boolean;
  lastLogElementRef?: (node: HTMLDivElement | null) => void;
  rawLocalActivityPages?: ActivityLogPage[];
  aiOverview?: DealAiOverviewDTO | null;
  isLoadingAiOverview?: boolean;
  canDecideAiPlan?: boolean;
  onRefreshAiOverview?: () => Promise<void>;
  onMarkAiHandled?: () => Promise<void>;
  onOverviewUpdated?: (next: DealAiOverviewDTO) => void;
  onOpenAdvisor?: (req: Omit<AiAdvisorLaunchRequest, 'id'>) => void;
  advisorTurnCount?: number;
  onSelectSource?: (source: AiOverviewSourceKind) => void;
  onAdvisorActionExecuted?: (result: {
    actionType: AiAdvisorActionType;
    createdActivityLog?: unknown;
    createdNote?: unknown;
    updatedDeal?: unknown;
  }) => void;
  session: Session | null;
  activitySearchQuery?: string;
  canEditDueDate: boolean;
  onOpenPreview?: (url: string, index?: number, allUrls?: string[]) => void;
  toast: (options: { title: string; description: string; type: 'success' | 'error' | 'warning' | 'info' }) => void;
}

function buildPostSendCoachingMessage(
  grade: UpdateGrade,
  reason: UpdateQualityReason
): string {
  if (grade === 'PROGRESS_27H') {
    return 'Posted • Progress ★ (+27h • up to +1 XP) — Card timer extended for 3 workdays';
  }
  if (grade === 'OUTREACH_27H') {
    return 'Posted • Outreach (+27h • 0 XP) — Card timer extended for 3 workdays';
  }
  if (grade === 'BRIEF_9H') {
    return 'Posted • Follow-up (+9h • 0 XP) — Card timer extended for 1 workday';
  }
  if (reason === 'DUPLICATE') {
    return 'Saved as Note (+0h • 0 XP) — Duplicate update (click ••• > Edit today to add new details)';
  }
  if (reason === 'BOILERPLATE') {
    return 'Saved as Note (+0h • 0 XP) — Generic status text (click ••• > Edit today to upgrade)';
  }
  return 'Saved as Note (+0h • 0 XP) — Short note (click ••• > Edit today to add details & upgrade)';
}

export function ActivityFeedTab({
  deal,
  localActivityLogs,
  loadActivityLogs,
  isLoadingLogs,
  hasMoreLogs,
  isLoadingMore = false,
  lastLogElementRef,
  rawLocalActivityPages,
  aiOverview = null,
  isLoadingAiOverview = false,
  canDecideAiPlan = false,
  onRefreshAiOverview,
  onMarkAiHandled,
  onOverviewUpdated,
  onOpenAdvisor,
  advisorTurnCount = 0,
  onSelectSource,
  onAdvisorActionExecuted,
  session,
  activitySearchQuery = '',
  canEditDueDate,
  onOpenPreview,
  toast,
}: ActivityFeedTabProps) {
  const { mutate } = useSWRConfig();

  // In-Memory Draft Preservation Hook
  const { draft, updateDraft, syncDraftSilent, clearCurrentDraft } = useDealDraft(deal.id, 'activity');

  const [newLog, setNewLog] = useState(draft.text || '');
  const [pendingDueDate, setPendingDueDate] = useState<Date | 'REMOVE' | null>(draft.pendingDueDate || null);
  const [pendingAttachments, setPendingAttachments] = useState<File[]>(draft.pendingAttachments || []);
  const [attachmentPreviewUrls, setAttachmentPreviewUrls] = useState<(string | null)[]>([]);
  const [postSendFeedback, setPostSendFeedback] = useState<PostSendCoachingFeedback | null>(null);

  const [showCalendar, setShowCalendar] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(new Date());
  const [selectedPopupDate, setSelectedPopupDate] = useState<Date | null>(null);

  const [isSubmittingLog, setIsSubmittingLog] = useState(false);
  const [scrollBottomTick, setScrollBottomTick] = useState(0);
  const [dockEl, setDockEl] = useState<HTMLElement | null>(null);

  // Slide-in Rewrite Drawer (AI Advisor Drawer is hosted in EditDealPanel so Gmail/WhatsApp/LINE share it too)
  const [hasOpenedRewrite, setHasOpenedRewrite] = useState(false);
  const [showRewritePanel, setShowRewritePanel] = useState(false);

  const [prevRewriteDealId, setPrevRewriteDealId] = useState(deal.id);
  if (deal.id !== prevRewriteDealId) {
    setPrevRewriteDealId(deal.id);
    setHasOpenedRewrite(false);
    setShowRewritePanel(false);
  }

  useEffect(() => {
    queueMicrotask(() => {
      setDockEl(document.getElementById('deal-panel-activity-dock'));
    });
  }, []);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const calendarRef = useRef<HTMLDivElement>(null);
  const isSubmittingLogRef = useRef(false);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showCoachingFeedback = useCallback((next: PostSendCoachingFeedback) => {
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    setPostSendFeedback(next);
    feedbackTimerRef.current = setTimeout(() => {
      setPostSendFeedback(null);
      feedbackTimerRef.current = null;
    }, 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  // Leak-free ObjectURL management for pending image attachments
  useEffect(() => {
    let cancelled = false;
    if (pendingAttachments.length === 0) {
      queueMicrotask(() => {
        if (!cancelled) setAttachmentPreviewUrls([]);
      });
      return () => {
        cancelled = true;
      };
    }
    const createdUrls = pendingAttachments.map((file) =>
      file.type.startsWith('image/') && typeof URL !== 'undefined' && URL.createObjectURL
        ? URL.createObjectURL(file)
        : null
    );
    queueMicrotask(() => {
      if (!cancelled) setAttachmentPreviewUrls(createdUrls);
    });
    return () => {
      cancelled = true;
      createdUrls.forEach((url) => {
        if (url && typeof URL !== 'undefined' && URL.revokeObjectURL) {
          URL.revokeObjectURL(url);
        }
      });
    };
  }, [pendingAttachments]);

  const adjustTextareaHeight = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(Math.max(el.scrollHeight, 28), 120);
    el.style.height = `${nextHeight}px`;
  };

  // Close calendar popup on click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (calendarRef.current && !calendarRef.current.contains(event.target as Node)) {
        setShowCalendar(false);
      }
    };
    if (showCalendar) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showCalendar]);

  // Hydrate textarea height once on mount
  useEffect(() => {
    if (inputRef.current) {
      adjustTextareaHeight(inputRef.current);
    }
  }, []);

  // File Dropzone configuration
  const onDrop = useCallback(
    (acceptedFiles: File[]) => {
      setPendingAttachments((prev) => {
        const next = [...prev, ...acceptedFiles];
        updateDraft({ pendingAttachments: next });
        return next;
      });
      setTimeout(() => inputRef.current?.focus(), 50);
    },
    [updateDraft]
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    noClick: true,
    noKeyboard: true,
  });

  // Up to 10 recent real top-level comments for O(1) duplicate similarity check (14-day recency aware)
  const recentComparisonComments = useMemo(() => {
    const out: PreviousCommentRef[] = [];
    for (const log of localActivityLogs) {
      if (log.type !== 'COMMENT' || log.parentId) continue;
      if (log.content.startsWith('[DUE DATE:') || log.content.startsWith('[URGENT_')) continue;
      out.push({ content: log.content, createdAt: log.createdAt });
      if (out.length >= DUPLICATE_LOOKBACK_LIMIT) break;
    }
    return out;
  }, [localActivityLogs]);

  // 0ms Live Update Quality Evaluation (Zero-Button AI Auto-Grade)
  const liveQualityEvaluation = useMemo(
    () =>
      classifyUpdateQuality(newLog, {
        hasPendingAttachments: pendingAttachments.length > 0,
        previousCommentsWithMeta: recentComparisonComments,
      }),
    [newLog, pendingAttachments.length, recentComparisonComments]
  );

  // Handle Add Log (Comment & Due Date update)
  const handleAddLog = async () => {
    if (isSubmittingLogRef.current) return;
    if (!newLog.trim() && pendingAttachments.length === 0 && !pendingDueDate) return;

    isSubmittingLogRef.current = true;
    const fakeId = `temp-${Date.now()}`;
    const currentNewLog = newLog;
    const currentDueDate = pendingDueDate;
    const currentAttachments = [...pendingAttachments];
    const optimisticEval = liveQualityEvaluation;
    const createdOptimisticBlobUrls: string[] = [];

    // Format content for instant optimistic display
    let optimisticContent = currentNewLog.trim();
    if (currentDueDate) {
      const dateStr =
        currentDueDate === 'REMOVE'
          ? 'Removed'
          : formatBangkokDueDateDisplay(currentDueDate);
      optimisticContent = `[DUE DATE: ${dateStr}]\nReason: ${optimisticContent || 'No reason provided'}`;
    }

    if (currentAttachments.length > 0) {
      const attachInfo = currentAttachments.map((f) => {
        let previewUrl = 'uploading...';
        if (typeof URL !== 'undefined' && URL.createObjectURL) {
          previewUrl = URL.createObjectURL(f);
          createdOptimisticBlobUrls.push(previewUrl);
        }
        return `[ATTACHMENT:${previewUrl}|${f.name}|${f.type}]`;
      }).join('\n');
      optimisticContent = (optimisticContent + '\n' + attachInfo).trim();
    }

    if (!currentDueDate) {
      optimisticContent = encodeTierPrefix(optimisticContent || 'Updated deal', optimisticEval.grade);
    }

    const optimisticLog = {
      id: fakeId,
      content: optimisticContent,
      type: 'COMMENT',
      createdAt: new Date(),
      opportunityId: deal.id,
      userId: session?.user?.id || '',
      user: {
        id: session?.user?.id || '',
        name: session?.user?.name || '',
        image: session?.user?.image || '',
        email: session?.user?.email || '',
        role: 'GENERAL',
      },
      replies: [],
    } as unknown as ActivityLogWithRelations;

    // 2. Inject into SWR Cache instantly (0ms delay)
    loadActivityLogs(
      (currentPages) => {
        if (!currentPages) return currentPages;
        const newPages = [...currentPages];
        if (newPages[0]) {
          newPages[0] = {
            ...newPages[0],
            data: [optimisticLog, ...newPages[0].data],
          };
        }
        return newPages;
      },
      { revalidate: false }
    );

    if (currentDueDate || optimisticEval.tier !== '0H') {
      mutate(
        (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
        (currentData: OpportunityWithRelations[] | undefined) => {
          if (!currentData) return currentData;
          return currentData.map((opp) => {
            if (opp.id === deal.id) {
              const isDueCleared =
                !currentDueDate && opp.dueDate
                  ? isDueDateFulfilled(opp.dueDate, optimisticLog.createdAt)
                  : false;
              const updatedDueDate = currentDueDate
                ? currentDueDate === 'REMOVE'
                  ? null
                  : currentDueDate
                : isDueCleared
                ? null
                : opp.dueDate;
              return {
                ...opp,
                dueDate: updatedDueDate,
                activityLogs: [optimisticLog, ...(opp.activityLogs || [])],
              };
            }
            return opp;
          });
        },
        { revalidate: false }
      );
    }

    // 3. Clear UI instantly for snappy feel, show coaching feedback, and wipe in-memory draft
    setNewLog('');
    setPendingDueDate(null);
    setPendingAttachments([]);
    setShowCalendar(false);
    clearCurrentDraft();
    setScrollBottomTick((n) => n + 1);
    if (inputRef.current) {
      inputRef.current.value = '';
      adjustTextareaHeight(inputRef.current);
    }
    if (!currentDueDate) {
      showCoachingFeedback({
        tier: optimisticEval.tier,
        grade: optimisticEval.grade,
        message: buildPostSendCoachingMessage(optimisticEval.grade, optimisticEval.reason),
      });
    }

    // 4. Perform heavy lifting in background
    setIsSubmittingLog(true);
    try {
      let attachmentText = '';

      if (currentAttachments.length > 0) {
        const uploadedBlocks = await Promise.all(
          currentAttachments.map(async (file) => {
            const isImage = file.type.startsWith('image/');
            const isCompressibleRaster =
              file.type === 'image/png' ||
              file.type === 'image/jpeg' ||
              file.type === 'image/jpg' ||
              file.type === 'image/webp';
            let fileToUpload: File | Blob = file;
            let uploadFileName = file.name;
            let uploadFileType = file.type;

            if (isCompressibleRaster) {
              try {
                const { default: imageCompression } = await import('browser-image-compression');
                fileToUpload = await imageCompression(file, {
                  maxSizeMB: 0.35,
                  maxWidthOrHeight: 1600,
                  fileType: 'image/webp',
                  initialQuality: 0.82,
                  useWebWorker: true,
                });
                uploadFileName = file.name.replace(/\.(png|jpe?g|webp)$/i, '') + '.webp';
                uploadFileType = fileToUpload.type || 'image/webp';
              } catch {
                fileToUpload = file;
              }
            }

            const fileBase64 = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.readAsDataURL(fileToUpload);
              reader.onload = () => resolve(reader.result as string);
              reader.onerror = (error) => reject(error);
            });

            const response = await fetch('/api/upload/opportunity', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                opportunityId: deal.id,
                fileBase64,
                fileName: uploadFileName,
                fileType: uploadFileType,
                size: fileToUpload.size,
                isRaw: !isImage,
              }),
            });

            const data = await response.json();
            if (data.success && data.attachment?.cloudinaryUrl) {
              return `\n[ATTACHMENT:${data.attachment.cloudinaryUrl}|${uploadFileName}|${uploadFileType}]`;
            }
            return '';
          })
        );
        attachmentText = uploadedBlocks.join('');
      }

      const finalLog = (currentNewLog.trim() + attachmentText).trim() || 'Updated deal';
      const mutationId = `due-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      let persistedLog: ActivityLogWithRelations | null = null;
      let authoritativeDueDate: Date | string | null | undefined = undefined;
      if (currentDueDate === 'REMOVE') {
        const res = await updateDueDateWithLog(deal.id, null, finalLog, mutationId);
        persistedLog = (res?.activityLog as unknown as ActivityLogWithRelations) || null;
        authoritativeDueDate = res?.opp ? res.opp.dueDate : null;
      } else if (currentDueDate instanceof Date) {
        const res = await updateDueDateWithLog(deal.id, currentDueDate, finalLog, mutationId);
        persistedLog = (res?.activityLog as unknown as ActivityLogWithRelations) || null;
        authoritativeDueDate = res?.opp ? res.opp.dueDate : currentDueDate;
      } else {
        persistedLog = (await addActivityLog(deal.id, finalLog)) as ActivityLogWithRelations;
      }

      if (persistedLog) {
        const persistedParsed = !currentDueDate ? parseTierPrefix(persistedLog.content) : null;
        const persistedTier = persistedParsed?.tier ?? null;
        if (persistedParsed && persistedParsed.grade !== optimisticEval.grade) {
          showCoachingFeedback({
            tier: persistedParsed.tier,
            grade: persistedParsed.grade,
            message: buildPostSendCoachingMessage(persistedParsed.grade, optimisticEval.reason),
          });
        }
        loadActivityLogs(
          (pages) => replaceOptimisticActivity(pages, fakeId, persistedLog as ActivityLogWithRelations),
          { revalidate: false }
        );
        if (currentDueDate || persistedTier !== '0H') {
          mutate(
            (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
            (currentData: OpportunityWithRelations[] | undefined) => {
              if (!currentData) return currentData;
              return currentData.map((opp) => {
                if (opp.id === deal.id) {
                  const resolvedDueDate =
                    authoritativeDueDate !== undefined
                      ? authoritativeDueDate
                      : opp.dueDate && isDueDateFulfilled(opp.dueDate, persistedLog!.createdAt)
                      ? null
                      : opp.dueDate;
                  const existingLogs = opp.activityLogs || [];
                  const hasFake = existingLogs.some((l) => l.id === fakeId);
                  const nextLogs = hasFake
                    ? existingLogs.map((l) => (l.id === fakeId ? (persistedLog as unknown as typeof l) : l))
                    : [persistedLog as unknown as (typeof existingLogs)[number], ...existingLogs];
                  return {
                    ...opp,
                    dueDate: resolvedDueDate as Date | null,
                    activityLogs: nextLogs,
                    hasPendingAiPlan: false,
                  };
                }
                return opp;
              });
            },
            { revalidate: false }
          );
        } else if (optimisticEval.tier !== '0H') {
          // Server downgraded to 0H: roll back optimistic board log & dueDate
          mutate(
            (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
            (currentData: OpportunityWithRelations[] | undefined) => {
              if (!currentData) return currentData;
              const restored = rollbackDueDate(currentData, deal.id, deal.dueDate);
              return restored?.map((opp) =>
                opp.id === deal.id ? { ...opp, activityLogs: deal.activityLogs || [] } : opp
              );
            },
            { revalidate: false }
          );
        }
      } else {
        loadActivityLogs();
      }

      void mutate((key) => Array.isArray(key) && key[0] === 'dashboard:leaderboard');

      if (currentAttachments.length > 0 || finalLog.includes('http')) {
        void mutate(['opportunity-shared-media', deal.id]);
      }
    } catch (e) {
      // Revert if error
      setPostSendFeedback(null);
      setNewLog(currentNewLog);
      setPendingDueDate(currentDueDate);
      setPendingAttachments(currentAttachments);
      updateDraft({
        text: currentNewLog,
        pendingDueDate: currentDueDate,
        pendingAttachments: currentAttachments,
      });
      loadActivityLogs();
      mutate(
        (key) => Array.isArray(key) && key[0] === 'pipeline-deals',
        (currentData: OpportunityWithRelations[] | undefined) => {
          if (!currentData) return currentData;
          const restored = rollbackDueDate(currentData, deal.id, deal.dueDate);
          return restored?.map((opp) =>
            opp.id === deal.id ? { ...opp, activityLogs: deal.activityLogs || [] } : opp
          );
        },
        { revalidate: false }
      );
      if (e instanceof Error) {
        toast({ title: 'Error', description: 'Failed to add log: ' + e.message, type: 'error' });
      }
    } finally {
      createdOptimisticBlobUrls.forEach((url) => {
        if (typeof URL !== 'undefined' && URL.revokeObjectURL) {
          URL.revokeObjectURL(url);
        }
      });
      setIsSubmittingLog(false);
      isSubmittingLogRef.current = false;
      if (inputRef.current) {
        adjustTextareaHeight(inputRef.current);
      }
    }
  };

  // Memoized timeline processing (prevents O(N) filtering/grouping on every keystroke)
  const {
    comments,
    latestCommentId,
    latestDueDateLogId,
    postponedCountByLogId,
    bubbleBadgesByLogId,
    groupedComments,
    sortedYears,
  } = useMemo(() => {
    const rawTopLevel = localActivityLogs.filter((log) => log.type === 'COMMENT' && !log.parentId);
    const latestDueId = rawTopLevel.find((log) => log.content.startsWith('[DUE DATE:'))?.id ?? null;

    // Compute smart consecutive Due Date postponement streak & per-bubble XP badges chronologically (oldest -> newest)
    const chronologicalTopLevel = [...rawTopLevel].reverse();
    const timelineItems = chronologicalTopLevel.map((item) => ({
      id: item.id,
      content: item.content,
      createdAt: item.createdAt,
      userId: item.userId,
    }));
    const { postponedCountByLogId: postponedMap } = analyzeDueDateTimeline(timelineItems);
    const bubbleBadgesMap = computeCommentBubbleBadges(timelineItems, {
      dealOwnerId: deal.ownerId,
      dealTopic: deal.topic,
    });

    // Hide retired legacy Manager Call logs from Activity feed
    const visibleTopLevel = rawTopLevel.filter((log) => !log.content.startsWith('[URGENT_CALL:'));
    const newestCommentId = visibleTopLevel[0]?.id ?? null;
    let list = visibleTopLevel;

    const preparedSearch = prepareSmartSearchQuery(activitySearchQuery);
    if (preparedSearch.tokens.length > 0) {
      list = list.filter((log) =>
        matchesSmartSearch([log.content, log.user?.name], preparedSearch)
      );
    }

    // Chronological chat order (oldest at top -> latest at bottom right above Write an update...)
    const orderedList = [...list].reverse();

    const grouped = orderedList.reduce((acc, log) => {
      const year = toBangkokDateParts(new Date(log.createdAt)).year;
      if (!acc[year]) acc[year] = [];
      acc[year].push(log);
      return acc;
    }, {} as Record<number, typeof orderedList>);

    const years = Object.keys(grouped)
      .map(Number)
      .sort((a, b) => a - b);

    return {
      comments: orderedList,
      latestCommentId: newestCommentId,
      latestDueDateLogId: latestDueId,
      postponedCountByLogId: postponedMap,
      bubbleBadgesByLogId: bubbleBadgesMap,
      groupedComments: grouped,
      sortedYears: years,
    };
  }, [
    localActivityLogs,
    activitySearchQuery,
    deal.ownerId,
    deal.topic,
  ]);

  // Standard (45 days) and Long-Lead (180 days) Due Date horizons, extended if Goods Ready / Loading Date is further out
  const { standardMaxDueDateMs, maxAllowedDueDateMs } = useMemo(() => {
    const todayParts = toBangkokDateParts(new Date());
    const todayMidnightMs = createBangkokDate(
      todayParts.year,
      todayParts.month,
      todayParts.date,
      0,
      0,
      0
    ).getTime();
    let stdMs = todayMidnightMs + (MAX_DUE_DATE_HORIZON_DAYS + 1) * 24 * 3600 * 1000 - 1;
    let maxMs = todayMidnightMs + (MAX_LONG_LEAD_DUE_DATE_HORIZON_DAYS + 1) * 24 * 3600 * 1000 - 1;
    const anchorCandidates = [
      deal.goodsReadyDate ? new Date(deal.goodsReadyDate).getTime() : 0,
      deal.goodsLoadingDate ? new Date(deal.goodsLoadingDate).getTime() : 0,
    ];
    const furthestAnchor = Math.max(0, ...anchorCandidates);
    if (furthestAnchor > 0) {
      const shippingMaxMs = furthestAnchor + 7 * 24 * 3600 * 1000;
      stdMs = Math.max(stdMs, shippingMaxMs);
      maxMs = Math.max(maxMs, shippingMaxMs);
    }
    return { standardMaxDueDateMs: stdMs, maxAllowedDueDateMs: maxMs };
  }, [deal.goodsReadyDate, deal.goodsLoadingDate]);

  const activeDueDate =
    pendingDueDate && pendingDueDate !== 'REMOVE'
      ? pendingDueDate
      : !pendingDueDate && deal.dueDate
      ? deal.dueDate
      : null;
  const isDuePending = Boolean(pendingDueDate);
  const isLongLeadDueDate =
    pendingDueDate instanceof Date && pendingDueDate.getTime() > standardMaxDueDateMs;
  const effectiveDueReasonMinLen = isLongLeadDueDate
    ? MIN_LONG_LEAD_DUE_DATE_REASON_LENGTH
    : MIN_DUE_DATE_REASON_LENGTH;
  const dueReasonCurrentLen = isLongLeadDueDate
    ? newLog.replace(/[\s\p{P}]+/gu, '').length
    : newLog.trim().length;
  const isDueValid = isDuePending ? dueReasonCurrentLen >= effectiveDueReasonMinLen : true;
  const hasSubmitContent = isDuePending ? true : newLog.trim().length > 0 || pendingAttachments.length > 0;

  const activityOverviewNode =
    (aiOverview || isLoadingAiOverview) && onRefreshAiOverview && onOverviewUpdated ? (
      <DealAiOverviewCard
        dealId={deal.id}
        companyId={deal.company?.id ?? null}
        companyName={deal.company?.displayName || deal.company?.name || null}
        overview={aiOverview}
        isLoading={isLoadingAiOverview}
        canDecide={canDecideAiPlan}
        hasPendingAiPlan={Boolean(deal.hasPendingAiPlan)}
        activityCount={localActivityLogs.length}
        advisorTurnCount={advisorTurnCount}
        onOpenAdvisor={(req) => onOpenAdvisor?.(req)}
        onMarkHandled={onMarkAiHandled}
        onRefreshOverview={onRefreshAiOverview}
        onOverviewUpdated={onOverviewUpdated}
        onSelectSource={onSelectSource}
        toast={(opts) => toast({ title: opts.title, description: opts.description || '', type: opts.type || 'info' })}
      />
    ) : onOpenAdvisor ? <AiOverviewEmptyCtaBar onOpenAiMode={() => onOpenAdvisor({ mode: 'resume' })} /> : null;

  return (
    <div className="flex-1 flex flex-col min-h-0 h-full">
      {/* Chat-First Split Timeline Container (docked fixed-height AI Overview on top, unobstructed feed below) */}
      <ScrollableOverviewViewport
        topOverview={activityOverviewNode}
        scrollClassName="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 py-3 custom-scrollbar"
        contentClassName="flex flex-col gap-5 min-w-0"
        initialScrollToBottom={true}
        contentLength={comments.length}
        scrollToBottomTrigger={scrollBottomTick}
        preserveScrollOnPrepend={true}
        warpBottomLabel="Jump to latest update"
        resetKey={`${deal.id}:activity`}
      >

      {/* Earlier Updates Infinite Scroll Loader (at TOP since oldest is at top) */}
      {hasMoreLogs && (
        <div ref={lastLogElementRef} className="py-3 flex justify-center">
          {isLoadingMore ? (
            <Loader2 className="w-5 h-5 animate-spin text-[#C7F33C]" />
          ) : (
            <span className="text-xs text-slate-400">Scroll up for earlier updates</span>
          )}
        </div>
      )}

      {/* Feed List */}
      <div className="flex flex-col gap-6 shrink-0">
        {isLoadingLogs && !rawLocalActivityPages ? (
          <div className="flex flex-col gap-6 w-full mt-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="flex gap-3 animate-pulse">
                <div className="w-10 h-10 rounded-full bg-[#3A3B3C] shrink-0" />
                <div className="flex flex-col gap-2 flex-1">
                  <div className="w-3/4 h-16 bg-[#3A3B3C] rounded-2xl rounded-tl-sm" />
                  <div className="w-24 h-3 bg-[#3A3B3C] rounded-full ml-2" />
                </div>
              </div>
            ))}
          </div>
        ) : comments.length === 0 ? (
          <div className="text-center py-10">
            <p className="text-[13px] text-slate-200 font-medium">
              {activitySearchQuery.trim() ? 'No updates found.' : 'No updates yet.'}
            </p>
            <p className="text-xs text-slate-400 mt-1">
              {activitySearchQuery.trim() ? 'Try searching for something else.' : 'Be the first to post an update on this deal.'}
            </p>
          </div>
        ) : (
          sortedYears.map((year) => (
            <div key={year} className="flex flex-col gap-6">
              <div className="flex items-center gap-4">
                <h3 className="font-semibold text-xl text-slate-100">{year}</h3>
                <div className="h-px bg-[#4E4F50] flex-1"></div>
              </div>
              {groupedComments[year].map((log) => (
                <ActivityComment
                  key={log.id}
                  log={log}
                  dealId={deal.id}
                  currentUser={
                    session?.user as unknown as {
                      id: string;
                      name?: string | null;
                      image?: string | null;
                      email?: string | null;
                      role?: string;
                    }
                  }
                  refresh={() => loadActivityLogs()}
                  mutateLogs={loadActivityLogs}
                  searchQuery={activitySearchQuery}
                  activeDealDueDate={deal.dueDate ?? null}
                  isLatest={log.id === latestCommentId}
                  isLatestDueDateLog={log.id === latestDueDateLogId}
                  postponedCount={postponedCountByLogId.get(log.id) || 0}
                  bubbleBadge={bubbleBadgesByLogId.get(log.id)}
                  dealOwnerId={deal.ownerId}
                  dealTopic={deal.topic}
                  onReplyClick={(username) => {
                    setNewLog((prev) => {
                      const next = prev ? `${prev} @${username} ` : `@${username} `;
                      syncDraftSilent({ text: next });
                      return next;
                    });
                    if (inputRef.current) inputRef.current.focus();
                  }}
                  onImageClick={onOpenPreview}
                />
              ))}
            </div>
          ))
        )}
      </div>
      </ScrollableOverviewViewport>

      {/* Sticky Bottom Input Bar (docked in deal-panel-activity-dock for full width) */}
      {(() => {
        const bar = (
          <div className="bg-[#252728] border-t border-[#1C1C1D] shrink-0 z-10 flex flex-col gap-1.5 relative w-full p-2.5 pt-2">
        {/* Mini Calendar Popup */}
        {canEditDueDate && showCalendar && (
          <div
            ref={calendarRef}
            className="absolute bottom-[100%] left-4 mb-2 bg-[#3A3B3C] border border-[#4E4F50] rounded-2xl p-4 z-50 w-[280px]"
          >
            <div className="flex items-center justify-between mb-4">
              <button
                onClick={() =>
                  setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1))
                }
                className="p-1 hover:bg-[#4E4F50] rounded-full text-slate-400 cursor-pointer"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="m15 18-6-6 6-6" />
                </svg>
              </button>
              <span className="font-bold text-slate-100 text-xs">
                {calendarMonth.toLocaleString('en-US', { month: 'long', year: 'numeric' })}
              </span>
              <button
                onClick={() =>
                  setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))
                }
                className="p-1 hover:bg-[#4E4F50] rounded-full text-slate-400 cursor-pointer"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </button>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center mb-2">
              {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((day) => (
                <div key={day} className="text-xs font-bold text-slate-400">
                  {day}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {Array.from({ length: new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1).getDay() }).map(
                (_, i) => (
                  <div key={`empty-${i}`} className="h-8"></div>
                )
              )}
              {Array.from({
                length: new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate(),
              }).map((_, i) => {
                const date = i + 1;
                const calYear = calendarMonth.getFullYear();
                const calMonth = calendarMonth.getMonth();
                const cellDate = createBangkokDate(calYear, calMonth, date, 0, 0, 0);
                const todayParts = toBangkokDateParts(new Date());
                const todayMidnight = createBangkokDate(
                  todayParts.year,
                  todayParts.month,
                  todayParts.date,
                  0,
                  0,
                  0
                );

                const isToday =
                  date === todayParts.date &&
                  calMonth === todayParts.month &&
                  calYear === todayParts.year;
                const isPast = cellDate.getTime() < todayMidnight.getTime();
                const isBeyondMaxHorizon = cellDate.getTime() > maxAllowedDueDateMs;
                const isDisabled = isPast || isBeyondMaxHorizon;
                const selectedParts = selectedPopupDate
                  ? toBangkokDateParts(selectedPopupDate)
                  : null;
                const isSelected =
                  selectedParts?.date === date &&
                  selectedParts?.month === calMonth &&
                  selectedParts?.year === calYear;

                return (
                  <button
                    key={date}
                    onClick={() => {
                      const newDate = createBangkokDate(calYear, calMonth, date, 0, 0, 0);
                      setSelectedPopupDate(newDate);
                    }}
                    disabled={isDisabled}
                    title={
                      isBeyondMaxHorizon
                        ? `Max ${MAX_LONG_LEAD_DUE_DATE_HORIZON_DAYS}-day Due Date horizon`
                        : cellDate.getTime() > standardMaxDueDateMs
                        ? `Long-lead (>45d): requires ${MIN_LONG_LEAD_DUE_DATE_REASON_LENGTH}+ chars reason`
                        : undefined
                    }
                    className={`
                      h-8 rounded-full flex items-center justify-center text-xs font-medium transition-all
                      ${isDisabled ? 'text-slate-600 cursor-not-allowed opacity-50' : 'cursor-pointer'}
                      ${!isDisabled && !isSelected ? 'hover:bg-[#4E4F50] text-slate-300' : ''}
                      ${isToday && !isSelected ? 'border border-[#C7F33C]' : ''}
                      ${isSelected ? 'bg-[#C7F33C] !text-black hover:bg-[#b0d635]' : ''}
                    `}
                  >
                    {date}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-400 mt-3 text-center">
              Due at 17:00 (standard {MAX_DUE_DATE_HORIZON_DAYS}d · long-lead up to {MAX_LONG_LEAD_DUE_DATE_HORIZON_DAYS}d)
            </p>
            <div className="flex gap-2 mt-2.5">
              {deal.dueDate && (
                <button
                  onClick={() => {
                    setPendingDueDate('REMOVE');
                    updateDraft({ pendingDueDate: 'REMOVE' });
                    setShowCalendar(false);
                    setTimeout(() => inputRef.current?.focus(), 50);
                  }}
                  className="flex-1 py-2 rounded-xl text-xs font-bold text-red-400 bg-red-900/30 hover:bg-red-900/50 cursor-pointer"
                >
                  Remove
                </button>
              )}
              <button
                onClick={() => {
                  setPendingDueDate(selectedPopupDate);
                  updateDraft({ pendingDueDate: selectedPopupDate });
                  setShowCalendar(false);
                  setTimeout(() => inputRef.current?.focus(), 50);
                }}
                disabled={!selectedPopupDate}
                className="flex-1 py-2 rounded-xl text-xs font-bold bg-[#C7F33C] text-black hover:bg-[#c3ff00] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {deal.dueDate ? 'Change' : 'Confirm'}
              </button>
            </div>
          </div>
        )}

        {/* Attachments Preview */}
        {pendingAttachments.length > 0 && (
          <div className="px-2 pb-1.5 flex flex-wrap gap-2 items-center">
            {pendingAttachments.map((file, idx) => {
              const isImg = file.type.startsWith('image/');
              const objectUrl = attachmentPreviewUrls[idx] ?? null;
              return (
                <div
                  key={idx}
                  className="relative group/att rounded-lg overflow-hidden border border-[#4E4F50] bg-[#252728] flex items-center justify-center"
                >
                  {isImg && objectUrl ? (
                    <img src={objectUrl} alt="preview" className="h-10 w-10 object-cover" />
                  ) : (
                    <div className="h-10 w-10 flex items-center justify-center text-slate-400">
                      <Paperclip className="w-4 h-4" />
                    </div>
                  )}
                  <button
                    onClick={() => {
                      setPendingAttachments((prev) => {
                        const next = prev.filter((_, i) => i !== idx);
                        updateDraft({ pendingAttachments: next });
                        return next;
                      });
                    }}
                    className="absolute -top-1 -right-1 bg-red-500 text-white rounded-full p-0.5 opacity-0 group-hover/att:opacity-100 transition-opacity scale-75 hover:scale-100 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Zero-Button AI Auto-Grade Live Meter + Post-Send Coaching Banner */}
        <ActivityUpdateQualityBar
          evaluation={liveQualityEvaluation}
          isVisible={!pendingDueDate}
          postSendFeedback={!pendingDueDate ? postSendFeedback : null}
          onDismissFeedback={() => setPostSendFeedback(null)}
        />

        {/* Due Date Mode Banner */}
        {pendingDueDate && (
          <div className="flex items-center justify-between px-3 py-1.5 bg-[#C7F33C]/10 border border-[#C7F33C]/30 rounded-xl text-[#C7F33C] text-xs font-semibold animate-in fade-in">
            <div className="flex items-center gap-2 min-w-0">
              <BellRing className="w-3.5 h-3.5 text-[#C7F33C] shrink-0 animate-pulse" />
              <span className="truncate">
                {pendingDueDate === 'REMOVE'
                  ? 'Remove Due Date'
                  : `Due Date: ${formatBangkokDueDateDisplay(pendingDueDate)}`}
                <span className="text-slate-300 font-normal ml-1.5">
                  ({isLongLeadDueDate
                    ? `Long-lead >${MAX_DUE_DATE_HORIZON_DAYS}d: min ${effectiveDueReasonMinLen} chars reason`
                    : `Provide at least ${effectiveDueReasonMinLen} characters`}
                  {newLog.trim().length > 0 ? (
                    isDueValid ? (
                      <span className="text-[#C7F33C] ml-1 font-bold">✓</span>
                    ) : (
                      <span className="text-amber-400 ml-1 font-mono">
                        {dueReasonCurrentLen}/{effectiveDueReasonMinLen}
                      </span>
                    )
                  ) : null}
                  )
                </span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setPendingDueDate(null);
                updateDraft({ pendingDueDate: null });
              }}
              className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0 ml-2"
              title="Cancel Due Date"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Auto-expanding Chat Input */}
        <div
          {...getRootProps()}
          className={`flex items-end gap-1 bg-[#3A3B3C] px-2 py-1.5 border rounded-xl transition-all ${
            pendingDueDate
              ? 'border-[#C7F33C] bg-[#292e21]'
              : isDragActive
              ? 'border-[#C7F33C] bg-[#4E4F50]'
              : 'border-[#4E4F50] focus-within:border-[#C7F33C]'
          }`}
        >
          <input {...getInputProps()} />

          {/* Left Action Buttons: Attach, Due Date, Rewriter */}
          <div className="flex items-center shrink-0 h-7 self-end">
            {session?.user?.id && (
              <ChatAttachmentButton
                onFileSelect={(files) => {
                  setPendingAttachments((prev) => {
                    const next = [...prev, ...files];
                    updateDraft({ pendingAttachments: next });
                    return next;
                  });
                }}
              />
            )}
            {canEditDueDate && (
              <button
                type="button"
                onClick={() => setShowCalendar(!showCalendar)}
                title={activeDueDate ? `Due: ${formatShortDueDate(activeDueDate)} (Click to change)` : 'Set Due Date'}
                className={`h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  pendingDueDate === 'REMOVE'
                    ? 'bg-red-500/20 text-red-400 border border-red-500/40 text-xs px-2.5 gap-1.5'
                    : activeDueDate
                    ? 'bg-[#C7F33C] text-black font-bold text-xs px-2.5 gap-1.5'
                    : 'w-7 px-0 hover:bg-[#4E4F50] text-slate-300'
                }`}
              >
                <BellRing className="w-3.5 h-3.5 shrink-0" />
                {pendingDueDate === 'REMOVE' ? (
                  <span className="whitespace-nowrap tracking-tight font-semibold">Remove Due</span>
                ) : activeDueDate ? (
                  <span className="whitespace-nowrap tracking-tight">{formatShortDueDate(activeDueDate)}</span>
                ) : null}
              </button>
            )}
            {canDecideAiPlan && (
              <button
                type="button"
                onClick={() => {
                  setHasOpenedRewrite(true);
                  setShowRewritePanel(true);
                }}
                title="Open Rewrite to Activity drawer"
                className={`h-7 px-2 rounded-full flex items-center gap-1 transition-colors cursor-pointer text-[11px] font-medium ml-0.5 ${
                  showRewritePanel
                    ? 'bg-[#23437D] text-[#E8F0FE]'
                    : 'bg-[#28292C] hover:bg-[#4E4F50] text-slate-200'
                }`}
              >
                <GeminiIcon className="w-3 h-3 text-[#8AB4F8] shrink-0" />
                <span>Rewrite</span>
              </button>
            )}
          </div>

          {/* Auto-adjusting Textarea */}
          <textarea
            ref={inputRef}
            rows={1}
            value={newLog}
            onChange={(e) => {
              const val = e.target.value;
              setNewLog(val);
              syncDraftSilent({ text: val });
              adjustTextareaHeight(e.target);
            }}
            onPaste={(e) => {
              if (!session?.user?.id) return;
              const items = e.clipboardData?.items;
              if (!items || items.length === 0) return;
              const plainText = e.clipboardData.getData('text/plain');
              if (plainText && plainText.trim().length > 0) return;

              const pastedImages: File[] = [];
              for (let i = 0; i < items.length; i++) {
                const item = items[i];
                if (item.kind === 'file' && item.type.startsWith('image/')) {
                  const blob = item.getAsFile();
                  if (blob) {
                    const ext = item.type === 'image/jpeg' ? 'jpg' : item.type === 'image/webp' ? 'webp' : 'png';
                    const namedFile = new File([blob], `screenshot-${Date.now()}-${i + 1}.${ext}`, {
                      type: item.type || 'image/png',
                    });
                    pastedImages.push(namedFile);
                  }
                }
              }

              if (pastedImages.length > 0) {
                e.preventDefault();
                setPendingAttachments((prev) => {
                  const next = [...prev, ...pastedImages];
                  updateDraft({ pendingAttachments: next });
                  return next;
                });
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (e.shiftKey) {
                  setTimeout(() => adjustTextareaHeight(inputRef.current), 0);
                  return;
                }
                const isMobileDevice =
                  typeof window !== 'undefined' &&
                  ('ontouchstart' in window || navigator.maxTouchPoints > 0) &&
                  window.innerWidth < 768;

                if (!isMobileDevice) {
                  e.preventDefault();
                  if (isDuePending && !isDueValid) {
                    toast({
                      title: 'Reason required',
                      description: isLongLeadDueDate
                        ? `Long-lead Due Dates (>${MAX_DUE_DATE_HORIZON_DAYS}d) require at least ${effectiveDueReasonMinLen} meaningful characters explaining the schedule.`
                        : `Please provide at least ${effectiveDueReasonMinLen} characters explaining the Due Date change.`,
                      type: 'warning',
                    });
                    inputRef.current?.focus();
                    return;
                  }
                  handleAddLog();
                } else {
                  setTimeout(() => adjustTextareaHeight(inputRef.current), 0);
                }
              }
            }}
            placeholder={isDragActive ? 'Drop files here...' : 'Write an update...'}
            style={{ height: 'auto', minHeight: '28px', maxHeight: '120px' }}
            className="flex-1 bg-transparent border-none pl-1 text-white text-[16px] focus:outline-none placeholder:text-slate-400 min-w-0 resize-none overflow-y-auto leading-5 hide-scrollbar py-1"
          />

          {/* Send Button */}
          {isSubmittingLog ? (
            <div className="w-7 h-7 flex items-center justify-center shrink-0 self-end">
              <Loader2 className="w-4 h-4 animate-spin text-[#C7F33C]" />
            </div>
          ) : hasSubmitContent ? (
            <button
              type="button"
              disabled={isDuePending && !isDueValid}
              onClick={() => {
                if (isDuePending && !isDueValid) {
                  toast({
                    title: 'Reason required',
                    description: isLongLeadDueDate
                      ? `Long-lead Due Dates (>${MAX_DUE_DATE_HORIZON_DAYS}d) require at least ${effectiveDueReasonMinLen} meaningful characters explaining the schedule.`
                      : `Please provide at least ${effectiveDueReasonMinLen} characters explaining the Due Date change.`,
                    type: 'warning',
                  });
                  inputRef.current?.focus();
                  return;
                }
                handleAddLog();
              }}
              className={`w-7 h-7 flex items-center justify-center shrink-0 rounded-full transition-colors cursor-pointer self-end ${
                isDuePending && !isDueValid
                  ? 'text-slate-500 opacity-40 cursor-not-allowed'
                  : 'text-[#C7F33C] hover:bg-black/20'
              }`}
              title={
                isDuePending && !isDueValid
                  ? `Add ${Math.max(1, effectiveDueReasonMinLen - dueReasonCurrentLen)} more characters for Due Date reason`
                  : 'Send (Enter)'
              }
            >
              <Send className="w-4 h-4" />
            </button>
          ) : null}
        </div>
      </div>
    );
    return dockEl ? createPortal(bar, dockEl) : bar;
  })()}

  {/* Slide-in Full-Height Rewrite to Activity Drawer */}
  {hasOpenedRewrite && (
    <ActivityRewritePanel
      isOpen={showRewritePanel}
      dealId={deal.id}
      dealTopic={deal.topic}
      companyName={deal.company?.displayName || deal.company?.name || null}
      initialRawText={newLog.trim()}
      onClose={() => setShowRewritePanel(false)}
      onPostSuccess={(persistedLog) => {
        if (newLog.trim()) {
          setNewLog('');
          clearCurrentDraft();
          if (inputRef.current) inputRef.current.style.height = 'auto';
        }
        onAdvisorActionExecuted?.({
          actionType: 'LOG_ACTIVITY',
          createdActivityLog: persistedLog,
        });
        setScrollBottomTick((n) => n + 1);
      }}
      toast={(opts) =>
        toast({
          title: opts.title,
          description: opts.description || '',
          type: opts.type || 'info',
        })
      }
    />
  )}
</div>
);
}
