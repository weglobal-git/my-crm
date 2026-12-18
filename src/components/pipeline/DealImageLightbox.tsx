"use client";

import React, { useMemo } from "react";
import { LightboxShell } from "@/components/ui/overlays";

export interface DealImageLightboxProps {
  lightbox: {
    images: string[];
    currentIndex: number;
  } | null;
  onClose: () => void;
  onNavigate: (index: number) => void;
}

export function DealImageLightbox({
  lightbox,
  onClose,
  onNavigate,
}: DealImageLightboxProps) {
  const items = useMemo(
    () =>
      (lightbox?.images ?? []).map((url, idx) => ({
        url,
        name: `Preview ${idx + 1}`,
      })),
    [lightbox?.images]
  );

  return (
    <LightboxShell
      isOpen={Boolean(lightbox && lightbox.images.length > 0)}
      items={items}
      currentIndex={lightbox?.currentIndex ?? 0}
      onIndexChange={onNavigate}
      onClose={onClose}
    />
  );
}
