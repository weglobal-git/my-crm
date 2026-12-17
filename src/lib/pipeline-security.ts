import 'server-only';

import type { Prisma, Role } from '@prisma/client';
import { getCachedServerSession } from '@/lib/auth';
import prisma from '@/lib/prisma';
import { pusherServer } from '@/lib/pusher-server';
import { buildOpportunityAccessWhere } from '@/lib/access/pipeline-policy';
import { resolveAccessContext, toPipelineActor, type AccessContext } from '@/lib/access/access-context';
import { can, requireCapability, type PipelineCapability } from '@/lib/access/pipeline-capabilities';

export { can, requireCapability, type PipelineCapability };

export type PipelineActor = {
  id: string;
  name?: string | null;
  role: Role;
  departments: string[];
  departmentIds?: string[];
};

async function getPipelineActorFromSession(): Promise<PipelineActor> {
  const session = await getCachedServerSession();
  if (!session?.user) throw new Error('Unauthorized');

  let userId = session.user.id;
  let name = session.user.name;
  let role = session.user.role as Role;
  let departments = Array.isArray(session.user.departments)
    ? session.user.departments.filter((name): name is string => typeof name === 'string')
    : [];
  let departmentIds = Array.isArray(session.user.departmentIds)
    ? session.user.departmentIds.filter((id): id is string => typeof id === 'string')
    : [];

  if (!userId && session.user.email) {
    const dbUser = await prisma.user.findUnique({
      where: { email: session.user.email },
      include: { departments: true }
    });
    if (dbUser) {
      userId = dbUser.id;
      name = dbUser.name;
      role = dbUser.role;
      departments = dbUser.departments.map((d: { name: string }) => d.name);
      departmentIds = dbUser.departments.map((d: { id: string }) => d.id);
    }
  }

  if (!userId) throw new Error('Unauthorized');
  if (!['ADMIN', 'MANAGEMENT', 'GENERAL'].includes(role)) throw new Error('Forbidden');

  return { id: userId, name, role, departments, departmentIds };
}

// In-memory TTL caches to optimize latency and eliminate duplicate queries
const pipelinePermissionCache = new Map<string, { expiresAt: number; allowed: boolean }>();
const pipelineRecipientCache = new Map<string, { expiresAt: number; userIds: string[] }>();
type RecipientPermissionMeta = {
  id: string;
  isAdmin: boolean;
  permKeys: Set<string>;
};
const pipelineRecipientMetaCache = new Map<string, { expiresAt: number; recipients: RecipientPermissionMeta[] }>();
type CachedOpportunityAccess = {
  id: string;
  topic: string;
  companyId: string | null;
  ownerId: string;
  aiInboxDepartmentId: string | null;
  type: string;
  status: string;
  updatedAt: Date;
  owner: {
    id: string;
    isAiSystemUser?: boolean;
    departments?: Array<{ id: string; name: string }>;
  };
  teamMembers: Array<{
    id: string;
    departments?: Array<{ id: string; name: string }>;
  }>;
};
const opportunityReadAccessCache = new Map<string, { expiresAt: number; opportunity: CachedOpportunityAccess }>();

export function invalidateOpportunityReadAccess(opportunityId?: string) {
  if (opportunityId) {
    for (const key of opportunityReadAccessCache.keys()) {
      if (key.endsWith(`:${opportunityId}`)) {
        opportunityReadAccessCache.delete(key);
      }
    }
  } else {
    opportunityReadAccessCache.clear();
  }
}

async function hasPipelinePermission(actor: PipelineActor) {
  if (actor.role === 'ADMIN') return true;

  const now = Date.now();
  const cached = pipelinePermissionCache.get(actor.id);
  if (cached && cached.expiresAt > now) {
    return cached.allowed;
  }

  const pipelinePermission = await prisma.departmentMenuPermission.findFirst({
    where: {
      visible: true,
      menuItem: { key: 'pipeline' },
      department: { users: { some: { id: actor.id } } },
    },
    select: { id: true },
  });
  const allowed = Boolean(pipelinePermission);
  pipelinePermissionCache.set(actor.id, { expiresAt: now + 30_000, allowed });
  return allowed;
}

