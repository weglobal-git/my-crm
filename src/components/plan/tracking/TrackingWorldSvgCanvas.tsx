"use client";

import React, { useRef, useState } from "react";
import { Maximize2 } from "lucide-react";
import {
  WORLD_MAP_FEATURES,
  WORLD_MAP_VIEWBOX,
  type MapCountryFeature,
} from "@/lib/data/world-map-paths";
import { COUNTRIES } from "@/lib/data/countries";
import type {
  TrackingCountrySummaryDto,
  TrackingCrmCountryDto,
} from "@/lib/plan/core/tracking-types";
import { getCountryDisplayName } from "@/lib/plan/constants";

interface TooltipState {
  code: string;
  name: string;
  rank: number | null;
  companyCount: number;
  contactedCount: number;
  trackedCount: number;
  outreachQuota: number;
  unreadReplyCount: number;
  crmDeals: number;
  crmAccounts: number;
  x: number;
  y: number;
}

export interface TrackingWorldSvgCanvasProps {
  visibleTopMap: Map<string, { rank: number; shadeAlpha: number; countryName: string }>;
  allRankedMap: Map<string, { rank: number; thExportYtdThb: number; countryName: string }>;
  companyCountMap: Map<string, number>;
  crmExportMap: Map<string, TrackingCrmCountryDto>;
  ourExportFeatures: MapCountryFeature[];
  countrySummaries: Record<string, TrackingCountrySummaryDto>;
  showOurExports: boolean;
  ourSalesColor: string;
  selectedCodeUpper: string | null;
  hoveredCountryCode: string | null;
  onHoverCountry: (code: string | null) => void;
  onSelectCountry: (code: string | null) => void;
  onRequestExpand?: () => void;
}

const COUNTRY_INFO_MAP = new Map(
  COUNTRIES.map((c) => [c.code.toUpperCase(), c])
);

/**
 * Clean static flat dark SVG World Map (no zoom/pan controls, fits parent container).
 */
