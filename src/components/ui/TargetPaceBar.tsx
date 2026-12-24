"use client";

import React, { useMemo } from "react";
import {
  buildTargetPaceTooltip,
  evaluateTargetPace,
  formatCompactTargetMoney,
  formatSignedPaceGap,
  type AccountTargetPaceSummary,
  type TargetPaceStatus,
} from "@/lib/target-pace";

export type TargetPaceBarVariant = "micro" | "compact" | "detailed";

export interface TargetPaceBarProps {
  summary: AccountTargetPaceSummary;
  variant?: TargetPaceBarVariant;
  /** Optional click action (e.g. jump straight to Account > Target tab). */
  onClick?: (e: React.MouseEvent<HTMLElement>) => void;
  /** Optional track background override for contrasting card surfaces. */
  trackClassName?: string;
  className?: string;
}

const STATUS_STYLES: Record<
  TargetPaceStatus,
  {
    fillBg: string;
    openBg: string;
    text: string;
    dotBg: string;
  }
> = {
  achieved: {
    fillBg: "bg-[#C7F33C]",
    openBg: "bg-[#C7F33C]/30",
    text: "text-[#C7F33C]",
    dotBg: "bg-[#C7F33C]",
  },
  on_pace: {
    fillBg: "bg-[#C7F33C]",
    openBg: "bg-[#C7F33C]/30",
    text: "text-[#C7F33C]",
    dotBg: "bg-[#C7F33C]",
  },
  slightly_behind: {
    fillBg: "bg-[#E5B84B]",
    openBg: "bg-[#E5B84B]/30",
    text: "text-[#F3D06B]",
    dotBg: "bg-[#E5B84B]",
  },
  behind: {
    fillBg: "bg-[#E05A5A]",
    openBg: "bg-[#E05A5A]/30",
    text: "text-[#F07171]",
    dotBg: "bg-[#E05A5A]",
  },
  zero_target: {
    fillBg: "bg-slate-500",
    openBg: "bg-slate-500/30",
    text: "text-slate-400",
    dotBg: "bg-slate-500",
  },
};

function BulletTrack({
  actualBarPct,
  openBarPct,
  expectedPct,
  showPaceTick,
  fillBg,
  openBg,
  heightClass,
  tickOverhangClass,
  trackClassName,
  ariaLabel,
  ariaValueNow,
}: {
  actualBarPct: number;
  openBarPct: number;
  expectedPct: number;
  showPaceTick: boolean;
  fillBg: string;
  openBg: string;
  heightClass: string;
  tickOverhangClass: string;
  trackClassName: string;
  ariaLabel: string;
  ariaValueNow: number;
}) {
  return (
    <div
      className={`relative w-full ${heightClass} rounded-full ${trackClassName}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={ariaValueNow}
      aria-label={ariaLabel}
    >
      {/* Inner clipped bar segments (WON solid + OPEN translucent extension) */}
      <div className="relative h-full w-full overflow-hidden rounded-full">
        {openBarPct > 0 && (
          <div
            className={`absolute inset-y-0 rounded-r-full transition-[width,left] duration-300 ${openBg}`}
            style={{
              left: `${actualBarPct}%`,
              width: `${openBarPct}%`,
            }}
          />
        )}
        {actualBarPct > 0 && (
          <div
            className={`absolute inset-y-0 left-0 rounded-full transition-[width] duration-300 ${fillBg}`}
            style={{ width: `${actualBarPct}%` }}
          />
        )}
      </div>

      {/* Crisp Day-of-Year Expected Pace Vertical Tick */}
      {showPaceTick && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute ${tickOverhangClass} w-[1.5px] -translate-x-1/2 rounded-full bg-white/90`}
          style={{ left: `${expectedPct}%` }}
        />
      )}
    </div>
  );
}

/**
 * Shared Flat Bullet Pacing Bar consumed across Pipeline Cards, Account > Target,
 * Contact Account Rows, and Dashboard Sale Tracking.
 * Renders Actual (WON) solid fill + Open Pipeline translucent extension + Day-of-Year pace marker.
 */