export async function requirePipelineActor(): Promise<PipelineActor> {
  const context = await resolveAccessContext();
  if (!context.hasPipelineAccess) throw new Error('Forbidden');
  return toPipelineActor(context);
}

export function getOpportunityAccessWhere(actor: PipelineActor): Prisma.OpportunityWhereInput {
  return buildOpportunityAccessWhere(actor);
}

export async function requireOpportunityAccess(
  opportunityId: string,
  options: {
    capability?: PipelineCapability;
    ownerOrAdmin?: boolean;
    adminOnly?: boolean;
    actor?: PipelineActor;
    context?: AccessContext;
  } = {},
) {
  const context = options.context ?? (options.actor ? undefined : await resolveAccessContext());
  const actor: PipelineActor = options.actor ?? (context
    ? toPipelineActor(context)
    : await getPipelineActorFromSession());

  const pipelineAllowed = context ? context.hasPipelineAccess : await hasPipelinePermission(actor);
  if (!pipelineAllowed) throw new Error('Forbidden');

  const isReadOnlyView = !options.adminOnly && !options.ownerOrAdmin && (options.capability === 'deal:view' || !options.capability);
  const cacheKey = `${actor.id}:${opportunityId}`;
  const now = Date.now();

  let opportunity: CachedOpportunityAccess | null = null;
  if (isReadOnlyView) {
    const cached = opportunityReadAccessCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      opportunity = cached.opportunity;
    }
  }

  if (!opportunity) {
    const isManagement = actor.role === 'MANAGEMENT';
    opportunity = await prisma.opportunity.findFirst({
      where: { id: opportunityId, ...buildOpportunityAccessWhere(actor) },
      select: {
        id: true,
        topic: true,
        companyId: true,
        ownerId: true,
        aiInboxDepartmentId: true,
        type: true,
        status: true,
        updatedAt: true,
        owner: isManagement
          ? { select: { id: true, isAiSystemUser: true, departments: { select: { id: true, name: true } } } }
          : { select: { id: true, isAiSystemUser: true } },
        teamMembers: isManagement
          ? { select: { id: true, departments: { select: { id: true, name: true } } } }
          : { select: { id: true } },
      },
    });

    if (!opportunity) throw new Error('Forbidden');

    if (isReadOnlyView) {
      opportunityReadAccessCache.set(cacheKey, { expiresAt: now + 15_000, opportunity });
    }
  }

  // Capability vocabulary as primary authority
  if (options.capability) {
    requireCapability(actor, options.capability, opportunity);
  } else if (options.adminOnly) {
    if (actor.role !== 'ADMIN') throw new Error('Forbidden');
  } else if (options.ownerOrAdmin) {
    requireCapability(actor, 'deal:manage_members', opportunity);
  } else {
    requireCapability(actor, 'deal:view', opportunity);
  }

  return { actor, opportunity, context };
}

export type OpportunityDateField = 'goodsReadyDate' | 'goodsLoadingDate' | 'dueDate';

/** Shared server-side policy for every deal-date mutation entry point. */
export async function requireOpportunityDateEdit(
  opportunityId: string,
  field: OpportunityDateField,
  actorOverride?: PipelineActor,
) {
  const access = await requireOpportunityAccess(opportunityId, {
    actor: actorOverride,
    capability: 'deal:edit_dates',
  });
  const opportunity = access.opportunity;

  if (['WON', 'LOST', 'COMPLETED', 'CANCELLED'].includes(opportunity.status)) {
    throw new Error('ARCHIVED_DEAL');
  }

  if (field === 'goodsReadyDate' || field === 'goodsLoadingDate') {
    if (opportunity.type !== 'SALES_DEAL') throw new Error('Forbidden');
    if (access.actor.role !== 'ADMIN') {
      const allowed = await prisma.departmentMenuPermission.findFirst({
        where: {
          visible: true,
          menuItem: { key: 'pipeline.information' },
          department: { users: { some: { id: access.actor.id } } },
        },
        select: { id: true },
      });
      if (!allowed) throw new Error('Forbidden');
    }
  }

  return { ...access, opportunity };
}