export const TrackingWorldSvgCanvas = React.memo(function TrackingWorldSvgCanvas({
  visibleTopMap,
  allRankedMap,
  companyCountMap,
  crmExportMap,
  ourExportFeatures,
  countrySummaries,
  showOurExports,
  ourSalesColor,
  selectedCodeUpper,
  hoveredCountryCode,
  onHoverCountry,
  onSelectCountry,
  onRequestExpand,
}: TrackingWorldSvgCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  const getCountryFillStyle = (featureId: string, isHovered: boolean) => {
    const topEntry = visibleTopMap.get(featureId);
    const isSelected = selectedCodeUpper === featureId;

    if (isSelected) {
      return {
        fill: "#F59E0B",
        stroke: "#FFFFFF",
        strokeWidth: "1.5",
      };
    }

    if (selectedCodeUpper) {
      return {
        fill: isHovered ? "#4E5052" : "#36383A",
        stroke: isHovered ? "#FFFFFF" : "#1C1D1E",
        strokeWidth: isHovered ? "0.8" : "0.35",
      };
    }

    if (topEntry) {
      return {
        fill: isHovered
          ? "#E5FF8F"
          : `rgba(199, 243, 60, ${topEntry.shadeAlpha})`,
        stroke: isHovered ? "#FFFFFF" : "#1C1D1E",
        strokeWidth: isHovered ? "0.8" : "0.4",
      };
    }

    return {
      fill: isHovered ? "#4E5052" : "#36383A",
      stroke: isHovered ? "#FFFFFF" : "#1C1D1E",
      strokeWidth: isHovered ? "0.8" : "0.35",
    };
  };

  const handleMouseEnter = (e: React.MouseEvent, feature: MapCountryFeature) => {
    onHoverCountry(feature.id);
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const topEntry = allRankedMap.get(feature.id);
    const summary = countrySummaries[feature.id];
    const crmEntry = crmExportMap.get(feature.id);
    const info = COUNTRY_INFO_MAP.get(feature.id);
    const name =
      topEntry?.countryName ||
      crmEntry?.countryName ||
      info?.name ||
      getCountryDisplayName(feature.id);

    setTooltip({
      code: feature.id,
      name,
      rank: topEntry?.rank ?? null,
      companyCount: companyCountMap.get(feature.id) || 0,
      contactedCount: summary?.contactedCount || 0,
      trackedCount: summary?.trackedCount || 0,
      outreachQuota: summary?.target?.outreachQuota || 0,
      unreadReplyCount: summary?.unreadReplyCount || 0,
      crmDeals: crmEntry?.dealCount || 0,
      crmAccounts: crmEntry?.accountCount || 0,
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    });
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!containerRef.current || !tooltip || !tooltipRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    tooltipRef.current.style.left = `${e.clientX - rect.left}px`;
    tooltipRef.current.style.top = `${e.clientY - rect.top}px`;
  };

  const handleMouseLeaveMap = () => {
    setTooltip(null);
    onHoverCountry(null);
  };

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeaveMap}
      className="relative w-full h-full overflow-hidden select-none flex items-center justify-center"
    >
      {onRequestExpand && (
        <button
          type="button"
          onClick={onRequestExpand}
          title="Expand world map"
          aria-label="Expand world map"
          className="absolute top-2.5 right-2.5 z-10 w-7 h-7 rounded-lg bg-[#252728] border border-[#3A3B3C] hover:border-[#C7F33C] text-slate-300 hover:text-[#C7F33C] flex items-center justify-center transition-colors cursor-pointer"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      )}

      <svg
        viewBox={WORLD_MAP_VIEWBOX}
        className="w-full h-full"
        preserveAspectRatio="xMidYMid meet"
        xmlns="http://www.w3.org/2000/svg"
      >
        <g id="tracking-world-countries">
          {WORLD_MAP_FEATURES.map((feature) => {
            const isHovered = hoveredCountryCode === feature.id;
            const style = getCountryFillStyle(feature.id, isHovered);
            return (
              <g
                key={feature.id}
                id={`tracking-country-${feature.id}`}
                onClick={() =>
                  onSelectCountry(
                    selectedCodeUpper === feature.id ? null : feature.id
                  )
                }
                onMouseEnter={(e) => handleMouseEnter(e, feature)}
                className="cursor-pointer transition-colors duration-150"
              >
                {feature.paths.map((d, index) => (
                  <path
                    key={index}
                    d={d}
                    fill={style.fill}
                    stroke={style.stroke}
                    strokeWidth={style.strokeWidth}
                    className="transition-colors duration-150"
                  />
                ))}
              </g>
            );
          })}
        </g>

        {showOurExports && ourExportFeatures.length > 0 && (
          <g id="tracking-our-sales-borders" className="pointer-events-none">
            {ourExportFeatures.map((feature) => {
              if (selectedCodeUpper === feature.id) return null;
              const isHovered = hoveredCountryCode === feature.id;
              const dimmed = Boolean(selectedCodeUpper);
              return (
                <g key={`border-${feature.id}`}>
                  {feature.paths.map((d, idx) => (
                    <path
                      key={idx}
                      d={d}
                      fill="none"
                      stroke={ourSalesColor}
                      strokeOpacity={dimmed ? 0.35 : 1}
                      strokeWidth={isHovered ? "2.1" : "1.45"}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  ))}
                </g>
              );
            })}
          </g>
        )}
      </svg>

      {/* Hover Tooltip */}
      {tooltip && (
        <div
          ref={tooltipRef}
          className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full transform pb-3 transition-all duration-75"
          style={{ left: `${tooltip.x}px`, top: `${tooltip.y}px` }}
        >
          <div className="rounded-xl border border-[#4E4F50] bg-[#1C1C1D]/95 px-3 py-2 backdrop-blur-md">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-white tracking-wide">
                {tooltip.name}
              </span>
              {tooltip.rank !== null && (
                <span className="text-[10px] font-bold text-[#C7F33C] tabular-nums">
                  #{tooltip.rank}
                </span>
              )}
            </div>
            <div className="mt-1 flex flex-col gap-0.5 text-[11px] tabular-nums">
              {tooltip.companyCount > 0 && (
                <span className="text-slate-300">
                  {tooltip.companyCount}{" "}
                  {tooltip.companyCount === 1 ? "company" : "companies"} in database
                </span>
              )}
              {tooltip.crmDeals > 0 && (
                <span className="font-semibold" style={{ color: ourSalesColor }}>
                  Our Sales: {tooltip.crmDeals}{" "}
                  {tooltip.crmDeals === 1 ? "won order" : "won orders"} ·{" "}
                  {tooltip.crmAccounts}{" "}
                  {tooltip.crmAccounts === 1 ? "account" : "accounts"}
                </span>
              )}
              <div className="flex items-center gap-2">
                {tooltip.contactedCount > 0 || tooltip.trackedCount > 0 ? (
                  <>
                    <span className="font-semibold text-slate-200">
                      Outreach {tooltip.contactedCount}
                      {tooltip.outreachQuota > 0
                        ? `/${tooltip.outreachQuota}`
                        : ""}
                    </span>
                    <span className="text-slate-500">·</span>
                    <span className="text-slate-400">
                      {tooltip.trackedCount} tracked
                    </span>
                  </>
                ) : tooltip.companyCount === 0 && tooltip.crmDeals === 0 ? (
                  <span className="text-slate-500 italic">
                    No outreach recorded
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
