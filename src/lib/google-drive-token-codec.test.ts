import test from "node:test";
import assert from "node:assert/strict";
import {
  deserializeStoredDriveRefreshToken,
  serializeEncryptedDriveRefreshToken,
} from "./google-drive-token-codec";

const ENV_KEYS = [
  "AI_SECRET_KEY_RING",
  "AI_SECRET_ACTIVE_VERSION",
  "EXPORT_CONFIG_ENCRYPTION_KEY",
  "NEXTAUTH_SECRET",
  "AUTH_SECRET",
] as const;

function withEnv(
  overrides: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>>,
  fn: () => void
) {
  const prev: Record<string, string | undefined> = {};
  for (const k of ENV_KEYS) {
    prev[k] = process.env[k];
    if (k in overrides) {
      const val = overrides[k];
      if (val === undefined) delete process.env[k];
      else process.env[k] = val;
    }
  }
  try {
    fn();
  } finally {
    for (const k of ENV_KEYS) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

test("google-drive-token-codec: encrypts and roundtrips without plaintext leakage", () => {
  withEnv(
    {
      AI_SECRET_KEY_RING: undefined,
      AI_SECRET_ACTIVE_VERSION: undefined,
      NEXTAUTH_SECRET: "drive-token-unit-test-secret-2026",
    },
    () => {
      const raw = "1//0g_DRIVE_REFRESH_TOKEN_XYZ";
      const serialized = serializeEncryptedDriveRefreshToken(raw);
      assert.equal(serialized.startsWith("drvenc:"), true);
      assert.equal(serialized.includes(raw), false);

      const decoded = deserializeStoredDriveRefreshToken(serialized);
      assert.deepEqual(decoded, { token: raw, needsMigration: false });
    }
  );
});

test("google-drive-token-codec: reads legacy plaintext token and marks needsMigration=true", () => {
  const legacy = "1//0g_LEGACY_DRIVE_PLAINTEXT";
  const decoded = deserializeStoredDriveRefreshToken(legacy);
  assert.deepEqual(decoded, { token: legacy, needsMigration: true });
});

test("google-drive-token-codec: rejects tampered encrypted payload cleanly", () => {
  withEnv(
    {
      AI_SECRET_KEY_RING: undefined,
      AI_SECRET_ACTIVE_VERSION: undefined,
      NEXTAUTH_SECRET: "drive-token-unit-test-secret-2026",
    },
    () => {
      const serialized = serializeEncryptedDriveRefreshToken("1//0g_DRIVE_REAL");
      const tampered = `${serialized.slice(0, -6)}XXXXXX`;
      assert.equal(deserializeStoredDriveRefreshToken(tampered), null);
    }
  );
});