export function invalidatePipelineRecipientCache(opportunityId?: string) {
  if (opportunityId) {
    pipelineRecipientCache.delete(opportunityId);
    pipelineRecipientMetaCache.delete(opportunityId);
  } else {
    pipelineRecipientCache.clear();
    pipelineRecipientMetaCache.clear();
  }
}

export async function getPipelineRecipientUserIds(opportunityId: string): Promise<string[]> {
  const now = Date.now();
  const cached = pipelineRecipientCache.get(opportunityId);
  if (cached && cached.expiresAt > now) {
    return cached.userIds;
  }

  const opportunity = await prisma.opportunity.findUnique({
    where: { id: opportunityId },
    select: {
      ownerId: true,
      aiInboxDepartmentId: true,
      owner: { select: { isAiSystemUser: true, departments: { select: { id: true } } } },
      teamMembers: {
        select: { id: true, departments: { select: { id: true } } },
      },
    },
  });
  if (!opportunity) return [];

  const departmentIds = new Set<string>();
  if (opportunity.owner?.departments) {
    for (const d of opportunity.owner.departments) {
      if (d.id) departmentIds.add(d.id);
    }
  }
  for (const member of opportunity.teamMembers || []) {
    for (const d of member.departments || []) {
      if (d.id) departmentIds.add(d.id);
    }
  }
  const isUnclaimedAiInbox = Boolean(
    opportunity.owner?.isAiSystemUser && opportunity.aiInboxDepartmentId
  );
  if (isUnclaimedAiInbox && opportunity.aiInboxDepartmentId) {
    departmentIds.add(opportunity.aiInboxDepartmentId);
  }

  const directUserIds = [
    ...(opportunity.ownerId ? [opportunity.ownerId] : []),
    ...(opportunity.teamMembers || []).map((m: { id: string }) => m.id),
  ];

  let userIds: string[];
  if (departmentIds.size === 0) {
    // If the deal has no department attached to owner or team members (e.g. Admin-owned deal),
    // broadcast to all users authorized to view the Pipeline workspace.
    userIds = await resolvePipelineAudience();
  } else {
    // Include ADMINs, direct deal owners/members, MANAGEMENT colleagues in the deal's departments,
    // and target intake department members while the deal is still held by AI Agent
    const users = await prisma.user.findMany({
      where: {
        isAiSystemUser: false,
        OR: [
          { role: 'ADMIN' },
          ...(directUserIds.length > 0 ? [{ id: { in: directUserIds } }] : []),
          { role: 'MANAGEMENT', departments: { some: { id: { in: [...departmentIds] } } } },
          ...(isUnclaimedAiInbox && opportunity.aiInboxDepartmentId
            ? [{ departments: { some: { id: opportunity.aiInboxDepartmentId } } }]
            : []),
        ],
      },
      select: { id: true },
    });
    userIds = users.map((user: { id: string }) => user.id);
  }

  pipelineRecipientCache.set(opportunityId, { expiresAt: now + 10_000, userIds });
  return userIds;
}

const ACTIVITY_ONLY_ACTIONS = new Set([
  'ACTIVITY_ADDED',
  'ACTIVITY_UPDATED',
  'ACTIVITY_DELETED',
  'DEAL_ACCELERATORS_UPDATED',
  'ACCELERATORS_UPDATED',
  'AI_ACTION_PLAN_UPDATED',
  'EXTERNAL_CHAT_UPDATED',
  'HOT_NOTE_UPDATED',
]);
const NOTES_ONLY_ACTIONS = new Set(['NOTE_ADDED', 'NOTE_UPDATED', 'NOTE_DELETED']);
const SUMMARY_ONLY_ACTIONS = new Set(['DEAL_SUMMARY_UPDATED']);
const TEAM_CHAT_ACTIONS = new Set([
  'TEAM_CHAT_ADDED',
  'TEAM_CHAT_UPDATED',
  'TEAM_CHAT_LIKED',
  'TEAM_CHAT_DELETED',
]);
const PROGRESS_ACTIONS = new Set(['PROGRESS_UPDATED']);

