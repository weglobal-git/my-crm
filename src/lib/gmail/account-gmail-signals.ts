import "server-only";

import prisma from "@/lib/prisma";
import { getConnectedGmailClientEntries } from "@/lib/gmail/account-gmail";
import {
  collectAccountEmailTargets,
  type GmailMailboxSlot,
} from "@/lib/gmail/account-gmail-core";
import {
  isAutomatedNoiseEmail,
  isInternalTeamEmail,
  mapWithConcurrency,
  parseEmailAddressList,
} from "@/lib/plan/core/gmail-helpers";
import {
  extractCorporateDomainFromEmail,
  extractEmailAddress,
} from "@/lib/plan/core/tracking-types";
import type { GmailRecencySignal } from "@/lib/pipeline/ai-queue/decision-options";

interface CachedRecentThreadMeta {
  threadId: string;
  mailboxSlot: GmailMailboxSlot;
  subject: string;
  dateMs: number;
  isUnanswered: boolean;
  externalEmails: string[];
  externalDomains: string[];
}

const RECENT_GMAIL_SIGNALS_TTL_MS = 2 * 60 * 1000;
let recentGmailThreadsCache: {
  expiresAt: number;
  connectedEmails: string[];
  threads: CachedRecentThreadMeta[];
} | null = null;

function getHeader(
  headers: Array<{ name?: string | null; value?: string | null }> | undefined,
  name: string
): string | null {
  const target = name.toLowerCase();
  const found = headers?.find((h) => (h.name || "").toLowerCase() === target);
  return found?.value ?? null;
}

/**
 * 2-minute cached batch detector returning the latest real Gmail conversation signal
 * (subject, timestamp, unanswered status, customer email, threadId) per companyId.
 * Prevents recommending Gmail on deals/accounts with zero real email history.
 */
