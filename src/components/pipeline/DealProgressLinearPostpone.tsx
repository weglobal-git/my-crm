"use client";

import React, { useState, useEffect } from "react";
import {
  Check,
  Loader2,
  Calendar,
  CalendarCheck2,
  CalendarClock,
  FileText,
  ArrowRight,
  Trophy,
  XCircle,
  Flag,
  Lock,
  RefreshCw,
  ChevronRight,
  Plus,
  X,
  User,
  StickyNote,
  Package,
  Factory,
  Ship,
  Clock,
} from "lucide-react";
import type { SaveProgressStepInput } from "@/lib/actions/progress-flow";
import {
  getRoundBranch,
  type PendingMaterialItem,
  type PostponeRoundItem,
  type ProgressStepDTO,
} from "@/lib/progress/flow-types";
import { CalendarDatePicker } from "@/components/ui/CalendarDatePicker";
import { FLAT_TEXTAREA_CLASS, FlatSelect } from "@/components/ui/FormControls";
import {
  WaitingListEditor,
  WaitingListReadOnly,
} from "@/components/pipeline/WaitingListEditor";
import { DepartmentIconBadge } from "@/components/pipeline/ProgressDepartmentIcon";

const MEETING_TIME_OPTIONS = Array.from({ length: 25 }, (_, i) => {
  const hour = Math.floor(i / 2) + 8;
  const min = i % 2 === 0 ? "00" : "30";
  const val = `${String(hour).padStart(2, "0")}:${min}`;
  return { value: val, label: val };
});

export interface LeftRailLabels {
  primary: string;
  secondary: string | null;
}

export interface DealProgressLinearPostponeProps {
  step: ProgressStepDTO;
  isLocked: boolean;
  isFlowEnded: boolean;
  expandAll: boolean;
  flowStatus: string; // 'ACTIVE' | 'WON' | 'LOST' | 'CLOSED'
  flowClosedAt: string | null;
  flowClosedByName: string | null;
  flowCloseReason: string | null;
  step4CompletedAt: string | null;
  isBusy: boolean;
  canSaleAct: boolean;
  isOpsActor: boolean; // true for Factory OR Warehouse OR Admin
  ownDepartmentSide: "SALE" | "OPS" | "BOTH"; // Strict viewer department for composer UI isolation
  ownsSaleDept: boolean;
  ownsOpsDept: boolean;
  equipmentOptions: string[];
  ingredientOptions: string[];
  hasUnackedFactoryDate: boolean;
  externalSignal?: { claimant: "SALE" | "OPS"; nonce: number } | null;
  onNavigateToSaleDeal?: () => void;
  runStepMutation: (
    payload: SaveProgressStepInput,
    successMsg: string
  ) => Promise<boolean>;
  formatShortDate: (iso?: string | null) => string;
  formatCompactDate: (iso?: string | null) => string;
  formatDateTime: (iso?: string | null) => string;
  formatLeftRailDate: (iso?: string | null) => LeftRailLabels;
}

