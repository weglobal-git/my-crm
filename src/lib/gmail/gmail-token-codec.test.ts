import test from "node:test";
import assert from "node:assert/strict";
import {
  decryptGmailRefreshToken,
  deserializeStoredGmailConfig,
  encryptGmailRefreshToken,
  inspectStoredGmailConfig,
  serializeEncryptedGmailConfig,
} from "./gmail-token-codec";

const ENV_KEYS = [
  "AI_SECRET_KEY_RING",
  "AI_SECRET_ACTIVE_VERSION",
  "EXPORT_CONFIG_ENCRYPTION_KEY",
  "NEXTAUTH_SECRET",
  "AUTH_SECRET",
] as const;

function withEnv(overrides: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>>, fn: () => void) {
  const prev: Record<string, string | undefined> = {};
  for (const k of ENV_KEYS) {
    prev[k] = process.env[k];
    if (k in overrides) {
      const val = overrides[k];
      if (val === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = val;
      }
    }
  }
  try {
    fn();
  } finally {
    for (const k of ENV_KEYS) {
      if (prev[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = prev[k];
      }
    }
  }
}

test("gmail-token-codec: encrypts with fallback secret and never writes plaintext refreshToken", () => {
  withEnv(
    {
      AI_SECRET_KEY_RING: undefined,
      AI_SECRET_ACTIVE_VERSION: undefined,
      EXPORT_CONFIG_ENCRYPTION_KEY: undefined,
      NEXTAUTH_SECRET: "unit-test-nextauth-secret-value-2026",
      AUTH_SECRET: undefined,
    },
    () => {
      const secretToken = "1//0g_FAKE_REFRESH_TOKEN_ABC123";
      const serialized = serializeEncryptedGmailConfig({
        refreshToken: secretToken,
        emailAddress: "Export@Carebeau-Enjoy.com ",
        connectedByUserId: "user_1",
        connectedAt: "2026-12-18T00:00:00.000Z",
        lastSyncedAt: null,
      });

      assert.equal(serialized.includes(secretToken), false, "Plaintext refresh token must not appear in serialized JSON");
      const rawObj = JSON.parse(serialized) as Record<string, unknown>;
      assert.equal("refreshToken" in rawObj, false);
      assert.equal(typeof rawObj.refreshTokenEnc, "string");
      assert.equal(rawObj.emailAddress, "export@carebeau-enjoy.com");

      const decoded = deserializeStoredGmailConfig(serialized);
      assert.ok(decoded);
      assert.equal(decoded.needsMigration, false);
      assert.equal(decoded.config.refreshToken, secretToken);
      assert.equal(decoded.config.emailAddress, "export@carebeau-enjoy.com");
      assert.equal(decoded.config.connectedByUserId, "user_1");
    }
  );
});

test("gmail-token-codec: reads legacy plaintext JSON and flags needsMigration=true", () => {
  withEnv(
    {
      AI_SECRET_KEY_RING: undefined,
      AI_SECRET_ACTIVE_VERSION: undefined,
      NEXTAUTH_SECRET: "unit-test-nextauth-secret-value-2026",
    },
    () => {
      const legacyJson = JSON.stringify({
        refreshToken: "1//0g_LEGACY_PLAINTEXT_TOKEN",
        emailAddress: "export@carebeau-enjoy.com",
        connectedAt: "2026-10-01T00:00:00.000Z",
      });

      const decoded = deserializeStoredGmailConfig(legacyJson);
      assert.ok(decoded);
      assert.equal(decoded.needsMigration, true);
      assert.equal(decoded.config.refreshToken, "1//0g_LEGACY_PLAINTEXT_TOKEN");
      assert.equal(decoded.config.emailAddress, "export@carebeau-enjoy.com");
    }
  );
});

test("gmail-token-codec: refuses to persist plaintext when no server secret is configured", () => {
  withEnv(
    {
      AI_SECRET_KEY_RING: undefined,
      AI_SECRET_ACTIVE_VERSION: undefined,
      EXPORT_CONFIG_ENCRYPTION_KEY: undefined,
      NEXTAUTH_SECRET: undefined,
      AUTH_SECRET: undefined,
    },
    () => {
      assert.throws(() => encryptGmailRefreshToken("1//0g_SECRET"), /Server encryption secret is not configured/);
    }
  );
});

test("gmail-token-codec: rejects tampered ciphertext cleanly", () => {
  withEnv(
    {
      AI_SECRET_KEY_RING: undefined,
      AI_SECRET_ACTIVE_VERSION: undefined,
      NEXTAUTH_SECRET: "unit-test-nextauth-secret-value-2026",
    },
    () => {
      const enc = encryptGmailRefreshToken("1//0g_REAL_TOKEN");
      const parts = enc.split(":");
      const tampered = `${parts[0]}:${parts[1]}:${parts[2]}:AAAA${parts[3].slice(4)}`;
      assert.equal(decryptGmailRefreshToken(tampered), null);
      assert.equal(
        deserializeStoredGmailConfig(
          JSON.stringify({ refreshTokenEnc: tampered, emailAddress: "export@carebeau-enjoy.com" })
        ),
        null
      );
      const inspected = inspectStoredGmailConfig(
        JSON.stringify({ refreshTokenEnc: tampered, emailAddress: "export@carebeau-enjoy.com" })
      );
      assert.equal(inspected.status, "KEY_MISMATCH");
      assert.equal(inspected.emailAddress, "export@carebeau-enjoy.com");
      assert.equal(inspected.encryptionPrefix, "genc1");
    }
  );
});