export const TargetPaceBar = React.memo(function TargetPaceBar({
  summary,
  variant = "micro",
  onClick,
  trackClassName = "bg-[#1C1C1D]",
  className = "",
}: TargetPaceBarProps) {
  const pace = useMemo(() => evaluateTargetPace(summary), [summary]);
  const tooltip = useMemo(() => buildTargetPaceTooltip(pace), [pace]);
  const styles = STATUS_STYLES[pace.status];
  const showPaceTick =
    pace.target > 0 && pace.expectedPct > 0.5 && pace.expectedPct < 99.5;

  const actualCompact = formatCompactTargetMoney(pace.actual, pace.currency);
  const targetCompact = formatCompactTargetMoney(pace.target, pace.currency);
  const gapCompact =
    pace.status === "achieved"
      ? `${Math.round(pace.actualPct)}%`
      : pace.status === "zero_target"
        ? "Target 0"
        : formatSignedPaceGap(pace.paceGap, pace.currency);

  const handleClick = onClick
    ? (e: React.MouseEvent<HTMLElement>) => {
        e.stopPropagation();
        onClick(e);
      }
    : undefined;

  if (variant === "micro") {
    return (
      <div
        role={handleClick ? "button" : undefined}
        tabIndex={handleClick ? 0 : undefined}
        onClick={handleClick}
        onKeyDown={
          handleClick
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  handleClick(e as unknown as React.MouseEvent<HTMLElement>);
                }
              }
            : undefined
        }
        title={tooltip}
        className={`flex items-center gap-2 min-w-0 select-none ${
          handleClick ? "cursor-pointer hover:opacity-90 transition-opacity" : ""
        } ${className}`}
      >
        <div className="flex-1 min-w-[44px] py-0.5">
          <BulletTrack
            actualBarPct={pace.actualBarPct}
            openBarPct={pace.openBarPct}
            expectedPct={pace.expectedPct}
            showPaceTick={showPaceTick}
            fillBg={styles.fillBg}
            openBg={styles.openBg}
            heightClass="h-[3.5px]"
            tickOverhangClass="-top-[2px] -bottom-[2px]"
            trackClassName={trackClassName}
            ariaLabel={`${pace.year} target pace`}
            ariaValueNow={Math.round(pace.actualBarPct)}
          />
        </div>
        <span className="text-[10px] leading-none tabular-nums text-slate-400 shrink-0">
          <span className="text-slate-200 font-medium">{actualCompact}</span>
          <span>/{targetCompact.replace(/^[^0-9-]+/, "")}</span>
        </span>
        <span
          className={`text-[10px] font-semibold leading-none tabular-nums shrink-0 ${styles.text}`}
        >
          {gapCompact}
        </span>
      </div>
    );
  }

  if (variant === "compact") {
    const compactGapLabel =
      pace.status === "achieved"
        ? `Hit (${Math.round(pace.actualPct)}%)`
        : pace.status === "zero_target"
          ? "Target 0"
          : `${formatSignedPaceGap(pace.paceGap, pace.currency)} pace`;

    return (
      <div
        role={handleClick ? "button" : undefined}
        tabIndex={handleClick ? 0 : undefined}
        onClick={handleClick}
        onKeyDown={
          handleClick
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  handleClick(e as unknown as React.MouseEvent<HTMLElement>);
                }
              }
            : undefined
        }
        title={tooltip}
        className={`flex flex-col gap-1 min-w-0 select-none ${
          handleClick ? "cursor-pointer hover:opacity-90 transition-opacity" : ""
        } ${className}`}
      >
        <div className="flex items-center justify-between gap-2 text-[10.5px] leading-none tabular-nums">
          <span className="text-slate-400 truncate">
            <span className="text-slate-100 font-semibold">{actualCompact}</span>
            <span> / {targetCompact}</span>
            {pace.openPipeline > 0 && (
              <span className="text-slate-500">
                {" "}
                +{formatCompactTargetMoney(pace.openPipeline, pace.currency)}
              </span>
            )}
          </span>
          <span className={`font-semibold shrink-0 ${styles.text}`}>
            {compactGapLabel}
          </span>
        </div>
        <div className="py-0.5">
          <BulletTrack
            actualBarPct={pace.actualBarPct}
            openBarPct={pace.openBarPct}
            expectedPct={pace.expectedPct}
            showPaceTick={showPaceTick}
            fillBg={styles.fillBg}
            openBg={styles.openBg}
            heightClass="h-[4.5px]"
            tickOverhangClass="-top-[2px] -bottom-[2px]"
            trackClassName={trackClassName}
            ariaLabel={`${pace.year} target pace`}
            ariaValueNow={Math.round(pace.actualBarPct)}
          />
        </div>
      </div>
    );
  }

  // variant === "detailed" (Account > Target tab & Dashboard SaleTrackingGrid)
  const expectedCompact = formatCompactTargetMoney(pace.expectedToDate, pace.currency);
  const openCompact = formatCompactTargetMoney(pace.openPipeline, pace.currency);

  const statusText =
    pace.status === "zero_target"
      ? "Target is 0"
      : pace.status === "achieved"
        ? `Target achieved (${Math.round(pace.actualPct)}%)`
        : pace.elapsed.isPastYear
          ? `Shortfall ${formatCompactTargetMoney(pace.remainingToTarget, pace.currency)}`
          : pace.paceGap >= 0
            ? `Ahead ${formatSignedPaceGap(pace.paceGap, pace.currency)}`
            : `Behind ${formatSignedPaceGap(pace.paceGap, pace.currency)}`;

  return (
    <div title={tooltip} className={`space-y-2 ${className}`}>
      <div className="py-1">
        <BulletTrack
          actualBarPct={pace.actualBarPct}
          openBarPct={pace.openBarPct}
          expectedPct={pace.expectedPct}
          showPaceTick={showPaceTick}
          fillBg={styles.fillBg}
          openBg={styles.openBg}
          heightClass="h-2"
          tickOverhangClass="-top-[3px] -bottom-[3px]"
          trackClassName={trackClassName}
          ariaLabel={`${pace.year} annual target progress`}
          ariaValueNow={Math.round(pace.actualBarPct)}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] tabular-nums">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${styles.dotBg}`} />
            <span>
              Won{" "}
              <strong className="font-semibold text-slate-200">{actualCompact}</strong>
              {pace.target > 0 && ` (${Math.round(pace.actualPct)}%)`}
            </span>
          </span>

          {pace.openPipeline > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${styles.openBg}`} />
              <span>
                Open <span className="text-slate-300">+{openCompact}</span>
              </span>
            </span>
          )}

          {showPaceTick && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-[1.5px] h-2.5 rounded-full bg-white/85 shrink-0" />
              <span>
                Pace{" "}
                <span className="text-slate-300">{expectedCompact}</span> (
                {Math.round(pace.expectedPct)}%)
              </span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className={`font-semibold ${styles.text}`}>{statusText}</span>
          {pace.monthlyNeeded !== null && (
            <span className="text-slate-400">
              · {formatCompactTargetMoney(pace.monthlyNeeded, pace.currency)}/mo left
            </span>
          )}
        </div>
      </div>
    </div>
  );
});