export function DealProgressLinearPostpone({
  step,
  isLocked,
  isFlowEnded,
  expandAll,
  flowStatus,
  flowClosedAt,
  flowClosedByName,
  flowCloseReason,
  isBusy,
  canSaleAct,
  isOpsActor,
  ownDepartmentSide,
  ownsSaleDept,
  ownsOpsDept,
  equipmentOptions,
  ingredientOptions,
  hasUnackedFactoryDate,
  externalSignal,
  onNavigateToSaleDeal,
  runStepMutation,
  formatShortDate,
  formatCompactDate,
  formatDateTime,
  formatLeftRailDate,
}: DealProgressLinearPostponeProps) {
  const rounds: PostponeRoundItem[] = step.data.postponeRounds || [];
  const hasOpenRound = rounds.some((r) => !r.isResolved);

  // Per-round counts for instant glanceable overview
  const opsRoundCount = rounds.filter(
    (r) => getRoundBranch(r) === "FACTORY"
  ).length;
  const saleRoundCount = rounds.length - opsRoundCount;

  // Per-round manual expand/collapse override (for resolved past rounds)
  const [roundExpandedOverrides, setRoundExpandedOverrides] = useState<
    Record<string, boolean>
  >({});

  // Reset overrides whenever global expandAll toggles
  const [prevExpandAll, setPrevExpandAll] = useState(expandAll);
  if (expandAll !== prevExpandAll) {
    setPrevExpandAll(expandAll);
    setRoundExpandedOverrides({});
  }

  // Inline composer for opening a new change round (ONLY shows the viewer's own department fields)
  const [composerClaimant, setComposerClaimant] = useState<
    "SALE" | "OPS" | null
  >(null);

  // Sale open-stage form state
  const [saleOption, setSaleOption] = useState<
    "SCHEDULED" | "INDEFINITE" | "CANCEL"
  >("SCHEDULED");
  const [saleNewDate, setSaleNewDate] = useState("");
  const [saleReason, setSaleReason] = useState("");

  // Factory/Warehouse open-stage form state (same structure as Step 3)
  const [opsMode, setOpsMode] = useState<"ESTIMATE" | "CONFIRMED">("ESTIMATE");
  const [opsEstDate, setOpsEstDate] = useState("");
  const [opsConfDate, setOpsConfDate] = useState("");
  const [opsReason, setOpsReason] = useState("");
  const [opsNote, setOpsNote] = useState("");
  const [opsItems, setOpsItems] = useState<PendingMaterialItem[]>([]);

  // Per-round Step 2 (Counterpart Acknowledgement) form states
  const [opsChoiceByRound, setOpsChoiceByRound] = useState<
    Record<string, "CAN_POSTPONE" | "CANNOT_POSTPONE">
  >({});
  const [opsWarehouseDateByRound, setOpsWarehouseDateByRound] = useState<
    Record<string, string>
  >({});
  const [opsResponseNoteByRound, setOpsResponseNoteByRound] = useState<
    Record<string, string>
  >({});

  // Meeting summary states (Indefinite / Cancel)
  const [meetingDateByRound, setMeetingDateByRound] = useState<
    Record<string, string>
  >({});
  const [meetingTimeByRound, setMeetingTimeByRound] = useState<
    Record<string, string>
  >({});
  const [meetingSummaryByRound, setMeetingSummaryByRound] = useState<
    Record<string, string>
  >({});

  // Open Factory/Warehouse Pending round edit/confirm states
  const [pendingTabByRound, setPendingTabByRound] = useState<
    Record<string, "UPDATE" | "CONFIRM">
  >({});
  const [editEstDateByRound, setEditEstDateByRound] = useState<
    Record<string, string>
  >({});
  const [editReasonByRound, setEditReasonByRound] = useState<
    Record<string, string>
  >({});
  const [editItemsByRound, setEditItemsByRound] = useState<
    Record<string, PendingMaterialItem[]>
  >({});
  const [confirmDateByRound, setConfirmDateByRound] = useState<
    Record<string, string>
  >({});
  const [confirmNoteByRound, setConfirmNoteByRound] = useState<
    Record<string, string>
  >({});

  // Sale Acknowledgement form states
  const [saleAckDateByRound, setSaleAckDateByRound] = useState<
    Record<string, string>
  >({});
  const [saleAckNoteByRound, setSaleAckNoteByRound] = useState<
    Record<string, string>
  >({});

  useEffect(() => {
    if (!externalSignal) return;
    if (externalSignal.claimant === "OPS" && isOpsActor) {
      setComposerClaimant("OPS");
    } else if (externalSignal.claimant === "SALE" && canSaleAct) {
      setComposerClaimant("SALE");
    }
  }, [externalSignal, isOpsActor, canSaleAct]);

  const showNextOpenStage = !isLocked && !isFlowEnded && !hasOpenRound;
  const nextRoundNumber = rounds.length + 1;

  const isWon = flowStatus === "WON";
  const isLost = flowStatus === "LOST";
  const isEnded = isWon || isLost;

  // Hide locked future Zone 2 in default focus mode (show only on Expand All)
  if (isLocked && !expandAll && !isEnded) {
    return null;
  }

  return (
    <div id={`progress-linear-postpone-${step.id}`} className="space-y-2.5">
      {/* ===== ZONE 2 HEADER: MONOCHROME ICON OVERVIEW ===== */}
      <div className="flex items-center justify-between gap-2 px-1 pt-1">
        <div className="flex items-center gap-1.5 min-w-0">
          {isLocked ? (
            <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          ) : (
            <RefreshCw
              className={`w-3.5 h-3.5 shrink-0 ${
                hasOpenRound ? "text-white" : "text-slate-400"
              }`}
            />
          )}
          <span
            className={`text-xs font-semibold truncate ${
              isLocked ? "text-slate-500" : "text-white"
            }`}
          >
            รอบขอเปลี่ยนแปลง / แก้ไข
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0 text-[11px] tabular-nums">
          {isLocked ? (
            <span className="text-[10px] text-slate-500">รอจบขั้นตอนปกติ</span>
          ) : rounds.length > 0 ? (
            <>
              {opsRoundCount > 0 && (
                <span
                  className="inline-flex items-center gap-1 text-slate-200 font-medium"
                  title={`Factory / Warehouse ขอแก้ไข ${opsRoundCount} รอบ`}
                >
                  <Factory className="w-3.5 h-3.5 text-white" />
                  {opsRoundCount}
                </span>
              )}
              {saleRoundCount > 0 && (
                <span
                  className="inline-flex items-center gap-1 text-slate-200 font-medium"
                  title={`Export ขอแก้ไข ${saleRoundCount} รอบ`}
                >
                  <Ship className="w-3.5 h-3.5 text-white" />
                  {saleRoundCount}
                </span>
              )}
              <span className="text-slate-400">· {rounds.length} รอบ</span>
            </>
          ) : (
            <span className="text-[10px] text-slate-500">ยังไม่มีการแก้ไข</span>
          )}
        </div>
      </div>

      {/* ===== ROUND-BY-ROUND CARDS (Smooth Slide-In / Slide-Out + Zero Header Shift) ===== */}
      {!isLocked &&
        rounds.map((round, idx) => {
          const roundNo = round.roundNumber || idx + 1;
          const branch = getRoundBranch(round);
          const isSaleInitiated = branch === "CUSTOMER";
          const isResolved = Boolean(round.isResolved);

          const isExpanded = !isResolved
            ? true
            : roundExpandedOverrides[round.id] ?? expandAll;

          const toggleRound = () => {
            if (!isResolved) return;
            setRoundExpandedOverrides((prev) => ({
              ...prev,
              [round.id]: !isExpanded,
            }));
          };

          const isOpsPendingEstimate =
            !isSaleInitiated &&
            (round.factoryDelayStage || "PENDING_MATERIALS") ===
              "PENDING_MATERIALS";
          const isInitiatorCompleted = !isOpsPendingEstimate;

          const initiatorLeft = isOpsPendingEstimate
            ? {
                primary: "Est.",
                secondary: formatCompactDate(
                  round.estimatedReadyDate || round.createdAt
                ),
              }
            : formatLeftRailDate(
                isSaleInitiated
                  ? round.createdAt
                  : round.factoryConfirmedAt || round.createdAt
              );

          const isResponseLocked = isOpsPendingEstimate;
          const isResponseCompleted = isResolved;

          const responseCompletedAt = isSaleInitiated
            ? round.warehouseRecordedAt ||
              round.factoryDecidedAt ||
              round.meetingRecordedAt
            : round.exportConfirmedAt;

          const responseActivatedAt = isSaleInitiated
            ? round.createdAt
            : round.factoryConfirmedAt || round.createdAt;

          const responseLeft = isResponseCompleted
            ? formatLeftRailDate(responseCompletedAt)
            : isResponseLocked
            ? { primary: "", secondary: null }
            : {
                primary: "Active",
                secondary: responseActivatedAt
                  ? formatCompactDate(responseActivatedAt)
                  : null,
              };

          const compactBadgeText = isSaleInitiated
            ? round.postponeType === "SCHEDULED"
              ? formatCompactDate(
                  round.warehouseStockInDate || round.newLoadingDate
                )
              : round.postponeType === "CANCEL"
              ? "ยกเลิก"
              : "ไม่มีกำหนด"
            : isOpsPendingEstimate
            ? `Est. ${formatCompactDate(round.estimatedReadyDate)}`
            : formatCompactDate(round.confirmedReadyDate);

          // Pending Factory/Warehouse edit states
          const pendingTab = pendingTabByRound[round.id] || "CONFIRM";
          const editEstVal =
            editEstDateByRound[round.id] !== undefined
              ? editEstDateByRound[round.id]
              : round.estimatedReadyDate || "";
          const editReasonVal =
            editReasonByRound[round.id] !== undefined
              ? editReasonByRound[round.id]
              : round.reason || "";
          const editItemsVal =
            editItemsByRound[round.id] !== undefined
              ? editItemsByRound[round.id]
              : round.pendingItems || [];
          const confDateVal =
            confirmDateByRound[round.id] !== undefined
              ? confirmDateByRound[round.id]
              : round.estimatedReadyDate || "";
          const confNoteVal = confirmNoteByRound[round.id] || "";

          const salePostponeBadge =
            round.postponeType === "SCHEDULED"
              ? `เลื่อนวันโหลด · ${formatShortDate(round.newLoadingDate)}`
              : round.postponeType === "CANCEL"
              ? "ยกเลิกการโหลด"
              : "เลื่อนไม่มีกำหนด";

          const opsChoiceVal = opsChoiceByRound[round.id] || "CAN_POSTPONE";
          const opsWarehouseDateVal = opsWarehouseDateByRound[round.id] || "";
          const opsRespNoteVal = opsResponseNoteByRound[round.id] || "";

          const roundHeaderBadgeState = isResolved
            ? "completed"
            : isOpsPendingEstimate
            ? "pending"
            : "active";

          const isMyInitiatedRound =
            (isSaleInitiated && ownsSaleDept) ||
            (!isSaleInitiated && ownsOpsDept);
          const isMyResponseStep =
            (isSaleInitiated && ownsOpsDept) ||
            (!isSaleInitiated && ownsSaleDept);
          const isWaitingOnMyDept =
            !isResolved &&
            ((!isSaleInitiated && isOpsPendingEstimate && ownsOpsDept) ||
              (!isResponseLocked && isMyResponseStep));

          return (
            <div
              key={round.id}
              className={`rounded-xl border bg-[#252728] overflow-hidden transition-colors ${
                isWaitingOnMyDept
                  ? "border-[#C7F33C]/55"
                  : !isResolved
                  ? "border-slate-300/60"
                  : "border-[#3A3B3C]"
              }`}
            >
              {/* Fixed Round Card Header (Click ANYWHERE on row to expand/collapse; 0px shift!) */}
              <button
                type="button"
                onClick={toggleRound}
                disabled={!isResolved}
                aria-expanded={isExpanded}
                className={`w-full min-h-[46px] px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors ${
                  isResolved
                    ? "hover:bg-[#3A3B3C]/45 cursor-pointer"
                    : "cursor-default"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <DepartmentIconBadge
                    kind={isSaleInitiated ? "EXPORT" : "FACTORY"}
                    state={roundHeaderBadgeState}
                    isOwnDept={isMyInitiatedRound}
                    size="sm"
                  />

                  <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                    <span
                      className={`text-xs font-semibold shrink-0 ${
                        isMyInitiatedRound ? "text-[#C7F33C]" : "text-white"
                      }`}
                    >
                      รอบที่ {roundNo}
                    </span>
                    <span className="text-[11px] text-slate-300 truncate inline-flex items-center gap-1">
                      <span
                        className={isMyInitiatedRound ? "text-[#C7F33C]/85" : ""}
                      >
                        {isSaleInitiated ? "Export" : "Factory"}
                      </span>
                      <ArrowRight className="w-2.5 h-2.5 text-slate-500 shrink-0" />
                      <span
                        className={
                          isMyResponseStep
                            ? "text-[#C7F33C]/85 font-medium"
                            : "text-slate-400"
                        }
                      >
                        {isSaleInitiated ? "Factory/WH" : "Export"}
                      </span>
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {compactBadgeText && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-slate-200 tabular-nums">
                      <CalendarCheck2 className="w-3 h-3 text-slate-400 shrink-0" />
                      {compactBadgeText}
                    </span>
                  )}

                  {isResolved ? (
                    <ChevronRight
                      className={`w-3.5 h-3.5 transition-transform duration-200 ease-out ${
                        isExpanded
                          ? "rotate-90 text-white"
                          : "text-slate-500"
                      }`}
                    />
                  ) : (
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isWaitingOnMyDept ? "bg-[#C7F33C]" : "bg-white"
                      }`}
                      title="กำลังดำเนินการ"
                    />
                  )}
                </div>
              </button>

              {/* Smooth Slide-In / Slide-Out Round Body */}
              <div
                className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                  isExpanded
                    ? "grid-rows-[1fr] opacity-100"
                    : "grid-rows-[0fr] opacity-0 pointer-events-none"
                }`}
              >
                <div className="overflow-hidden">
                  <div className="px-3 py-2.5 border-t border-[#3A3B3C]">
                    {/* ---- STEP 1 OF ROUND: Initiator Request (Left Icon -> Middle Content -> Right Date/Time) ---- */}
                    <div className="flex items-stretch">
                      <div className="w-7 shrink-0 flex flex-col items-center">
                        <DepartmentIconBadge
                          kind={isSaleInitiated ? "EXPORT" : "FACTORY"}
                          state={isInitiatorCompleted ? "completed" : "pending"}
                          isOwnDept={isMyInitiatedRound}
                          size="sm"
                        />
                        {(!isResponseLocked || expandAll) && (
                          <div
                            className={`w-[2px] flex-1 min-h-[18px] mt-1 ${
                              isInitiatorCompleted
                                ? isMyInitiatedRound
                                  ? "bg-[#C7F33C]/45"
                                  : "bg-slate-200/40"
                                : "bg-[#3A3B3C]"
                            }`}
                          />
                        )}
                      </div>

                      <div
                        className={`flex-1 min-w-0 pl-2.5 ${
                          !isResponseLocked || expandAll ? "pb-4" : "pb-1"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div
                            className={`text-xs font-semibold pt-0.5 ${
                              isMyInitiatedRound
                                ? "text-[#C7F33C]"
                                : "text-white"
                            }`}
                          >
                            {isSaleInitiated
                              ? "Export แจ้งขอเปลี่ยนแปลง"
                              : "Factory / Warehouse แจ้งขอเปลี่ยนแปลง"}
                          </div>
                          {(initiatorLeft.primary ||
                            initiatorLeft.secondary) && (
                            <div className="text-right leading-tight shrink-0 select-none">
                              {initiatorLeft.primary && (
                                <div
                                  className={`text-[11px] tabular-nums whitespace-nowrap ${
                                    isOpsPendingEstimate
                                      ? "text-white font-medium"
                                      : "text-slate-300"
                                  }`}
                                >
                                  {initiatorLeft.primary}
                                </div>
                              )}
                              {initiatorLeft.secondary && (
                                <div className="text-[10px] text-slate-500 mt-0.5 tabular-nums whitespace-nowrap">
                                  {initiatorLeft.secondary}
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Export-initiated Summary */}
                        {isSaleInitiated && (
                          <div className="mt-1.5 text-xs text-slate-300 space-y-1">
                            <div className="inline-flex items-center gap-1.5 font-medium text-white">
                              <CalendarClock className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                              <span>{salePostponeBadge}</span>
                            </div>
                            {round.reason && (
                              <div className="flex items-start gap-1.5 text-slate-400 whitespace-pre-wrap">
                                <StickyNote className="w-3 h-3 text-slate-500 shrink-0 mt-0.5" />
                                <span>{round.reason}</span>
                              </div>
                            )}
                            <div className="flex items-center gap-1 text-[11px] text-slate-500">
                              <User className="w-3 h-3 shrink-0" />
                              <span>
                                {round.createdByName || "Export"} ·{" "}
                                {formatDateTime(round.createdAt)}
                              </span>
                            </div>
                          </div>
                        )}

                        {/* Factory/Warehouse-initiated: Still PENDING Estimate */}
                        {!isSaleInitiated && isOpsPendingEstimate && (
                          <div className="mt-2 space-y-2.5 text-xs">
                            {!isOpsActor || isFlowEnded ? (
                              <div className="space-y-1.5">
                                {round.estimatedReadyDate && (
                                  <div className="inline-flex items-center gap-1.5 text-white font-medium">
                                    <CalendarClock className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                                    <span>
                                      Est.{" "}
                                      {formatShortDate(
                                        round.estimatedReadyDate
                                      )}
                                    </span>
                                  </div>
                                )}
                                {round.reason && (
                                  <div className="flex items-start gap-1.5 text-slate-300 whitespace-pre-wrap">
                                    <StickyNote className="w-3 h-3 text-slate-500 shrink-0 mt-0.5" />
                                    <span>{round.reason}</span>
                                  </div>
                                )}
                                <WaitingListReadOnly
                                  items={round.pendingItems || []}
                                  formatShortDate={formatShortDate}
                                />
                                {!isFlowEnded && (
                                  <div className="inline-flex items-center gap-1.5 text-slate-400">
                                    <Clock className="w-3 h-3 text-slate-500" />
                                    <span>
                                      รอ{" "}
                                      <strong className="text-white">
                                        Factory / Warehouse
                                      </strong>{" "}
                                      ยืนยันวันพร้อม
                                    </span>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div className="space-y-2.5">
                                <div className="flex items-center gap-4 border-b border-[#3A3B3C]">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPendingTabByRound((prev) => ({
                                        ...prev,
                                        [round.id]: "UPDATE",
                                      }))
                                    }
                                    className={`pb-1.5 text-xs font-semibold border-b-2 -mb-px cursor-pointer ${
                                      pendingTab === "UPDATE"
                                        ? "border-white text-white"
                                        : "border-transparent text-slate-400 hover:text-slate-200"
                                    }`}
                                  >
                                    Estimate
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPendingTabByRound((prev) => ({
                                        ...prev,
                                        [round.id]: "CONFIRM",
                                      }))
                                    }
                                    className={`pb-1.5 text-xs font-semibold border-b-2 -mb-px cursor-pointer ${
                                      pendingTab === "CONFIRM"
                                        ? "border-white text-white"
                                        : "border-transparent text-slate-400 hover:text-slate-200"
                                    }`}
                                  >
                                    Confirmed
                                  </button>
                                </div>

                                {pendingTab === "UPDATE" ? (
                                  <div className="space-y-2.5">
                                    <CalendarDatePicker
                                      ariaLabel="Estimate Ready Date"
                                      placeholder="เลือกวันคาดการณ์"
                                      value={editEstVal}
                                      onChange={(val) =>
                                        setEditEstDateByRound((prev) => ({
                                          ...prev,
                                          [round.id]: val,
                                        }))
                                      }
                                    />
                                    <textarea
                                      rows={2}
                                      value={editReasonVal}
                                      onChange={(e) =>
                                        setEditReasonByRound((prev) => ({
                                          ...prev,
                                          [round.id]: e.target.value,
                                        }))
                                      }
                                      placeholder="เหตุผลที่ยังไม่ยืนยันวัน..."
                                      className={FLAT_TEXTAREA_CLASS}
                                    />
                                    <WaitingListEditor
                                      rows={editItemsVal}
                                      onChange={(next) =>
                                        setEditItemsByRound((prev) => ({
                                          ...prev,
                                          [round.id]: next,
                                        }))
                                      }
                                      equipmentOptions={equipmentOptions}
                                      ingredientOptions={ingredientOptions}
                                    />
                                    <button
                                      type="button"
                                      disabled={isBusy || !editEstVal}
                                      onClick={() =>
                                        void runStepMutation(
                                          {
                                            stepId: step.id,
                                            action:
                                              "UPDATE_FACTORY_DELAY_ROUND",
                                            roundId: round.id,
                                            estimatedReadyDate: editEstVal,
                                            reason: editReasonVal,
                                            pendingItems: editItemsVal,
                                          },
                                          `อัปเดต Estimate รอบที่ ${roundNo} แล้ว`
                                        )
                                      }
                                      className="h-8 px-4 rounded-full text-xs font-semibold bg-white text-[#1C1C1D] hover:bg-slate-200 disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
                                    >
                                      {isBusy && (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      )}
                                      บันทึก Estimate
                                    </button>
                                  </div>
                                ) : (
                                  <div className="space-y-2.5">
                                    <CalendarDatePicker
                                      ariaLabel="Confirmed Ready Date"
                                      placeholder="เลือกวันยืนยันพร้อมเข้าคลัง"
                                      value={confDateVal}
                                      onChange={(val) =>
                                        setConfirmDateByRound((prev) => ({
                                          ...prev,
                                          [round.id]: val,
                                        }))
                                      }
                                    />
                                    <textarea
                                      rows={2}
                                      value={confNoteVal}
                                      onChange={(e) =>
                                        setConfirmNoteByRound((prev) => ({
                                          ...prev,
                                          [round.id]: e.target.value,
                                        }))
                                      }
                                      placeholder="หมายเหตุ (ถ้ามี)..."
                                      className={FLAT_TEXTAREA_CLASS}
                                    />
                                    <button
                                      type="button"
                                      disabled={isBusy || !confDateVal}
                                      onClick={() =>
                                        void runStepMutation(
                                          {
                                            stepId: step.id,
                                            action:
                                              "CONFIRM_FACTORY_DELAY_DATE",
                                            roundId: round.id,
                                            confirmedReadyDate: confDateVal,
                                            pendingItems: editItemsVal,
                                            factoryNote: confNoteVal,
                                          },
                                          `ยืนยันวันพร้อมเข้าคลัง (รอบที่ ${roundNo}) แล้ว`
                                        )
                                      }
                                      className="h-8 px-4 rounded-full text-xs font-semibold bg-white text-[#1C1C1D] hover:bg-slate-200 disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
                                    >
                                      {isBusy ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                                      )}
                                      ยืนยันวันพร้อมเข้าคลัง
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Factory/Warehouse-initiated Completed Summary */}
                        {!isSaleInitiated && !isOpsPendingEstimate && (
                          <div className="mt-1.5 text-xs text-slate-300 space-y-1">
                            <div className="inline-flex items-center gap-1.5">
                              <CalendarCheck2 className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                              <span className="text-white font-medium">
                                {formatShortDate(round.confirmedReadyDate)}
                              </span>
                              {round.previousReadyDate && (
                                <span className="text-[11px] text-slate-500 line-through">
                                  {formatShortDate(round.previousReadyDate)}
                                </span>
                              )}
                            </div>
                            {round.reason && (
                              <div className="flex items-start gap-1.5 text-slate-400 whitespace-pre-wrap">
                                <StickyNote className="w-3 h-3 text-slate-500 shrink-0 mt-0.5" />
                                <span>{round.reason}</span>
                              </div>
                            )}
                            {round.factoryNote && (
                              <div className="text-slate-400 whitespace-pre-wrap pl-4">
                                {round.factoryNote}
                              </div>
                            )}
                            {round.pendingItems &&
                              round.pendingItems.length > 0 && (
                                <WaitingListReadOnly
                                  items={round.pendingItems}
                                  formatShortDate={formatShortDate}
                                />
                              )}
                            <div className="flex items-center gap-1 text-[11px] text-slate-500">
                              <User className="w-3 h-3 shrink-0" />
                              <span>
                                {round.factoryConfirmedByName ||
                                  round.createdByName ||
                                  "Factory / Warehouse"}{" "}
                                ·{" "}
                                {formatDateTime(
                                  round.factoryConfirmedAt || round.createdAt
                                )}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* ---- STEP 2 OF ROUND: Counterpart Acknowledgement (Left Icon -> Middle Content -> Right Date/Time) ---- */}
                    {(!isResponseLocked || expandAll) && (
                      <div className="flex items-stretch">
                        <div className="w-7 shrink-0 flex flex-col items-center">
                          <DepartmentIconBadge
                            kind={isSaleInitiated ? "FACTORY" : "EXPORT"}
                            state={
                              isResponseCompleted
                                ? "completed"
                                : isResponseLocked
                                ? "locked"
                                : "active"
                            }
                            isOwnDept={isMyResponseStep}
                            size="sm"
                          />
                        </div>

                        <div className="flex-1 min-w-0 pl-2.5 pb-0.5">
                          <div className="flex items-start justify-between gap-2">
                            <div
                              className={`text-xs font-semibold pt-0.5 ${
                                isResponseLocked
                                  ? "text-slate-500"
                                  : isMyResponseStep
                                  ? "text-[#C7F33C]"
                                  : "text-white"
                              }`}
                            >
                              {isSaleInitiated
                                ? round.postponeType === "SCHEDULED"
                                  ? "Factory / Warehouse รับทราบ"
                                  : "ข้อสรุป / ประชุมร่วมกัน"
                                : "Export รับทราบและแจ้งลูกค้า"}
                            </div>
                            {(responseLeft.primary ||
                              responseLeft.secondary) && (
                              <div className="text-right leading-tight shrink-0 select-none">
                                {responseLeft.primary && (
                                  <div
                                    className={`text-[11px] tabular-nums whitespace-nowrap ${
                                      isResponseCompleted
                                        ? "text-slate-300"
                                        : isMyResponseStep
                                        ? "text-[#C7F33C] font-medium"
                                        : "text-white font-medium"
                                    }`}
                                  >
                                    {responseLeft.primary}
                                  </div>
                                )}
                                {responseLeft.secondary && (
                                  <div className="text-[10px] text-slate-500 mt-0.5 tabular-nums whitespace-nowrap">
                                    {responseLeft.secondary}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Case 1: Export initiated -> Factory / Warehouse Response */}
                          {isSaleInitiated &&
                            (isResponseCompleted ? (
                              <div className="mt-1.5 text-xs text-slate-300 space-y-1">
                                {round.postponeType === "SCHEDULED" ? (
                                  <>
                                    <div className="inline-flex items-center gap-1.5 font-medium text-white">
                                      <Package className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                                      <span>
                                        {formatShortDate(
                                          round.warehouseStockInDate
                                        )}
                                      </span>
                                      {round.factoryChoice && (
                                        <span className="text-[11px] text-slate-400 font-normal">
                                          ·{" "}
                                          {round.factoryChoice ===
                                          "CAN_POSTPONE"
                                            ? "เลื่อนผลิตได้"
                                            : "เข้าคลังตามกำหนด"}
                                        </span>
                                      )}
                                    </div>
                                    {(round.factoryNote ||
                                      round.warehouseNote) && (
                                      <div className="flex items-start gap-1.5 text-slate-400 whitespace-pre-wrap">
                                        <StickyNote className="w-3 h-3 text-slate-500 shrink-0 mt-0.5" />
                                        <span>
                                          {round.factoryNote ||
                                            round.warehouseNote}
                                        </span>
                                      </div>
                                    )}
                                    <div className="flex items-center gap-1 text-[11px] text-slate-500">
                                      <User className="w-3 h-3 shrink-0" />
                                      <span>
                                        {round.factoryDecidedByName ||
                                          round.warehouseRecordedByName ||
                                          "Factory / Warehouse"}{" "}
                                        · {formatDateTime(responseCompletedAt)}
                                      </span>
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <div className="flex items-center gap-1.5 text-white font-medium">
                                      <FileText className="w-3.5 h-3.5 text-slate-300" />
                                      <span>
                                        {round.meetingDateTime
                                          ? formatDateTime(
                                              round.meetingDateTime
                                            )
                                          : "บันทึกข้อสรุป"}
                                      </span>
                                    </div>
                                    <div className="text-slate-200 whitespace-pre-wrap">
                                      {round.meetingSummary}
                                    </div>
                                    <div className="flex items-center gap-1 text-[11px] text-slate-500">
                                      <User className="w-3 h-3 shrink-0" />
                                      <span>
                                        {round.meetingRecordedByName || "Team"}{" "}
                                        ·{" "}
                                        {formatDateTime(
                                          round.meetingRecordedAt
                                        )}
                                      </span>
                                    </div>
                                  </>
                                )}
                              </div>
                            ) : isFlowEnded ? null : round.postponeType ===
                              "SCHEDULED" ? (
                              isOpsActor ? (
                                <div className="mt-2.5 space-y-2.5">
                                  <div className="flex items-center gap-4 border-b border-[#3A3B3C]">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setOpsChoiceByRound((prev) => ({
                                          ...prev,
                                          [round.id]: "CAN_POSTPONE",
                                        }))
                                      }
                                      className={`pb-1.5 text-xs font-semibold border-b-2 -mb-px cursor-pointer ${
                                        opsChoiceVal === "CAN_POSTPONE"
                                          ? "border-white text-white"
                                          : "border-transparent text-slate-400 hover:text-slate-200"
                                      }`}
                                    >
                                      เลื่อนผลิตได้
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setOpsChoiceByRound((prev) => ({
                                          ...prev,
                                          [round.id]: "CANNOT_POSTPONE",
                                        }))
                                      }
                                      className={`pb-1.5 text-xs font-semibold border-b-2 -mb-px cursor-pointer ${
                                        opsChoiceVal === "CANNOT_POSTPONE"
                                          ? "border-white text-white"
                                          : "border-transparent text-slate-400 hover:text-slate-200"
                                      }`}
                                    >
                                      เข้าคลังตามกำหนด
                                    </button>
                                  </div>

                                  <CalendarDatePicker
                                    ariaLabel="New Warehouse Ready Date"
                                    placeholder="เลือกวันของเข้าคลังใหม่ *"
                                    value={opsWarehouseDateVal}
                                    onChange={(val) =>
                                      setOpsWarehouseDateByRound((prev) => ({
                                        ...prev,
                                        [round.id]: val,
                                      }))
                                    }
                                  />

                                  <textarea
                                    rows={2}
                                    value={opsRespNoteVal}
                                    onChange={(e) =>
                                      setOpsResponseNoteByRound((prev) => ({
                                        ...prev,
                                        [round.id]: e.target.value,
                                      }))
                                    }
                                    placeholder="หมายเหตุ (ถ้ามี)..."
                                    className={FLAT_TEXTAREA_CLASS}
                                  />

                                  <button
                                    type="button"
                                    disabled={isBusy || !opsWarehouseDateVal}
                                    onClick={() =>
                                      void runStepMutation(
                                        {
                                          stepId: step.id,
                                          action: "FACTORY_POSTPONE_DECISION",
                                          roundId: round.id,
                                          factoryChoice: opsChoiceVal,
                                          warehouseStockInDate:
                                            opsWarehouseDateVal,
                                          factoryNote: opsRespNoteVal,
                                        },
                                        `รับทราบและบันทึกวันเข้าคลังใหม่ (รอบที่ ${roundNo}) แล้ว`
                                      )
                                    }
                                    className={`h-8 px-4 rounded-full text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer ${
                                      isMyResponseStep
                                        ? "bg-[#C7F33C] text-[#1C1C1D] hover:bg-[#b8e234]"
                                        : "bg-white text-[#1C1C1D] hover:bg-slate-200"
                                    }`}
                                  >
                                    {isBusy ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                                    )}
                                    รับทราบและบันทึกวันเข้าคลัง
                                  </button>
                                </div>
                              ) : (
                                <div className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-slate-400">
                                  <Clock className="w-3 h-3 text-slate-500" />
                                  <span>
                                    รอ{" "}
                                    <strong className="text-white">
                                      Factory / Warehouse
                                    </strong>{" "}
                                    รับทราบ
                                  </span>
                                </div>
                              )
                            ) : canSaleAct || isOpsActor ? (
                              <div className="mt-2.5 space-y-2.5">
                                <div className="grid grid-cols-2 gap-2">
                                  <CalendarDatePicker
                                    ariaLabel="Meeting Date"
                                    placeholder="วันประชุม"
                                    value={meetingDateByRound[round.id] || ""}
                                    onChange={(val) =>
                                      setMeetingDateByRound((prev) => ({
                                        ...prev,
                                        [round.id]: val,
                                      }))
                                    }
                                  />
                                  <FlatSelect
                                    ariaLabel="Meeting Time"
                                    value={
                                      meetingTimeByRound[round.id] || "10:00"
                                    }
                                    options={MEETING_TIME_OPTIONS}
                                    onChange={(val) =>
                                      setMeetingTimeByRound((prev) => ({
                                        ...prev,
                                        [round.id]: val,
                                      }))
                                    }
                                  />
                                </div>
                                <textarea
                                  rows={2}
                                  value={meetingSummaryByRound[round.id] || ""}
                                  onChange={(e) =>
                                    setMeetingSummaryByRound((prev) => ({
                                      ...prev,
                                      [round.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="สรุปผลการประชุม / แนวทางจัดการ *"
                                  className={FLAT_TEXTAREA_CLASS}
                                />
                                <button
                                  type="button"
                                  disabled={
                                    isBusy ||
                                    !(
                                      meetingSummaryByRound[round.id] || ""
                                    ).trim()
                                  }
                                  onClick={() => {
                                    const mDate = meetingDateByRound[round.id];
                                    const mTime =
                                      meetingTimeByRound[round.id] || "10:00";
                                    const combinedIso = mDate
                                      ? `${mDate}T${mTime}:00+07:00`
                                      : new Date().toISOString();
                                    void runStepMutation(
                                      {
                                        stepId: step.id,
                                        action: "RECORD_MEETING_SUMMARY",
                                        roundId: round.id,
                                        meetingDateTime: combinedIso,
                                        meetingSummary:
                                          meetingSummaryByRound[round.id],
                                      },
                                      `บันทึกข้อสรุปรอบที่ ${roundNo} แล้ว`
                                    );
                                  }}
                                  className="h-8 px-4 rounded-full text-xs font-semibold bg-white text-[#1C1C1D] hover:bg-slate-200 disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Calendar className="w-3.5 h-3.5" />
                                  บันทึกข้อสรุป
                                </button>
                              </div>
                            ) : (
                              <div className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-slate-400">
                                <Clock className="w-3 h-3 text-slate-500" />
                                <span>รอสรุปผลประชุม</span>
                              </div>
                            ))}

                          {/* Case 2: Factory/Warehouse initiated -> Export Acknowledgement */}
                          {!isSaleInitiated && !isResponseLocked && (
                            <>
                              {isResponseCompleted ? (
                                <div className="mt-1.5 text-xs text-slate-300 space-y-1">
                                  <div className="inline-flex items-center gap-1.5 text-white font-medium">
                                    <Check className="w-3.5 h-3.5 shrink-0" />
                                    <span>แจ้งลูกค้าแล้ว</span>
                                    {round.exportNewLoadingDate && (
                                      <span className="text-slate-300 font-normal">
                                        ·{" "}
                                        {formatShortDate(
                                          round.exportNewLoadingDate
                                        )}
                                      </span>
                                    )}
                                  </div>
                                  {round.exportNote && (
                                    <div className="flex items-start gap-1.5 text-slate-400 whitespace-pre-wrap">
                                      <StickyNote className="w-3 h-3 text-slate-500 shrink-0 mt-0.5" />
                                      <span>{round.exportNote}</span>
                                    </div>
                                  )}
                                  <div className="flex items-center gap-1 text-[11px] text-slate-500">
                                    <User className="w-3 h-3 shrink-0" />
                                    <span>
                                      {round.exportConfirmedByName || "Export"}{" "}
                                      ·{" "}
                                      {formatDateTime(round.exportConfirmedAt)}
                                    </span>
                                  </div>
                                </div>
                              ) : isFlowEnded ? null : canSaleAct ? (
                                <div className="mt-2.5 space-y-2.5">
                                  {hasUnackedFactoryDate &&
                                    onNavigateToSaleDeal && (
                                      <button
                                        type="button"
                                        onClick={onNavigateToSaleDeal}
                                        className="inline-flex items-center gap-1 text-xs font-semibold text-white hover:underline cursor-pointer"
                                      >
                                        รับวัน{" "}
                                        {formatShortDate(
                                          round.confirmedReadyDate
                                        )}{" "}
                                        ใน Sale Deal{" "}
                                        <ArrowRight className="w-3 h-3" />
                                      </button>
                                    )}

                                  <CalendarDatePicker
                                    ariaLabel="Revised Loading Date"
                                    placeholder="วันโหลดใหม่ (ถ้ามี)"
                                    value={saleAckDateByRound[round.id] || ""}
                                    onChange={(val) =>
                                      setSaleAckDateByRound((prev) => ({
                                        ...prev,
                                        [round.id]: val,
                                      }))
                                    }
                                  />

                                  <textarea
                                    rows={2}
                                    value={saleAckNoteByRound[round.id] || ""}
                                    onChange={(e) =>
                                      setSaleAckNoteByRound((prev) => ({
                                        ...prev,
                                        [round.id]: e.target.value,
                                      }))
                                    }
                                    placeholder="หมายเหตุการแจ้งลูกค้า (ถ้ามี)..."
                                    className={FLAT_TEXTAREA_CLASS}
                                  />

                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void runStepMutation(
                                        {
                                          stepId: step.id,
                                          action:
                                            "EXPORT_CONFIRM_FACTORY_DELAY",
                                          roundId: round.id,
                                          exportNewLoadingDate:
                                            saleAckDateByRound[round.id] ||
                                            null,
                                          exportNote:
                                            saleAckNoteByRound[round.id],
                                        },
                                        `รับทราบและแจ้งลูกค้าแล้ว (รอบที่ ${roundNo})`
                                      )
                                    }
                                    className={`h-8 px-4 rounded-full text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer ${
                                      isMyResponseStep
                                        ? "bg-[#C7F33C] text-[#1C1C1D] hover:bg-[#b8e234]"
                                        : "bg-white text-[#1C1C1D] hover:bg-slate-200"
                                    }`}
                                  >
                                    {isBusy ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                                    )}
                                    รับทราบและแจ้งลูกค้าแล้ว
                                  </button>
                                </div>
                              ) : (
                                <div className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-slate-400">
                                  <Clock className="w-3 h-3 text-slate-500" />
                                  <span>
                                    รอ{" "}
                                    <strong className="text-white">
                                      Export
                                    </strong>{" "}
                                    รับทราบ
                                  </span>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}

      {/* ===== OWN-DEPARTMENT CHANGE REQUEST TRIGGER & ISOLATED FORM ===== */}
      {showNextOpenStage && (canSaleAct || isOpsActor) && (
        <div
          className={`rounded-xl border border-dashed bg-[#252728] p-3 transition-colors ${
            composerClaimant ? "border-[#C7F33C]/55" : "border-[#3A3B3C]"
          }`}
        >
          {composerClaimant === null ? (
            <div className="flex items-center justify-between gap-2 flex-wrap">
              {ownDepartmentSide === "SALE" && canSaleAct && (
                <button
                  type="button"
                  onClick={() => setComposerClaimant("SALE")}
                  className="w-full h-8 px-3 rounded-full border border-[#C7F33C]/50 text-[#C7F33C] hover:bg-[#C7F33C]/10 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Ship className="w-3.5 h-3.5" />
                  <Plus className="w-3 h-3 -ml-0.5" />
                  <span>ขอเปลี่ยนแปลง / แก้ไข (รอบที่ {nextRoundNumber})</span>
                </button>
              )}

              {ownDepartmentSide === "OPS" && isOpsActor && (
                <button
                  type="button"
                  onClick={() => setComposerClaimant("OPS")}
                  className="w-full h-8 px-3 rounded-full border border-[#C7F33C]/50 text-[#C7F33C] hover:bg-[#C7F33C]/10 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Factory className="w-3.5 h-3.5" />
                  <Plus className="w-3 h-3 -ml-0.5" />
                  <span>ขอเปลี่ยนแปลง / แก้ไข (รอบที่ {nextRoundNumber})</span>
                </button>
              )}

              {ownDepartmentSide === "BOTH" && (
                <>
                  <span className="text-[11px] text-slate-400">
                    เปิดรอบที่ {nextRoundNumber}
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {canSaleAct && (
                      <button
                        type="button"
                        onClick={() => setComposerClaimant("SALE")}
                        className={`h-7 px-2.5 rounded-full border text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          ownsSaleDept
                            ? "border-[#C7F33C]/50 text-[#C7F33C] hover:bg-[#C7F33C]/10"
                            : "border-[#4E4F50] text-white hover:bg-[#3A3B3C]"
                        }`}
                      >
                        <Ship className="w-3.5 h-3.5" />
                        <span>Export ขอแก้ไข</span>
                      </button>
                    )}
                    {isOpsActor && (
                      <button
                        type="button"
                        onClick={() => setComposerClaimant("OPS")}
                        className={`h-7 px-2.5 rounded-full border text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          ownsOpsDept
                            ? "border-[#C7F33C]/50 text-[#C7F33C] hover:bg-[#C7F33C]/10"
                            : "border-[#4E4F50] text-white hover:bg-[#3A3B3C]"
                        }`}
                      >
                        <Factory className="w-3.5 h-3.5" />
                        <span>โรงงาน/คลัง ขอแก้ไข</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {/* Isolated Header for Active Department */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <DepartmentIconBadge
                    kind={composerClaimant === "SALE" ? "EXPORT" : "FACTORY"}
                    state="active"
                    isOwnDept={
                      (composerClaimant === "SALE" && ownsSaleDept) ||
                      (composerClaimant === "OPS" && ownsOpsDept)
                    }
                    size="sm"
                  />
                  <span
                    className={`text-xs font-semibold truncate ${
                      (composerClaimant === "SALE" && ownsSaleDept) ||
                      (composerClaimant === "OPS" && ownsOpsDept)
                        ? "text-[#C7F33C]"
                        : "text-white"
                    }`}
                  >
                    รอบที่ {nextRoundNumber} ·{" "}
                    {composerClaimant === "SALE"
                      ? "Export ขอเปลี่ยนแปลง"
                      : "Factory / Warehouse ขอเปลี่ยนแปลง"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setComposerClaimant(null)}
                  className="p-1 text-slate-400 hover:text-white cursor-pointer"
                  title="ปิด"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Export-only Form */}
              {composerClaimant === "SALE" && canSaleAct && (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-4 border-b border-[#3A3B3C] flex-wrap">
                    <button
                      type="button"
                      onClick={() => setSaleOption("SCHEDULED")}
                      className={`pb-1.5 text-xs font-semibold border-b-2 -mb-px cursor-pointer ${
                        saleOption === "SCHEDULED"
                          ? ownsSaleDept
                            ? "border-[#C7F33C] text-[#C7F33C]"
                            : "border-white text-white"
                          : "border-transparent text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      เลื่อนวันโหลด
                    </button>
                    <button
                      type="button"
                      onClick={() => setSaleOption("INDEFINITE")}
                      className={`pb-1.5 text-xs font-semibold border-b-2 -mb-px cursor-pointer ${
                        saleOption === "INDEFINITE"
                          ? ownsSaleDept
                            ? "border-[#C7F33C] text-[#C7F33C]"
                            : "border-white text-white"
                          : "border-transparent text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      ไม่มีกำหนด
                    </button>
                    <button
                      type="button"
                      onClick={() => setSaleOption("CANCEL")}
                      className={`pb-1.5 text-xs font-semibold border-b-2 -mb-px cursor-pointer ${
                        saleOption === "CANCEL"
                          ? "border-red-400 text-red-400"
                          : "border-transparent text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      ยกเลิก
                    </button>
                  </div>

                  {saleOption === "SCHEDULED" && (
                    <CalendarDatePicker
                      ariaLabel="New Loading Date"
                      placeholder="เลือกวันโหลดใหม่ *"
                      value={saleNewDate}
                      onChange={setSaleNewDate}
                    />
                  )}

                  <textarea
                    rows={2}
                    value={saleReason}
                    onChange={(e) => setSaleReason(e.target.value)}
                    placeholder="ระบุเหตุผล *"
                    className={FLAT_TEXTAREA_CLASS}
                  />

                  <button
                    type="button"
                    disabled={
                      isBusy ||
                      !saleReason.trim() ||
                      (saleOption === "SCHEDULED" && !saleNewDate)
                    }
                    onClick={async () => {
                      const ok = await runStepMutation(
                        {
                          stepId: step.id,
                          action: "ADD_POSTPONE_ROUND",
                          postponeType: saleOption,
                          newLoadingDate:
                            saleOption === "SCHEDULED" ? saleNewDate : null,
                          reason: saleReason,
                        },
                        `เปิดรอบที่ ${nextRoundNumber} (Export ขอแก้ไข) แล้ว`
                      );
                      if (ok) {
                        setSaleNewDate("");
                        setSaleReason("");
                        setComposerClaimant(null);
                      }
                    }}
                    className={`h-8 px-4 rounded-full text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer ${
                      ownsSaleDept
                        ? "bg-[#C7F33C] text-[#1C1C1D] hover:bg-[#b8e234]"
                        : "bg-white text-[#1C1C1D] hover:bg-slate-200"
                    }`}
                  >
                    {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    ส่งแจ้ง Factory / Warehouse
                  </button>
                </div>
              )}

              {/* Factory / Warehouse-only Form */}
              {composerClaimant === "OPS" && isOpsActor && (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-4 border-b border-[#3A3B3C]">
                    <button
                      type="button"
                      onClick={() => setOpsMode("ESTIMATE")}
                      className={`pb-1.5 text-xs font-semibold border-b-2 -mb-px cursor-pointer ${
                        opsMode === "ESTIMATE"
                          ? ownsOpsDept
                            ? "border-[#C7F33C] text-[#C7F33C]"
                            : "border-white text-white"
                          : "border-transparent text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      Estimate
                    </button>
                    <button
                      type="button"
                      onClick={() => setOpsMode("CONFIRMED")}
                      className={`pb-1.5 text-xs font-semibold border-b-2 -mb-px cursor-pointer ${
                        opsMode === "CONFIRMED"
                          ? ownsOpsDept
                            ? "border-[#C7F33C] text-[#C7F33C]"
                            : "border-white text-white"
                          : "border-transparent text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      Confirmed
                    </button>
                  </div>

                  {opsMode === "ESTIMATE" ? (
                    <div className="space-y-2.5">
                      <CalendarDatePicker
                        ariaLabel="Estimate Ready Date"
                        placeholder="เลือกวันคาดการณ์ *"
                        value={opsEstDate}
                        onChange={setOpsEstDate}
                      />
                      <textarea
                        rows={2}
                        value={opsReason}
                        onChange={(e) => setOpsReason(e.target.value)}
                        placeholder="เหตุผลที่ยังไม่ยืนยันวัน..."
                        className={FLAT_TEXTAREA_CLASS}
                      />
                      <WaitingListEditor
                        rows={opsItems}
                        onChange={setOpsItems}
                        equipmentOptions={equipmentOptions}
                        ingredientOptions={ingredientOptions}
                      />
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <CalendarDatePicker
                        ariaLabel="Confirmed Ready Date"
                        placeholder="เลือกวันยืนยันพร้อมเข้าคลัง *"
                        value={opsConfDate}
                        onChange={setOpsConfDate}
                      />
                      <textarea
                        rows={2}
                        value={opsReason}
                        onChange={(e) => setOpsReason(e.target.value)}
                        placeholder="ระบุเหตุผลที่เปลี่ยนวัน *"
                        className={FLAT_TEXTAREA_CLASS}
                      />
                      <textarea
                        rows={2}
                        value={opsNote}
                        onChange={(e) => setOpsNote(e.target.value)}
                        placeholder="หมายเหตุเพิ่มเติม (ถ้ามี)..."
                        className={FLAT_TEXTAREA_CLASS}
                      />
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={
                      isBusy ||
                      (opsMode === "ESTIMATE"
                        ? !opsEstDate ||
                          (!opsReason.trim() && opsItems.length === 0)
                        : !opsConfDate || !opsReason.trim())
                    }
                    onClick={async () => {
                      const ok = await runStepMutation(
                        {
                          stepId: step.id,
                          action: "ADD_FACTORY_DELAY_ROUND",
                          factoryDelayMode: opsMode,
                          estimatedReadyDate:
                            opsMode === "ESTIMATE" ? opsEstDate : null,
                          confirmedReadyDate:
                            opsMode === "CONFIRMED" ? opsConfDate : null,
                          reason: opsReason,
                          factoryNote: opsNote,
                          pendingItems: opsMode === "ESTIMATE" ? opsItems : [],
                        },
                        `เปิดรอบที่ ${nextRoundNumber} (Factory / Warehouse ขอแก้ไข) แล้ว`
                      );
                      if (ok) {
                        setOpsEstDate("");
                        setOpsConfDate("");
                        setOpsReason("");
                        setOpsNote("");
                        setOpsItems([]);
                        setComposerClaimant(null);
                      }
                    }}
                    className={`h-8 px-4 rounded-full text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer ${
                      ownsOpsDept
                        ? "bg-[#C7F33C] text-[#1C1C1D] hover:bg-[#b8e234]"
                        : "bg-white text-[#1C1C1D] hover:bg-slate-200"
                    }`}
                  >
                    {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {opsMode === "ESTIMATE"
                      ? "บันทึก Estimate"
                      : "ยืนยันวันใหม่และแจ้ง Export"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ===== TERMINAL NODE: WON / LOST ===== */}
      {(isEnded || expandAll) && (
        <div
          className={`rounded-xl border px-3 py-2.5 flex items-center gap-2.5 ${
            isWon
              ? "border-[#C7F33C]/40 bg-[#C7F33C]/[0.05]"
              : isLost
              ? "border-red-900/60 bg-red-950/20"
              : "border-[#3A3B3C] bg-[#252728]"
          }`}
        >
          <div
            className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
              isWon
                ? "bg-[#C7F33C] text-black"
                : isLost
                ? "bg-red-500 text-white"
                : "border border-[#4E4F50] text-slate-500"
            }`}
          >
            {isWon ? (
              <Trophy className="w-3.5 h-3.5" />
            ) : isLost ? (
              <XCircle className="w-3.5 h-3.5" />
            ) : (
              <Flag className="w-3 h-3" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div
              className={`text-xs font-semibold ${
                isWon
                  ? "text-[#C7F33C]"
                  : isLost
                  ? "text-red-400"
                  : "text-slate-500"
              }`}
            >
              {isWon
                ? "จบ Flow · Deal Won"
                : isLost
                ? "จบ Flow · Deal Lost"
                : "สิ้นสุดเมื่อปิด Won / Lost"}
            </div>
            {isEnded && (
              <div className="text-[11px] text-slate-400 truncate">
                {formatDateTime(flowClosedAt)}
                {flowClosedByName ? ` · ${flowClosedByName}` : ""}
                {flowCloseReason ? ` · ${flowCloseReason}` : ""}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