export async function fetchRecentGmailSignalsByCompanyIds(
  companyIds: string[]
): Promise<Map<string, GmailRecencySignal>> {
  const result = new Map<string, GmailRecencySignal>();
  const cleanIds = Array.from(new Set(companyIds.map((id) => id.trim()).filter(Boolean))).slice(
    0,
    80
  );
  if (cleanIds.length === 0) return result;

  const now = Date.now();
  let threads: CachedRecentThreadMeta[];
  let connectedEmails: string[];

  if (recentGmailThreadsCache && recentGmailThreadsCache.expiresAt > now) {
    threads = recentGmailThreadsCache.threads;
    connectedEmails = recentGmailThreadsCache.connectedEmails;
  } else {
    const clients = await getConnectedGmailClientEntries();
    if (clients.length === 0) return result;

    connectedEmails = clients.map((c) => c.emailAddress);
    const internalDomains = Array.from(
      new Set(
        connectedEmails
          .map((e) => extractCorporateDomainFromEmail(e))
          .filter((d): d is string => Boolean(d))
      )
    );

    const collected: CachedRecentThreadMeta[] = [];

    await Promise.all(
      clients.map(async ({ slot, emailAddress, gmail }) => {
        try {
          const listRes = await gmail.users.threads.list({
            userId: "me",
            q: "newer_than:120d -category:promotions -category:social",
            maxResults: 100,
          });
          const threadIds = (listRes.data.threads || [])
            .map((t) => t.id)
            .filter((id): id is string => Boolean(id));
          if (threadIds.length === 0) return;

          await mapWithConcurrency(threadIds, 8, async (tid) => {
            try {
              const threadRes = await gmail.users.threads.get({
                userId: "me",
                id: tid,
                format: "metadata",
                metadataHeaders: [
                  "From",
                  "To",
                  "Cc",
                  "Reply-To",
                  "Subject",
                  "Auto-Submitted",
                  "Precedence",
                  "List-Unsubscribe",
                ],
              });
              const msgs = threadRes.data.messages || [];
              for (let i = msgs.length - 1; i >= 0; i -= 1) {
                const msg = msgs[i];
                const headers = msg.payload?.headers;
                const fromRaw = getHeader(headers, "From") || "";
                const toRaw = getHeader(headers, "To") || "";
                const ccRaw = getHeader(headers, "Cc") || "";
                const replyToRaw = getHeader(headers, "Reply-To") || "";
                const subject = (getHeader(headers, "Subject") || "").trim();
                const fromEmail = extractEmailAddress(fromRaw);

                const isSent =
                  isInternalTeamEmail(fromEmail, emailAddress, internalDomains) ||
                  (msg.labelIds || []).includes("SENT");

                if (!isSent) {
                  const isNoise = isAutomatedNoiseEmail({
                    from: fromRaw,
                    subject,
                    autoSubmitted: getHeader(headers, "Auto-Submitted"),
                    precedence: getHeader(headers, "Precedence"),
                    listUnsubscribe: getHeader(headers, "List-Unsubscribe"),
                  });
                  if (isNoise) continue;
                }

                const participantEmails = Array.from(
                  new Set([
                    ...parseEmailAddressList(fromRaw),
                    ...parseEmailAddressList(replyToRaw),
                    ...parseEmailAddressList(toRaw),
                    ...parseEmailAddressList(ccRaw),
                  ])
                ).filter((addr) => !isInternalTeamEmail(addr, emailAddress, internalDomains));

                if (participantEmails.length === 0) return;

                const externalDomains = Array.from(
                  new Set(
                    participantEmails
                      .map((addr) => extractCorporateDomainFromEmail(addr))
                      .filter((d): d is string => Boolean(d))
                  )
                );

                const dateMs = msg.internalDate ? Number(msg.internalDate) : Date.now();
                collected.push({
                  threadId: tid,
                  mailboxSlot: slot,
                  subject: subject || "(No subject)",
                  dateMs: Number.isFinite(dateMs) ? dateMs : Date.now(),
                  isUnanswered: !isSent,
                  externalEmails: participantEmails,
                  externalDomains,
                });
                return;
              }
            } catch {
              // ignore individual thread fetch errors
            }
          });
        } catch {
          // non-fatal if mailbox token temporarily fails
        }
      })
    );

    collected.sort((a, b) => b.dateMs - a.dateMs);
    threads = collected;
    recentGmailThreadsCache = {
      expiresAt: now + RECENT_GMAIL_SIGNALS_TTL_MS,
      connectedEmails,
      threads,
    };
  }

  if (threads.length === 0) return result;

  const companies = await prisma.company.findMany({
    where: { id: { in: cleanIds } },
    select: {
      id: true,
      email: true,
      emails: true,
      contacts: {
        where: { isActive: true },
        select: { email: true, emails: true },
      },
    },
  });

  for (const company of companies) {
    const contactEmails: Array<string | null> = [];
    for (const c of company.contacts) {
      if (c.email) contactEmails.push(c.email);
      for (const e of c.emails) {
        if (e) contactEmails.push(e);
      }
    }
    const targets = collectAccountEmailTargets({
      companyEmail: company.email,
      companyEmails: company.emails,
      contactEmails,
      boundChannelEmails: [],
      exportEntityDomains: [],
      exportEntityWebsites: [],
      internalEmails: connectedEmails,
    });
    const emailSet = new Set(targets.externalEmails);
    const domainSet = new Set(targets.corporateDomains);
    if (emailSet.size === 0 && domainSet.size === 0) continue;

    // Threads are pre-sorted newest first -> pick the newest thread matching this Account
    const matched = threads.find(
      (t) =>
        t.externalEmails.some((e) => emailSet.has(e)) ||
        t.externalDomains.some((d) => domainSet.has(d))
    );
    if (!matched) continue;

    const preferredCustomerEmail =
      matched.externalEmails.find((e) => emailSet.has(e)) ?? matched.externalEmails[0] ?? null;

    result.set(company.id, {
      latestDateIso: new Date(matched.dateMs).toISOString(),
      latestSubject: matched.subject,
      isUnanswered: matched.isUnanswered,
      customerEmail: preferredCustomerEmail,
      threadId: matched.threadId,
      mailboxSlot: matched.mailboxSlot,
    });
  }

  return result;
}
