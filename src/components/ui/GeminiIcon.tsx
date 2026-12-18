"use client";

import React, { useId } from "react";

export interface GeminiIconProps extends React.SVGProps<SVGSVGElement> {
  /** Accepted for drop-in compatibility with Lucide icon slots (ignored by filled star SVG). */
  strokeWidth?: number | string;
  /** Activates Gemini's signature thinking effect (sweeping gradient orbital arc + rhythmic sparkle spin). */
  thinking?: boolean;
}

const GEMINI_STAR_PATH =
  "M12 2C12.7 7.1 16.9 11.3 22 12C16.9 12.7 12.7 16.9 12 22C11.3 16.9 7.1 12.7 2 12C7.1 11.3 11.3 7.1 12 2Z";

/**
 * Unified 4-point Gemini AI star icon used across the entire CRM.
 * Pass `thinking={true}` whenever AI is generating, rewriting, or analyzing.
 */
export function GeminiIcon({
  className = "w-4 h-4",
  strokeWidth: _strokeWidth,
  thinking = false,
  ...props
}: GeminiIconProps) {
  void _strokeWidth;
  const uid = useId();
  const haloGradId = `gemini-halo-${uid}`;
  const starGradId = `gemini-star-${uid}`;

  if (!thinking) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className={className}
        {...props}
      >
        <path d={GEMINI_STAR_PATH} fill="currentColor" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <defs>
        <linearGradient
          id={haloGradId}
          x1="2"
          y1="2"
          x2="22"
          y2="22"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#4285F4" />
          <stop offset="45%" stopColor="#9B72CB" />
          <stop offset="78%" stopColor="#D96570" />
          <stop offset="100%" stopColor="#8AB4F8" />
        </linearGradient>
        <linearGradient
          id={starGradId}
          x1="4"
          y1="4"
          x2="20"
          y2="20"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#8AB4F8" />
          <stop offset="52%" stopColor="#A78BFA" />
          <stop offset="100%" stopColor="#E2848E" />
        </linearGradient>
      </defs>

      <circle
        cx="12"
        cy="12"
        r="10.2"
        stroke="currentColor"
        strokeOpacity="0.14"
        strokeWidth="1.8"
      />
      <g className="gemini-halo-orbit">
        <circle
          cx="12"
          cy="12"
          r="10.2"
          stroke={`url(#${haloGradId})`}
          strokeWidth="2"
          strokeLinecap="round"
          className="gemini-halo-dash"
        />
      </g>
      <g className="gemini-star-think">
        <path d={GEMINI_STAR_PATH} fill={`url(#${starGradId})`} />
      </g>
    </svg>
  );
}
