import React from 'react';

export interface GeminiIconProps extends React.SVGProps<SVGSVGElement> {
  /** Accepted for drop-in compatibility with Lucide icon slots (ignored by filled star SVG). */
  strokeWidth?: number | string;
}

/**
 * Unified 4-point Gemini AI star icon used across the entire CRM
 * (replaces all legacy Robot / Bot icons for consistent AI branding).
 */
export function GeminiIcon({
  className = 'w-4 h-4',
  strokeWidth: _strokeWidth,
  ...props
}: GeminiIconProps) {
  void _strokeWidth;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path
        d="M12 2C12.7 7.1 16.9 11.3 22 12C16.9 12.7 12.7 16.9 12 22C11.3 16.9 7.1 12.7 2 12C7.1 11.3 11.3 7.1 12 2Z"
        fill="currentColor"
      />
    </svg>
  );
}
