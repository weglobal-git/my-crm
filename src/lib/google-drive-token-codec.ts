import {
  decryptGmailRefreshToken,
  encryptGmailRefreshToken,
} from "@/lib/gmail/gmail-token-codec";

const DRIVE_TOKEN_ENVELOPE_PREFIX = "drvenc:";

export interface DeserializedDriveTokenResult {
  token: string;
  needsMigration: boolean;
}

export function serializeEncryptedDriveRefreshToken(plaintext: string): string {
  const clean = plaintext.trim();
  if (!clean) {
    throw new Error("Cannot encrypt an empty Google Drive refresh token.");
  }
  return `${DRIVE_TOKEN_ENVELOPE_PREFIX}${encryptGmailRefreshToken(clean)}`;
}

export function deserializeStoredDriveRefreshToken(
  raw?: string | null
): DeserializedDriveTokenResult | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith(DRIVE_TOKEN_ENVELOPE_PREFIX)) {
    const payload = trimmed.slice(DRIVE_TOKEN_ENVELOPE_PREFIX.length);
    const decrypted = decryptGmailRefreshToken(payload);
    if (!decrypted) return null;
    return { token: decrypted, needsMigration: false };
  }

  return { token: trimmed, needsMigration: true };
}
