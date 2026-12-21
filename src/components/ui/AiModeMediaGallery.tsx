'use client';

import React, { useState } from 'react';
import { ImageIcon } from 'lucide-react';
import { LightboxShell } from '@/components/ui/overlays';
import { getOptimizedCloudinaryUrl } from '@/lib/utils';
import type { AiAdvisorMediaAttachment } from '@/lib/ai-agent/types';

export interface AiModeMediaGalleryProps {
  attachments?: AiAdvisorMediaAttachment[];
}

/**
 * Clickable verified image grid rendered below AI Mode replies when the user asks for
 * deal photos (jars, packaging, color swatches, slips). Opens canonical LightboxShell on click.
 */
export function AiModeMediaGallery({ attachments }: AiModeMediaGalleryProps) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  if (!attachments || attachments.length === 0) return null;

  const lightboxItems = attachments.map((item) => ({
    url: item.url,
    name: `${item.fileName}${item.dateThai ? ` · ${item.dateThai}` : ''}`,
  }));

  return (
    <div data-annotation-ignore="true" className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#9AA0A6]">
        <ImageIcon className="w-3.5 h-3.5 text-[#8AB4F8]" />
        <span>
          Attached images ({attachments.length}) · Click to inspect
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {attachments.map((item, idx) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setLightboxIndex(idx)}
            className="group flex flex-col overflow-hidden rounded-xl bg-[#252728] border border-[#3C4043] hover:border-[#8AB4F8]/70 transition-colors text-left cursor-pointer"
          >
            <div className="relative aspect-[4/3] w-full bg-[#18191B] overflow-hidden">
              <img
                src={getOptimizedCloudinaryUrl(item.url, 480, 'fill')}
                alt={item.fileName}
                loading="lazy"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="px-2.5 py-1.5 flex flex-col gap-0.5 min-w-0">
              <span className="text-[11px] font-medium text-[#E8EAED] truncate group-hover:text-white">
                {item.fileName}
              </span>
              <span className="text-[10px] text-[#9AA0A6] truncate">
                {item.dateThai}
                {item.author ? ` · ${item.author}` : ''}
              </span>
            </div>
          </button>
        ))}
      </div>

      <LightboxShell
        isOpen={lightboxIndex !== null}
        items={lightboxItems}
        currentIndex={lightboxIndex ?? 0}
        onIndexChange={setLightboxIndex}
        onClose={() => setLightboxIndex(null)}
      />
    </div>
  );
}
