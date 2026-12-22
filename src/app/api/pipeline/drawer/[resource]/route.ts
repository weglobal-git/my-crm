import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getCachedServerSession } from "@/lib/auth";
import { resolveAccessContext } from "@/lib/access/access-context";
import { requireAnyMenuPermission } from "@/lib/access/menu-guard";
import { requireOpportunityAccess, requirePipelineActor } from "@/lib/pipeline-security";
import {
  getOpportunityActivityLogs,
  getOpportunitySharedMedia,
} from "@/lib/actions/opportunity";
import {
  getAccountOverview,
  getCompanySystemLogs,
  getContactSystemLogs,
} from "@/lib/actions/contact";
import { getCompanySaleTargets } from "@/lib/actions/sales-target";
import { getDealProgressFlow } from "@/lib/actions/progress-flow";
import { getAllUsers } from "@/lib/actions/users";
import { getOrGenerateDealAiOverviewForActor } from "@/lib/ai-agent/overview";
import { getPipelineAiQueueForActor } from "@/lib/pipeline/ai-queue/ai-queue-server";
import { listAgentLearningRulesForActor } from "@/lib/ai-agent/service";
import {
  fetchAccountGmailHistory,
  fetchPipelineBoardGmailAlertCompanyIds,
  getAccountGmailStatus,
} from "@/lib/gmail/account-gmail";
import { fetchAccountChatInbox, fetchDealChannelSummary } from "@/lib/inbox/account-inbox";
import type { AiOverviewScope } from "@/lib/ai-agent/types";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

const USERS_CACHE_HEADERS = {
  "Cache-Control": "private, max-age=60, stale-while-revalidate=120",
} as const;

function errorResponse(err: unknown, fallbackMessage: string) {
  const message = err instanceof Error ? err.message : fallbackMessage;
  const status =
    message === "Unauthorized"
      ? 401
      : message === "Forbidden" || message.startsWith("Forbidden")
      ? 403
      : 500;
  return NextResponse.json(
    { error: message },
    { status, headers: NO_STORE_HEADERS }
  );
}

