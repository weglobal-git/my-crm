"use client";

import { useRef } from "react";
import useSWR, { useSWRConfig } from "swr";
import type { GmailSignatureFields } from "@/lib/gmail/gmail-mime-core";
import {
  buildMyGmailAuthHref,
  type MyGmailAccountStatusDTO,
} from "@/lib/gmail/user-gmail-core";

export const MY_GMAIL_ACCOUNT_SWR_KEY = ["my-gmail-account"] as const;

async function fetchMyGmailAccount(): Promise<MyGmailAccountStatusDTO> {
  const res = await fetch("/api/user/gmail", { cache: "no-store" });
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    const rawMsg = json.error || "";
    if (rawMsg.includes("Unknown field") || rawMsg.includes("userGmailAccount")) {
      throw new Error("Database schema updated — restart npm run dev and refresh.");
    }
    throw new Error(rawMsg || "Could not check your Gmail connection");
  }
  return (await res.json()) as MyGmailAccountStatusDTO;
}

/**
 * Shared client SWR owner for the logged-in user's personal `@carebeau-enjoy.com` Gmail
 * account & DB-backed Rich HTML Signature (Model C). Zero `useEffect`.
 */
export function useMyGmailAccount() {
  const { mutate: globalMutate } = useSWRConfig();
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { data, error, isLoading, isValidating, mutate } = useSWR<MyGmailAccountStatusDTO>(
    MY_GMAIL_ACCOUNT_SWR_KEY,
    fetchMyGmailAccount,
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      dedupingInterval: 60_000,
    }
  );

  const persistSignature = async (next: GmailSignatureFields) => {
    const res = await fetch("/api/user/gmail", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signature: next }),
    });
    if (!res.ok) {
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(json.error || "Failed to save signature");
    }
    const json = (await res.json()) as { signature?: GmailSignatureFields };
    if (json.signature) {
      void mutate(
        (prev) => (prev ? { ...prev, signature: json.signature ?? next } : prev),
        { revalidate: false }
      );
    }
    return json.signature ?? next;
  };

  /** Optimistic update + debounced DB write (for live popover typing). */
  const saveSignatureDebounced = (next: GmailSignatureFields) => {
    void mutate((prev) => (prev ? { ...prev, signature: next } : prev), {
      revalidate: false,
    });
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      void persistSignature(next).catch(() => undefined);
    }, 450);
  };

  /** Immediate DB write (for Profile Settings Save button). */
  const saveSignatureNow = async (next: GmailSignatureFields) => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    void mutate((prev) => (prev ? { ...prev, signature: next } : prev), {
      revalidate: false,
    });
    return persistSignature(next);
  };

  const disconnect = async () => {
    const res = await fetch("/api/user/gmail", { method: "DELETE" });
    if (!res.ok) {
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(json.error || "Failed to disconnect Gmail");
    }
    await mutate();
    void globalMutate(
      (key) =>
        Array.isArray(key) &&
        (key[0] === "account-gmail-status" || key[0] === "account-gmail-inbox")
    );
  };

  const getConnectHref = (returnTo?: string | null) => {
    const fallbackPath =
      typeof window !== "undefined"
        ? `${window.location.pathname}${window.location.search}`
        : "/profile?tab=gmail";
    return buildMyGmailAuthHref(returnTo || fallbackPath);
  };

  return {
    status: data ?? null,
    error: error instanceof Error ? error.message : null,
    isLoading,
    isValidating,
    isCompanyMember: Boolean(data?.isCompanyMember),
    canSend: Boolean(data?.canSend),
    teamInboxConnected: Boolean(data?.teamInboxConnected),
    teamInboxEmail: data?.teamInboxEmail ?? null,
    senderOptions: data?.senderOptions ?? [],
    defaultSenderMode: data?.defaultSenderMode ?? "team",
    isConnected: Boolean(data?.connected && data?.emailAddress),
    keyMismatch: Boolean(data?.keyMismatch),
    myEmail: data?.connected ? data.emailAddress : null,
    signature: data?.signature ?? null,
    getConnectHref,
    saveSignatureDebounced,
    saveSignatureNow,
    disconnect,
    refresh: () => mutate(),
  };
}