function sanitizePayloadForOperations(payload: unknown): unknown {
  if (!payload || typeof payload !== 'object') return payload;
  const record = payload as Record<string, unknown>;
  const cloned: Record<string, unknown> = { ...record };

  if (cloned.deal && typeof cloned.deal === 'object') {
    const dealCopy = { ...(cloned.deal as Record<string, unknown>) };
    delete dealCopy.value;
    delete dealCopy.currency;
    delete dealCopy.activityLogs;
    delete dealCopy.dueDate;
    delete dealCopy.hotNote;
    delete dealCopy.lossReason;
    delete dealCopy.dealSummary;
    cloned.deal = dealCopy;
  }

  delete cloned.activityLog;
  delete cloned.hotNote;
  delete cloned.dueDate;
  return cloned;
}

async function getPipelineRecipientMeta(
  opportunityId: string,
  additionalRecipientIds: string[] = []
): Promise<RecipientPermissionMeta[]> {
  const now = Date.now();
  let base = pipelineRecipientMetaCache.get(opportunityId);

  if (!base || base.expiresAt <= now) {
    const baseUserIds = await getPipelineRecipientUserIds(opportunityId);
    if (baseUserIds.length === 0) {
      base = { expiresAt: now + 10_000, recipients: [] };
    } else {
      const users = await prisma.user.findMany({
        where: { id: { in: baseUserIds } },
        select: {
          id: true,
          role: true,
          departments: {
            select: {
              permissions: {
                where: {
                  visible: true,
                  menuItem: {
                    key: {
                      in: [
                        'pipeline.activity',
                        'pipeline.notes',
                        'pipeline.summary',
                        'pipeline.teamChat',
                        'pipeline.progress',
                      ],
                    },
                  },
                },
                select: {
                  menuItem: { select: { key: true } },
                },
              },
            },
          },
        },
      });
      const recipients: RecipientPermissionMeta[] = users.map((u) => {
        const permKeys = new Set<string>();
        for (const dept of u.departments) {
          for (const perm of dept.permissions) {
            permKeys.add(perm.menuItem.key);
          }
        }
        return {
          id: u.id,
          isAdmin: u.role === 'ADMIN',
          permKeys,
        };
      });
      base = { expiresAt: now + 10_000, recipients };
    }
    pipelineRecipientMetaCache.set(opportunityId, base);
  }

  const existingIds = new Set(base.recipients.map((r) => r.id));
  const missingExtraIds = additionalRecipientIds.filter((id) => id && !existingIds.has(id));
  if (missingExtraIds.length === 0) return base.recipients;

  const extraUsers = await prisma.user.findMany({
    where: { id: { in: missingExtraIds } },
    select: {
      id: true,
      role: true,
      departments: {
        select: {
          permissions: {
            where: {
              visible: true,
              menuItem: {
                key: {
                  in: [
                    'pipeline.activity',
                    'pipeline.notes',
                    'pipeline.summary',
                    'pipeline.teamChat',
                    'pipeline.progress',
                  ],
                },
              },
            },
            select: { menuItem: { select: { key: true } } },
          },
        },
      },
    },
  });

  const extraMeta: RecipientPermissionMeta[] = extraUsers.map((u) => {
    const permKeys = new Set<string>();
    for (const dept of u.departments) {
      for (const perm of dept.permissions) {
        permKeys.add(perm.menuItem.key);
      }
    }
    return { id: u.id, isAdmin: u.role === 'ADMIN', permKeys };
  });

  return [...base.recipients, ...extraMeta];
}

