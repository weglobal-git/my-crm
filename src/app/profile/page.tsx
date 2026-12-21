import React from "react";
import UserProfileClient from "@/components/user/UserProfileClient";

interface ProfilePageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function pickFirst(val: string | string[] | undefined): string | null {
  if (typeof val === "string") return val;
  if (Array.isArray(val) && typeof val[0] === "string") return val[0];
  return null;
}

export default async function ProfilePage({ searchParams }: ProfilePageProps) {
  const sp = await searchParams;
  const tabParam = pickFirst(sp.tab);
  const gmailStatus = pickFirst(sp.gmail);
  const gmailError = pickFirst(sp.gmail_error);
  const initialTab =
    tabParam === "gmail" || tabParam === "notifications" || tabParam === "language" || tabParam === "theme"
      ? tabParam
      : gmailStatus || gmailError
        ? "gmail"
        : "profile";

  return (
    <div className="flex-1 overflow-y-auto hide-scrollbar p-6 bg-[#252728]">
      <div className="max-w-[1400px] mx-auto w-full flex flex-col h-full">
        <UserProfileClient
          initialTab={initialTab}
          gmailOAuthStatus={gmailStatus}
          gmailOAuthError={gmailError}
        />
      </div>
    </div>
  );
}