/**
 * Parallel HTTP GET read endpoints for Pipeline Deal Drawer tabs & sub-drawers.
 *
 * Why HTTP GET instead of Server Actions for drawer reads:
 * Next.js App Router dispatches all client-invoked Server Actions through a single
 * sequential FIFO queue per browser tab (`actionQueue`). Slow read operations
 * (Gemini AI Overview generation, Gmail API thread sync) therefore head-of-line
 * blocked every other tab (`Team Members`, `Activity`, `Progress`, `Card Info`,
 * `Shared Media`, `WhatsApp/LINE`). Serving read-only tab loaders over HTTP/2 GET
 * allows full browser parallelism while enforcing identical auth, RBAC, and
 * opportunity-scoped security checks.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ resource: string }> }
) {
  const { resource } = await context.params;
  const sp = req.nextUrl.searchParams;

  try {
    switch (resource) {
      case "activity": {
        const dealId = sp.get("dealId")?.trim();
        if (!dealId) {
          return NextResponse.json(
            { error: "dealId is required" },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }
        const rawLimit = Number(sp.get("limit") || "10");
        const limit = Number.isFinite(rawLimit)
          ? Math.max(1, Math.min(Math.trunc(rawLimit), 50))
          : 10;
        const cursor = sp.get("cursor")?.trim() || undefined;
        const rawType = sp.get("type")?.trim();
        const type =
          rawType === "COMMENT" || rawType === "SYSTEM_UPDATE"
            ? rawType
            : undefined;

        const data = await getOpportunityActivityLogs(dealId, limit, cursor, type);
        return NextResponse.json(data, { headers: NO_STORE_HEADERS });
      }

      case "ai-overview": {
        const dealId = sp.get("dealId")?.trim();
        if (!dealId) {
          return NextResponse.json(
            { success: false, error: "dealId is required" },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }
        const forceRefresh = sp.get("forceRefresh") === "1";
        const cacheOnly = sp.get("cacheOnly") === "1";
        const rawScope = sp.get("scope")?.trim();
        const scope: AiOverviewScope =
          rawScope === "gmail" ||
          rawScope === "whatsapp" ||
          rawScope === "line" ||
          rawScope === "all"
            ? rawScope
            : "activity";
        const accessCtx = await resolveAccessContext();
        const [{ actor, opportunity }] = await Promise.all([
          requireOpportunityAccess(dealId, {
            context: accessCtx,
            capability: "deal:view",
          }),
          requireAnyMenuPermission(accessCtx.userId, accessCtx.role, ["pipeline.activity"]),
        ]);
        const res = await getOrGenerateDealAiOverviewForActor(actor, dealId, {
          forceRefresh,
          cacheOnly,
          companyId: opportunity.companyId,
          dealTopic: opportunity.topic,
          scope,
        });
        return NextResponse.json(res, { headers: NO_STORE_HEADERS });
      }

      case "channel-summary": {
        const dealId = sp.get("dealId")?.trim();
        if (!dealId) {
          return NextResponse.json(
            { error: "dealId is required" },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }
        const accessCtx = await resolveAccessContext();
        const { opportunity } = await requireOpportunityAccess(dealId, {
          context: accessCtx,
          capability: "deal:view",
        });
        const data = await fetchDealChannelSummary({
          dealId,
          companyId: sp.get("companyId")?.trim() || opportunity.companyId || null,
        });
        return NextResponse.json(data, { headers: NO_STORE_HEADERS });
      }

      case "gmail-status": {
        const accessCtx = await resolveAccessContext();
        if (accessCtx.role !== "ADMIN" && accessCtx.role !== "MANAGEMENT") {
          await requireAnyMenuPermission(accessCtx.userId, accessCtx.role, [
            "pipeline",
            "contact",
            "export_plan",
          ]);
        }
        const data = await getAccountGmailStatus(req.nextUrl.origin);
        return NextResponse.json(
          { success: true, data },
          { headers: NO_STORE_HEADERS }
        );
      }

      case "inbox-gmail": {
        const companyId = sp.get("companyId")?.trim();
        if (!companyId) {
          return NextResponse.json(
            { success: false, error: "Account ID is required" },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }
        const dealId = sp.get("dealId")?.trim() || null;
        const keyword = sp.get("keyword")?.trim() || null;
        const forceRefresh = sp.get("refresh") === "1";

        const accessCtx = await resolveAccessContext();
        if (accessCtx.role !== "ADMIN" && accessCtx.role !== "MANAGEMENT") {
          await requireAnyMenuPermission(accessCtx.userId, accessCtx.role, [
            "pipeline",
            "contact",
            "export_plan",
          ]);
        }

        if (dealId) {
          await requireOpportunityAccess(dealId, { context: accessCtx });
        } else if (accessCtx.role !== "ADMIN" && accessCtx.role !== "MANAGEMENT") {
          const exists = await prisma.company.findUnique({
            where: { id: companyId },
            select: { id: true },
          });
          if (!exists) {
            return NextResponse.json(
              { success: false, error: "Account not found" },
              { status: 404, headers: NO_STORE_HEADERS }
            );
          }
        }

        const data = await fetchAccountGmailHistory({
          companyId,
          dealId,
          keyword,
          maxPerMailbox: 25,
          forceRefresh,
        });
        return NextResponse.json(
          { success: true, data },
          { headers: NO_STORE_HEADERS }
        );
      }

      case "inbox-chat": {
        const rawChannel = sp.get("channel")?.trim();
        const channel = rawChannel === "line" ? "line" : "whatsapp";
        const companyId = sp.get("companyId")?.trim() || null;
        const dealId = sp.get("dealId")?.trim() || null;

        const accessCtx = await resolveAccessContext();
        if (accessCtx.role !== "ADMIN" && accessCtx.role !== "MANAGEMENT") {
          await requireAnyMenuPermission(accessCtx.userId, accessCtx.role, [
            "pipeline",
            "contact",
          ]);
        }

        if (dealId) {
          await requireOpportunityAccess(dealId, { context: accessCtx });
        } else if (
          companyId &&
          accessCtx.role !== "ADMIN" &&
          accessCtx.role !== "MANAGEMENT"
        ) {
          const exists = await prisma.company.findUnique({
            where: { id: companyId },
            select: { id: true },
          });
          if (!exists) {
            return NextResponse.json(
              { success: false, error: "Account not found" },
              { status: 404, headers: NO_STORE_HEADERS }
            );
          }
        }

        const forceSync = sp.get("sync") === "1";
        const beforeOccurredAt = sp.get("before")?.trim() || null;
        const threadId = sp.get("threadId")?.trim() || null;
        const rawLimit = Number(sp.get("limit"));
        const maxMessagesPerThread =
          Number.isFinite(rawLimit) && rawLimit >= 10 ? Math.min(rawLimit, 100) : undefined;

        const data = await fetchAccountChatInbox({
          companyId,
          dealId,
          channel,
          forceSync,
          beforeOccurredAt,
          threadId,
          maxMessagesPerThread,
        });
        return NextResponse.json(
          { success: true, data },
          { headers: NO_STORE_HEADERS }
        );
      }

      case "card-info":
      case "account-overview": {
        const companyId = sp.get("companyId")?.trim();
        if (!companyId) {
          return NextResponse.json(
            { error: "companyId is required" },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }
        const data = await getAccountOverview(companyId, {
          includeAddresses: true,
          includeLogs: false,
          includeOpportunities: true,
          includeAiSummary: true,
        });
        return NextResponse.json(data, { headers: NO_STORE_HEADERS });
      }

      case "account-logs": {
        const companyId = sp.get("companyId")?.trim();
        if (!companyId) {
          return NextResponse.json(
            { error: "companyId is required" },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }
        const logs = await getCompanySystemLogs(companyId);
        return NextResponse.json(logs, { headers: NO_STORE_HEADERS });
      }

      case "contact-logs": {
        const contactId = sp.get("contactId")?.trim();
        if (!contactId) {
          return NextResponse.json(
            { error: "contactId is required" },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }
        const logs = await getContactSystemLogs(contactId);
        return NextResponse.json(logs, { headers: NO_STORE_HEADERS });
      }

      case "sale-targets": {
        const companyId = sp.get("companyId")?.trim();
        if (!companyId) {
          return NextResponse.json(
            { error: "companyId is required" },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }
        const targets = await getCompanySaleTargets(companyId);
        return NextResponse.json(targets, { headers: NO_STORE_HEADERS });
      }

      case "progress": {
        const dealId = sp.get("dealId")?.trim();
        if (!dealId) {
          return NextResponse.json(
            { error: "dealId is required" },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }
        const includeLogs = sp.get("includeLogs") === "1";
        const data = await getDealProgressFlow(dealId, { includeLogs });
        return NextResponse.json(data, { headers: NO_STORE_HEADERS });
      }

      case "shared-media": {
        const dealId = sp.get("dealId")?.trim();
        if (!dealId) {
          return NextResponse.json(
            { error: "dealId is required" },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }
        const data = await getOpportunitySharedMedia(dealId);
        return NextResponse.json(data, { headers: NO_STORE_HEADERS });
      }

      case "users": {
        const session = await getCachedServerSession();
        if (!session?.user) {
          return NextResponse.json(
            { error: "Unauthorized" },
            { status: 401, headers: NO_STORE_HEADERS }
          );
        }
        const users = await getAllUsers();
        return NextResponse.json(users, { headers: USERS_CACHE_HEADERS });
      }

      case "board-gmail-alerts": {
        const actor = await requirePipelineActor();
        await requireAnyMenuPermission(actor.id, actor.role, ["pipeline.activity"]);
        const rawIds = sp.get("companyIds") || "";
        const companyIds = rawIds
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 200);
        const alertCompanyIds = await fetchPipelineBoardGmailAlertCompanyIds(companyIds);
        return NextResponse.json(
          { success: true, companyIds: alertCompanyIds },
          { headers: NO_STORE_HEADERS }
        );
      }

      case "ai-memory": {
        const companyId = sp.get("companyId")?.trim() || undefined;
        const actor = await requirePipelineActor();
        await requireAnyMenuPermission(actor.id, actor.role, ["pipeline.activity"]);
        const rules = await listAgentLearningRulesForActor({ companyId });
        return NextResponse.json(rules, { headers: NO_STORE_HEADERS });
      }

      case "ai-queue": {
        const actor = await requirePipelineActor();
        await requireAnyMenuPermission(actor.id, actor.role, ["pipeline.activity"]);
        const includeDetail = sp.get("detail") === "1";
        const queue = await getPipelineAiQueueForActor(actor, { includeDetail });
        return NextResponse.json(queue, { headers: NO_STORE_HEADERS });
      }

      default:
        return NextResponse.json(
          { error: `Unknown drawer resource: ${resource}` },
          { status: 404, headers: NO_STORE_HEADERS }
        );
    }
  } catch (err) {
    return errorResponse(err, `Failed to load drawer resource: ${resource}`);
  }
}
