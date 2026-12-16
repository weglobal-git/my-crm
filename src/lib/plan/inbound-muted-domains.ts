import "server-only";

import prisma from "@/lib/prisma";
import {
  extractCorporateDomainFromEmail,
  extractEmailAddress,
} from "./core/tracking-types";

export const INBOUND_MUTED_DOMAINS_CONFIG_ID = "export_inbound_muted_domains";

interface StoredMutedConfig {
  domains: string[];
  emails: string[];
  updatedAt: string;
}

async function readStoredMutedConfig(): Promise<StoredMutedConfig> {
  const row = await prisma.systemConfig
    .findUnique({
      where: { id: INBOUND_MUTED_DOMAINS_CONFIG_ID },
      select: { googleRefreshToken: true },
    })
    .catch(() => null);

  if (!row?.googleRefreshToken) {
    return { domains: [], emails: [], updatedAt: new Date(0).toISOString() };
  }

  try {
    const parsed = JSON.parse(row.googleRefreshToken) as Partial<StoredMutedConfig>;
    return {
      domains: Array.isArray(parsed.domains)
        ? parsed.domains.map((d) => String(d).trim().toLowerCase()).filter(Boolean)
        : [],
      emails: Array.isArray(parsed.emails)
        ? parsed.emails.map((e) => String(e).trim().toLowerCase()).filter(Boolean)
        : [],
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return { domains: [], emails: [], updatedAt: new Date(0).toISOString() };
  }
}

async function writeStoredMutedConfig(cfg: StoredMutedConfig): Promise<void> {
  const serialized = JSON.stringify({
    domains: Array.from(new Set(cfg.domains.map((d) => d.trim().toLowerCase()).filter(Boolean))).sort(),
    emails: Array.from(new Set(cfg.emails.map((e) => e.trim().toLowerCase()).filter(Boolean))).sort(),
    updatedAt: new Date().toISOString(),
  });

  await prisma.systemConfig.upsert({
    where: { id: INBOUND_MUTED_DOMAINS_CONFIG_ID },
    create: {
      id: INBOUND_MUTED_DOMAINS_CONFIG_ID,
      googleRefreshToken: serialized,
    },
    update: {
      googleRefreshToken: serialized,
    },
  });
}

/**
 * Loads Layer-1 Zero-Token muted corporate domains & exact sender emails:
 * 1. Explicit human-muted domains/emails saved in SystemConfig
 * 2. Self-learning consensus: corporate (non-webmail) domains that have >= 2
 *    OPERATIONAL_EXISTING or SPAM_VENDOR classifications and 0 B2B_BUYER_LEAD rows.
 * Free webmail providers (gmail.com, yahoo.com, hotmail.com, etc.) are NEVER added as domains.
 */
export async function loadInboundMutedMatchers(): Promise<{
  mutedDomains: Set<string>;
  mutedEmails: Set<string>;
  explicitDomains: string[];
  explicitEmails: string[];
}> {
  const [stored, logDomainRows] = await Promise.all([
    readStoredMutedConfig(),
    prisma.exportInboundEmailLog
      .findMany({
        where: {
          sourceType: "INBOUND_GMAIL",
          aiCategory: {
            in: ["B2B_BUYER_LEAD", "OPERATIONAL_EXISTING", "SPAM_VENDOR"],
          },
        },
        select: { fromEmail: true, aiCategory: true },
        take: 1500,
      })
      .catch(() => []),
  ]);

  const mutedDomains = new Set<string>(stored.domains);
  const mutedEmails = new Set<string>(stored.emails);

  // Self-learning consensus across corporate domains only
  const noiseCountByDomain = new Map<string, number>();
  const buyerDomains = new Set<string>();
  for (const row of logDomainRows) {
    const corpDomain = extractCorporateDomainFromEmail(row.fromEmail);
    if (!corpDomain) continue; // Strictly excludes free webmail (gmail, yahoo, hotmail, etc.)
    if (row.aiCategory === "B2B_BUYER_LEAD") {
      buyerDomains.add(corpDomain);
    } else {
      noiseCountByDomain.set(corpDomain, (noiseCountByDomain.get(corpDomain) || 0) + 1);
    }
  }
  for (const [domain, count] of noiseCountByDomain.entries()) {
    if (count >= 2 && !buyerDomains.has(domain)) {
      mutedDomains.add(domain);
    }
  }

  return {
    mutedDomains,
    mutedEmails,
    explicitDomains: stored.domains,
    explicitEmails: stored.emails,
  };
}

/**
 * Permanently mutes an operational/vendor sender or corporate domain in Layer-1 (0 tokens)
 * and immediately cleans up all unreplied/deferred logs from that sender/domain.
 */
export async function muteInboundSenderOrDomain(params: {
  email: string;
  muteWholeDomain?: boolean;
}): Promise<{
  mutedTarget: string;
  scope: "DOMAIN" | "EMAIL";
  cleanedLogsCount: number;
}> {
  const cleanEmail = extractEmailAddress(params.email);
  if (!cleanEmail) {
    throw new Error("Invalid email address to mute.");
  }

  const corpDomain = extractCorporateDomainFromEmail(cleanEmail);
  const useDomain = Boolean(params.muteWholeDomain !== false && corpDomain);
  const cfg = await readStoredMutedConfig();

  if (useDomain && corpDomain) {
    if (!cfg.domains.includes(corpDomain)) cfg.domains.push(corpDomain);
  } else {
    if (!cfg.emails.includes(cleanEmail)) cfg.emails.push(cleanEmail);
  }
  await writeStoredMutedConfig(cfg);

  const whereMatch =
    useDomain && corpDomain
      ? {
          fromEmail: { endsWith: `@${corpDomain}`, mode: "insensitive" as const },
          sourceType: "INBOUND_GMAIL",
        }
      : {
          fromEmail: { equals: cleanEmail, mode: "insensitive" as const },
        };

  const updated = await prisma.exportInboundEmailLog.updateMany({
    where: {
      ...whereMatch,
      aiCategory: { not: "B2B_BUYER_LEAD" },
      replyStatus: { in: ["UNREPLIED"] },
    },
    data: {
      aiCategory: "OPERATIONAL_EXISTING",
      replyStatus: "NOT_NEEDED",
      isHumanLocked: true,
      humanFeedback: "FALSE_POSITIVE",
      humanCorrectCategory: "OPERATIONAL_EXISTING",
      reviewedAt: new Date(),
    },
  });

  return {
    mutedTarget: useDomain && corpDomain ? corpDomain : cleanEmail,
    scope: useDomain && corpDomain ? "DOMAIN" : "EMAIL",
    cleanedLogsCount: updated.count,
  };
}
