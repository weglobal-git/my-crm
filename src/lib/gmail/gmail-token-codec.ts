import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { getSystemEncryption } from "@/lib/encryption";

const FALLBACK_ENC_PREFIX = "genc1";
const FALLBACK_KEY_DERIVATION_SALT = "crm-gmail-oauth-refresh-token";

export interface StoredGmailMailboxConfig {
  refreshToken: string;
  emailAddress: string;
  connectedByUserId?: string | null;
  connectedAt?: string | null;
  lastSyncedAt?: string | null;
}

interface SerializedEncryptedGmailConfig {
  refreshTokenEnc: string;
  emailAddress: string;
  connectedByUserId?: string | null;
  connectedAt?: string | null;
  lastSyncedAt?: string | null;
}

export interface DeserializedGmailConfigResult {
  config: StoredGmailMailboxConfig;
  /** True when read from a legacy plaintext row and should be silently re-saved encrypted. */
  needsMigration: boolean;
}

export interface StoredGmailConfigInspection {
  status: "EMPTY" | "OK" | "KEY_MISMATCH" | "MALFORMED";
  config: StoredGmailMailboxConfig | null;
  needsMigration: boolean;
  emailAddress: string | null;
  encryptionPrefix: string | null;
}

function getFallbackEncryptionKey(): Buffer | null {
  const seed =
    process.env.EXPORT_CONFIG_ENCRYPTION_KEY?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim() ||
    process.env.AUTH_SECRET?.trim() ||
    null;
  if (!seed) return null;
  return createHash("sha256")
    .update(`${FALLBACK_KEY_DERIVATION_SALT}:${seed}`)
    .digest();
}

export function encryptGmailRefreshToken(plaintext: string): string {
  const clean = plaintext.trim();
  if (!clean) {
    throw new Error("Cannot encrypt an empty Gmail refresh token.");
  }

  if (process.env.AI_SECRET_KEY_RING && process.env.AI_SECRET_ACTIVE_VERSION) {
    return getSystemEncryption().encrypt(clean);
  }

  const fallbackKey = getFallbackEncryptionKey();
  if (!fallbackKey) {
    throw new Error(
      "Server encryption secret is not configured. Set AI_SECRET_KEY_RING + AI_SECRET_ACTIVE_VERSION, EXPORT_CONFIG_ENCRYPTION_KEY, NEXTAUTH_SECRET, or AUTH_SECRET."
    );
  }

  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", fallbackKey, iv);
  let encrypted = cipher.update(clean, "utf8", "base64");
  encrypted += cipher.final("base64");
  const authTag = cipher.getAuthTag();
  return `${FALLBACK_ENC_PREFIX}:${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted}`;
}

export function decryptGmailRefreshToken(payload?: string | null): string | null {
  if (!payload || typeof payload !== "string") return null;
  const trimmed = payload.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith(`${FALLBACK_ENC_PREFIX}:`)) {
    const parts = trimmed.split(":");
    if (parts.length !== 4) return null;
    const key = getFallbackEncryptionKey();
    if (!key) return null;
    try {
      const iv = Buffer.from(parts[1], "base64");
      const authTag = Buffer.from(parts[2], "base64");
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(authTag);
      let decrypted = decipher.update(parts[3], "base64", "utf8");
      decrypted += decipher.final("utf8");
      return decrypted.trim() || null;
    } catch {
      return null;
    }
  }

  try {
    return getSystemEncryption().decrypt(trimmed).trim() || null;
  } catch {
    return null;
  }
}

export function serializeEncryptedGmailConfig(cfg: StoredGmailMailboxConfig): string {
  const payload: SerializedEncryptedGmailConfig = {
    refreshTokenEnc: encryptGmailRefreshToken(cfg.refreshToken),
    emailAddress: cfg.emailAddress.trim().toLowerCase(),
    connectedByUserId: cfg.connectedByUserId ?? null,
    connectedAt: cfg.connectedAt ?? null,
    lastSyncedAt: cfg.lastSyncedAt ?? null,
  };
  return JSON.stringify(payload);
}

let lastLoggedKeyMismatchAt = 0;

/**
 * Inspects a stored Gmail SystemConfig payload and explicitly distinguishes
 * `EMPTY`, `OK`, `KEY_MISMATCH` (encrypted by another environment's key), and `MALFORMED`.
 */
export function inspectStoredGmailConfig(
  raw?: string | null
): StoredGmailConfigInspection {
  if (!raw || typeof raw !== "string" || !raw.trim()) {
    return {
      status: "EMPTY",
      config: null,
      needsMigration: false,
      emailAddress: null,
      encryptionPrefix: null,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      status: "MALFORMED",
      config: null,
      needsMigration: false,
      emailAddress: null,
      encryptionPrefix: null,
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      status: "MALFORMED",
      config: null,
      needsMigration: false,
      emailAddress: null,
      encryptionPrefix: null,
    };
  }

  const rec = parsed as Record<string, unknown>;
  const emailAddress =
    typeof rec.emailAddress === "string" ? rec.emailAddress.trim().toLowerCase() : "";
  if (!emailAddress) {
    return {
      status: "MALFORMED",
      config: null,
      needsMigration: false,
      emailAddress: null,
      encryptionPrefix: null,
    };
  }

  const baseMeta = {
    emailAddress,
    connectedByUserId:
      typeof rec.connectedByUserId === "string" ? rec.connectedByUserId : null,
    connectedAt: typeof rec.connectedAt === "string" ? rec.connectedAt : null,
    lastSyncedAt: typeof rec.lastSyncedAt === "string" ? rec.lastSyncedAt : null,
  };

  if (typeof rec.refreshTokenEnc === "string" && rec.refreshTokenEnc.trim()) {
    const enc = rec.refreshTokenEnc.trim();
    const prefix = enc.split(":")[0] || null;
    const decrypted = decryptGmailRefreshToken(enc);
    if (!decrypted) {
      const now = Date.now();
      if (now - lastLoggedKeyMismatchAt > 60_000) {
        lastLoggedKeyMismatchAt = now;
        console.warn(
          `[GMAIL-TOKEN-KEY-MISMATCH] Stored token for ${emailAddress} (prefix=${prefix}) could not be decrypted with this environment's AI_SECRET_KEY_RING / NEXTAUTH_SECRET.`
        );
      }
      return {
        status: "KEY_MISMATCH",
        config: null,
        needsMigration: false,
        emailAddress,
        encryptionPrefix: prefix,
      };
    }
    return {
      status: "OK",
      config: { ...baseMeta, refreshToken: decrypted },
      needsMigration: false,
      emailAddress,
      encryptionPrefix: prefix,
    };
  }

  if (typeof rec.refreshToken === "string" && rec.refreshToken.trim()) {
    return {
      status: "OK",
      config: { ...baseMeta, refreshToken: rec.refreshToken.trim() },
      needsMigration: true,
      emailAddress,
      encryptionPrefix: null,
    };
  }

  return {
    status: "MALFORMED",
    config: null,
    needsMigration: false,
    emailAddress,
    encryptionPrefix: null,
  };
}

export function deserializeStoredGmailConfig(
  raw?: string | null
): DeserializedGmailConfigResult | null {
  const inspected = inspectStoredGmailConfig(raw);
  if (inspected.status !== "OK" || !inspected.config) return null;
  return {
    config: inspected.config,
    needsMigration: inspected.needsMigration,
  };
}
