import 'server-only';
import { cache } from 'react';
import { getCachedServerSession } from '@/lib/auth';
import prisma from '@/lib/prisma';
import { getUserVisibleMenuKeys } from '@/lib/actions/permission';
import type { Role } from '@prisma/client';

export interface CalendarActor {
  id: string;
  name: string | null;
  email?: string | null;
  image?: string | null;
  role: Role;
  departments: string[];
  hasInformationPerm: boolean;
  hasCardInfoPerm?: boolean;
  hasCalendarPerm?: boolean;
}

/**
 * Extracts the current authenticated user as a CalendarActor.
 * Wrapped in React.cache() and uses the verified session fast path to avoid
 * an unconditional DB query + duplicate permission lookup on every /calendar request.
 * Throws 'Unauthorized' if session is missing.
 */
export const getCalendarActorFromSession = cache(async (): Promise<CalendarActor> => {
  const session = await getCachedServerSession();
  if (!session?.user) {
    throw new Error('Unauthorized');
  }

  const sessionUser = session.user as {
    id?: string;
    name?: string | null;
    email?: string | null;
    role?: string;
    image?: string | null;
    departments?: string[];
  };

  let id = sessionUser.id;
  let name = sessionUser.name ?? null;
  let email = sessionUser.email ?? null;
  let image = sessionUser.image ?? null;
  let role = sessionUser.role as Role | undefined;
  let departments = Array.isArray(sessionUser.departments)
    ? sessionUser.departments.filter((d): d is string => typeof d === 'string')
    : undefined;

  // Fallback to DB only when session token lacks verified fields
  if (!id || !role || !['ADMIN', 'MANAGEMENT', 'GENERAL'].includes(role) || !departments) {
    const dbUser = await prisma.user.findUnique({
      where: id ? { id } : { email: email || '' },
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        role: true,
        departments: { select: { name: true } },
      },
    });

    if (!dbUser) {
      throw new Error('Unauthorized');
    }

    id = dbUser.id;
    name = dbUser.name;
    email = dbUser.email;
    image = dbUser.image;
    role = dbUser.role || 'GENERAL';
    departments = dbUser.departments.map((d: { name: string }) => d.name);
  }

  // Check pipeline.information (editable + financials), pipeline.cardInfo, and calendar in ONE lookup
  let hasInformationPerm = role === 'ADMIN';
  let hasCardInfoPerm = role === 'ADMIN';
  let hasCalendarPerm = role === 'ADMIN';
  if (role !== 'ADMIN') {
    const visibleKeys = await getUserVisibleMenuKeys(id);
    hasInformationPerm = visibleKeys.includes('pipeline.information');
    hasCardInfoPerm = visibleKeys.includes('pipeline.cardInfo');
    hasCalendarPerm = visibleKeys.includes('calendar');
  }

  return {
    id,
    name,
    email,
    image,
    role,
    departments,
    hasInformationPerm,
    hasCardInfoPerm,
    hasCalendarPerm,
  };
});

/**
 * Validates that the current actor has access to the Calendar feature.
 * Admin bypasses menu checks; other roles require the 'calendar' menu permission.
 * Throws 'Unauthorized' or 'Forbidden'.
 */
export async function requireCalendarActor(actorOverride?: CalendarActor): Promise<CalendarActor> {
  const actor = actorOverride ?? (await getCalendarActorFromSession());

  if (actor.role === 'ADMIN') {
    return actor;
  }

  if (!['MANAGEMENT', 'GENERAL'].includes(actor.role)) throw new Error('Forbidden');

  if (actor.hasCalendarPerm !== undefined) {
    if (!actor.hasCalendarPerm) {
      throw new Error('Forbidden');
    }
    return actor;
  }

  const visibleKeys = await getUserVisibleMenuKeys(actor.id);
  if (!visibleKeys.includes('calendar')) {
    throw new Error('Forbidden');
  }

  return actor;
}

/**
 * Evaluates whether an actor has edit rights for a specific deal date projection.
 * Follows the matrix from Section 6.3 of calendar-project.md:
 * - Goods Ready/Loading: Requires 'pipeline.information', SALES_DEAL, and ownerOrAdmin semantics.
 */
export function canUserEditOpportunityDate(
  actor: CalendarActor,
  opp: {
    ownerId: string;
    type?: string | null;
    owner?: { departments?: { name: string }[] } | null;
    teamMembers?: { id: string; departments?: { name: string }[] }[] | null;
  },
  itemType: 'DEAL_GOODS_READY' | 'DEAL_GOODS_LOADING',
  hasInformationPerm: boolean
): boolean {
  // 1. Check item-specific prerequisite permissions
  if (itemType === 'DEAL_GOODS_READY' || itemType === 'DEAL_GOODS_LOADING') {
    if (!hasInformationPerm) return false;
    if (opp.type && opp.type !== 'SALES_DEAL') return false;
  }

  // 2. Check ownerOrAdmin semantics
  if (actor.role === 'ADMIN') return true;

  if (actor.id === opp.ownerId) return true;

  if (actor.role === 'MANAGEMENT' && actor.departments.length > 0) {
    // Check if deal owner is in actor's departments
    const ownerDepts = opp.owner?.departments?.map(d => d.name) ?? [];
    const ownerMatches = ownerDepts.some(name => actor.departments.includes(name));
    if (ownerMatches) return true;

    // Check if any team member is in actor's departments
    if (opp.teamMembers && opp.teamMembers.length > 0) {
      const teamMatches = opp.teamMembers.some(member => {
        const memberDepts = member.departments?.map(d => d.name) ?? [];
        return memberDepts.some(name => actor.departments.includes(name));
      });
      if (teamMatches) return true;
    }
  }

  // General team members who are not the owner cannot edit deal dates
  return false;
}
