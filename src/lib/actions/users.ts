"use server";

import prisma from "@/lib/prisma";
import { getCachedServerSession } from "@/lib/auth";
import { CRM_CACHE_TAGS, cachedQuery } from "@/lib/cache/crm-cache";

export async function pingActiveStatus() {
  const session = await getCachedServerSession();
  if (!session?.user?.id) return;

  try {
    await prisma.user.update({
      where: { id: session.user.id },
      data: { lastActive: new Date() },
    });
  } catch (error) {
    console.error("Failed to ping active status:", error);
  }
}

export async function pingAndGetActiveUsers() {
  const session = await getCachedServerSession();
  if (!session?.user) return [];

  const activeThreshold = new Date(Date.now() - 90 * 1000);

  try {
    const updatePromise = session.user.id
      ? prisma.user.update({
          where: { id: session.user.id },
          data: { lastActive: new Date() },
        }).catch(err => {
          console.error("Failed to update lastActive in pingAndGetActiveUsers:", err);
        })
      : Promise.resolve();

    const findPromise = prisma.user.findMany({
      where: {
        lastActive: {
          gte: activeThreshold,
        },
      },
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        role: true,
        departments: {
          select: {
            name: true,
          }
        },
        lastActive: true,
      },
      orderBy: {
        lastActive: 'desc',
      }
    });

    const [, activeUsers] = await Promise.all([updatePromise, findPromise]);
    return activeUsers;
  } catch (error) {
    console.error("Failed to ping and get active users:", error);
    return [];
  }
}

export async function getActiveUsers() {
  const session = await getCachedServerSession();
  if (!session?.user) return [];

  // Consider users active if they pinged within the last 1.5 minutes
  const activeThreshold = new Date(Date.now() - 90 * 1000);

  try {
    const activeUsers = await prisma.user.findMany({
      where: {
        lastActive: {
          gte: activeThreshold,
        },
      },
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        role: true,
        departments: {
          select: {
            name: true,
          }
        },
        lastActive: true,
      },
      orderBy: {
        lastActive: 'desc',
      }
    });

    return activeUsers;
  } catch (error) {
    console.error("Failed to get active users:", error);
    return [];
  }
}

export async function getAllUsers() {
  const session = await getCachedServerSession();
  if (!session?.user) return [];

  try {
    return await cachedQuery(
      () =>
        prisma.user.findMany({
          select: {
            id: true,
            name: true,
            email: true,
            image: true,
            role: true,
            departments: {
              select: { name: true }
            }
          },
          orderBy: { name: 'asc' }
        }),
      ["crm-users-directory-v1"],
      { revalidate: 300, tags: [CRM_CACHE_TAGS.usersDirectory] }
    );
  } catch (error) {
    console.error("Failed to get all users:", error);
    return [];
  }
}