export async function notifyPrivatePipelineUpdate(
  opportunityId: string,
  payload: unknown,
  additionalRecipientIds: string[] = [],
) {
  try {
    const recipients = await getPipelineRecipientMeta(opportunityId, additionalRecipientIds);
    if (recipients.length === 0) {
      console.warn(`[PUSHER-SERVER-TRIGGER] No recipients found for deal="${opportunityId}", aborting trigger.`);
      return;
    }

    const action = (payload as { action?: string } | null | undefined)?.action || "UNKNOWN";

    // Filter recipients by menu permission for sensitive tab-scoped events
    let requiredPerm: string | null = null;
    if (ACTIVITY_ONLY_ACTIONS.has(action)) requiredPerm = 'pipeline.activity';
    else if (NOTES_ONLY_ACTIONS.has(action)) requiredPerm = 'pipeline.notes';
    else if (SUMMARY_ONLY_ACTIONS.has(action)) requiredPerm = 'pipeline.summary';
    else if (TEAM_CHAT_ACTIONS.has(action)) requiredPerm = 'pipeline.teamChat';
    else if (PROGRESS_ACTIONS.has(action)) requiredPerm = 'pipeline.progress';

    if (requiredPerm) {
      const allowedChannels = recipients
        .filter((r) => r.isAdmin || r.permKeys.has(requiredPerm!))
        .map((r) => `private-pipeline-${r.id}`);
      if (allowedChannels.length === 0) return;

      for (let i = 0; i < allowedChannels.length; i += 90) {
        await pusherServer.trigger(allowedChannels.slice(i, i + 90), 'pipeline-updated', payload);
      }
      return;
    }

    // For deal-level updates, send full payload to Sales/Admin and sanitized payload to Operations-only users
    const fullChannels = recipients
      .filter((r) => r.isAdmin || r.permKeys.has('pipeline.activity'))
      .map((r) => `private-pipeline-${r.id}`);
    const opsChannels = recipients
      .filter((r) => !r.isAdmin && !r.permKeys.has('pipeline.activity'))
      .map((r) => `private-pipeline-${r.id}`);

    const triggers: Promise<unknown>[] = [];
    for (let i = 0; i < fullChannels.length; i += 90) {
      triggers.push(pusherServer.trigger(fullChannels.slice(i, i + 90), 'pipeline-updated', payload));
    }
    if (opsChannels.length > 0) {
      const safeOpsPayload = sanitizePayloadForOperations(payload);
      for (let i = 0; i < opsChannels.length; i += 90) {
        triggers.push(pusherServer.trigger(opsChannels.slice(i, i + 90), 'pipeline-updated', safeOpsPayload));
      }
    }
    await Promise.all(triggers);
  } catch (error) {
    console.error('[PUSHER-SERVER-TRIGGER] Private pipeline Pusher trigger error:', error);
  }
}

/**
 * Resolves all user IDs authorized to view the Pipeline workspace.
 * Limited to ADMIN or users belonging to a department with visible pipeline permission.
 */
export async function resolvePipelineAudience(): Promise<string[]> {
  try {
    const users = await prisma.user.findMany({
      where: {
        OR: [
          { role: 'ADMIN' },
          {
            departments: {
              some: {
                permissions: {
                  some: {
                    visible: true,
                    menuItem: { key: 'pipeline' },
                  },
                },
              },
            },
          },
        ],
      },
      select: { id: true },
    });
    return users.map((u) => u.id);
  } catch (err) {
    console.error('[PIPELINE-SECURITY] Failed to resolve pipeline audience:', err);
    return [];
  }
}

/**
 * Broadcasts a lightweight pipeline notification across all authorized pipeline users.
 * Uses batching of 90 channels per trigger call to respect Pusher limits.
 */
export async function notifyPipelineAudience(payload: unknown): Promise<void> {
  try {
    const recipientIds = await resolvePipelineAudience();
    if (recipientIds.length === 0) return;

    const action = (payload as { action?: string } | null | undefined)?.action || 'UNKNOWN';
    console.log(`[PUSHER-SERVER-TRIGGER] notifyPipelineAudience action="${action}" to ${recipientIds.length} recipients`);

    for (let i = 0; i < recipientIds.length; i += 90) {
      const channels = recipientIds.slice(i, i + 90).map((uid) => `private-pipeline-${uid}`);
      await pusherServer.trigger(channels, 'pipeline-updated', payload);
    }
  } catch (error) {
    console.error('[PUSHER-SERVER-TRIGGER] notifyPipelineAudience error:', error);
  }
}
