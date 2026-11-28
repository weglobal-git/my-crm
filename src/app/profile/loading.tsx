import React from 'react';

export default function ProfileLoading() {
  return (
    <div className="flex-1 overflow-y-auto hide-scrollbar p-6 bg-[#252728]">
      <div className="max-w-[1400px] mx-auto w-full flex flex-col h-full animate-pulse">
        <div className="flex flex-col gap-6 w-full max-w-6xl mx-auto">
          <div className="flex flex-col md:flex-row gap-8 w-full">
            {/* Left Settings Nav Skeleton */}
            <div className="w-full md:w-64 shrink-0 flex flex-col gap-3">
              <div className="h-8 w-36 bg-[#3A3B3C] rounded-lg mb-3" />
              <div className="h-11 w-full bg-[#3A3B3C] rounded-xl" />
              <div className="h-11 w-full bg-[#3A3B3C]/50 rounded-xl" />
              <div className="h-11 w-full bg-[#3A3B3C]/50 rounded-xl" />
            </div>

            {/* Right Profile Card Skeleton */}
            <div className="flex-1 flex flex-col gap-6">
              <div className="h-8 w-44 bg-[#3A3B3C] rounded-lg" />
              <div className="p-6 rounded-2xl bg-[#1C1C1D] border border-[#3A3B3C] flex flex-col gap-5">
                <div className="flex items-center gap-4">
                  <div className="w-20 h-20 rounded-full bg-[#3A3B3C] shrink-0" />
                  <div className="flex flex-col gap-2 flex-1">
                    <div className="h-5 w-48 bg-[#3A3B3C] rounded" />
                    <div className="h-3.5 w-64 bg-[#3A3B3C]/60 rounded" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                  <div className="h-11 w-full bg-[#3A3B3C]/60 rounded-xl" />
                  <div className="h-11 w-full bg-[#3A3B3C]/60 rounded-xl" />
                </div>
                <div className="h-11 w-full bg-[#3A3B3C]/50 rounded-xl" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
