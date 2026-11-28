"use server";

import prisma from "@/lib/prisma";
import { getCachedServerSession, invalidateAuthUserCache } from "@/lib/auth";
import { invalidateCrmUsersDirectoryTags } from "@/lib/cache/crm-cache";

export async function updateProfileImage(imageUrl: string) {
  const session = await getCachedServerSession();

  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }

  try {
    const updatedUser = await prisma.user.update({
      where: { id: session.user.id },
      data: { image: imageUrl },
    });

    invalidateAuthUserCache(session.user.id);
    invalidateCrmUsersDirectoryTags();
    return { success: true, image: updatedUser.image };
  } catch (error) {
    console.error("Error updating profile image:", error);
    throw new Error("Failed to update profile image");
  }
}

export async function updateProfileName(name: string) {
  const session = await getCachedServerSession();

  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }

  try {
    const updatedUser = await prisma.user.update({
      where: { id: session.user.id },
      data: { name },
    });

    invalidateAuthUserCache(session.user.id);
    invalidateCrmUsersDirectoryTags();
    return { success: true, name: updatedUser.name };
  } catch (error) {
    console.error("Error updating profile name:", error);
    throw new Error("Failed to update profile name");
  }
}
