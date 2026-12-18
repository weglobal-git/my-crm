import "server-only";

import prisma from "@/lib/prisma";
import {
  deserializeStoredDriveRefreshToken,
  serializeEncryptedDriveRefreshToken,
} from "./google-drive-token-codec";

export const GOOGLE_DRIVE_CONFIG_ID = "global";

export async function readGoogleDriveRefreshToken(): Promise<string | null> {
  const row = await prisma.systemConfig.findUnique({
    where: { id: GOOGLE_DRIVE_CONFIG_ID },
    select: { googleRefreshToken: true },
  });
  const decoded = deserializeStoredDriveRefreshToken(row?.googleRefreshToken);
  if (!decoded) return null;

  if (decoded.needsMigration) {
    try {
      const encrypted = serializeEncryptedDriveRefreshToken(decoded.token);
      await prisma.systemConfig.update({
        where: { id: GOOGLE_DRIVE_CONFIG_ID },
        data: { googleRefreshToken: encrypted },
      });
    } catch (err) {
      console.warn(
        "[GOOGLE-DRIVE] Deferred plaintext refresh-token migration:",
        err instanceof Error ? err.message : err
      );
    }
  }

  return decoded.token;
}

export async function saveGoogleDriveRefreshToken(refreshToken: string): Promise<void> {
  const encrypted = serializeEncryptedDriveRefreshToken(refreshToken);
  await prisma.systemConfig.upsert({
    where: { id: GOOGLE_DRIVE_CONFIG_ID },
    update: { googleRefreshToken: encrypted },
    create: { id: GOOGLE_DRIVE_CONFIG_ID, googleRefreshToken: encrypted },
  });
}

export async function clearGoogleDriveRefreshToken(): Promise<void> {
  await prisma.systemConfig.update({
    where: { id: GOOGLE_DRIVE_CONFIG_ID },
    data: { googleRefreshToken: null },
  });
}
