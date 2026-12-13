import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppHttpError } from "@/shared/server/http";
import {
  formatBackupCode,
  generateScanSecrets,
  hashScanCode,
  hashScanToken,
  isValidScanTokenFormat,
  normalizeBackupCode,
} from "@/shared/server/secrets";
import { claimScanSchema, issueScanSchema } from "./scan";

const TEST_ENV_KEYS = [
  "NEXT_PUBLIC_APP_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "SCAN_HMAC_SECRET",
  "MERGE_HMAC_SECRET",
] as const;

const MERCHANT_A_ID = "10000000-0000-4000-8000-000000000001";
const MERCHANT_B_ID = "10000000-0000-4000-8000-000000000002";
const MEMBERSHIP_ID = "20000000-0000-4000-8000-000000000001";
const REWARD_ID = "30000000-0000-4000-8000-000000000001";
const OUTLET_ID = "40000000-0000-4000-8000-000000000001";

describe("T5.1 scan secrets, backup code normalization, and Zod schemas", () => {
  const originalEnv: Partial<Record<(typeof TEST_ENV_KEYS)[number], string>> = {};

  beforeAll(() => {
    for (const key of TEST_ENV_KEYS) {
      originalEnv[key] = process.env[key];
    }
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY =
      "sb_publishable_local_test_key";
    process.env.SCAN_HMAC_SECRET =
      "scan_hmac_secret_test_key_at_least_32_characters_long_001";
    process.env.MERGE_HMAC_SECRET =
      "merge_hmac_secret_test_key_at_least_32_characters_long_002";
  });

  afterAll(() => {
    for (const key of TEST_ENV_KEYS) {
      const prev = originalEnv[key];
      if (prev === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prev;
      }
    }
  });

  it("normalizeBackupCode preserves leading zeros, strips spaces/hyphens, and rejects invalid formats", () => {
    expect(normalizeBackupCode("0012 3456")).toBe("00123456");
    expect(normalizeBackupCode("0012-3456")).toBe("00123456");
    expect(normalizeBackupCode(" 0000-0001 ")).toBe("00000001");
    expect(normalizeBackupCode("03825160")).toBe("03825160");

    for (const invalid of ["", "123456", "1234567", "123456789", "0012abcd", "1234_5678"]) {
      let caught: unknown;
      try {
        normalizeBackupCode(invalid);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AppHttpError);
      const httpErr = caught as AppHttpError;
      expect(httpErr.status).toBe(400);
      expect(httpErr.code).toBe("INVALID_INPUT");
    }
  });

  it("formatBackupCode formats 8-digit code as 4+4 preserving leading zeros", () => {
    expect(formatBackupCode("00123456")).toBe("0012 3456");
    expect(formatBackupCode("00000000")).toBe("0000 0000");
    expect(formatBackupCode("0382-5160")).toBe("0382 5160");
  });

  it("generateScanSecrets generates lc1. token, bytea hex hashes, domain separation, and merchant binding", () => {
    const secrets = generateScanSecrets(MERCHANT_A_ID, 5);

    expect(secrets.rawToken.startsWith("lc1.")).toBe(true);
    expect(isValidScanTokenFormat(secrets.rawToken)).toBe(true);
    expect(secrets.tokenHashBytea).toMatch(/^\\x[0-9a-f]{64}$/);
    expect(secrets.tokenHashBytea).toBe(hashScanToken(secrets.rawToken));

    expect(secrets.candidates).toHaveLength(5);
    const uniqueCodes = new Set(secrets.candidates.map((c) => c.backupCode));
    expect(uniqueCodes.size).toBe(5);

    for (const candidate of secrets.candidates) {
      expect(candidate.backupCode).toMatch(/^\d{8}$/);
      expect(candidate.codeHashBytea).toMatch(/^\\x[0-9a-f]{64}$/);
      expect(candidate.codeHashBytea).toBe(
        hashScanCode(MERCHANT_A_ID, candidate.backupCode),
      );
      expect(candidate.codeHashBytea).toBe(
        hashScanCode(MERCHANT_A_ID.toUpperCase(), candidate.backupCode),
      );
      // Merchant binding: hash berbeda untuk merchant lain dengan kode sama
      expect(candidate.codeHashBytea).not.toBe(
        hashScanCode(MERCHANT_B_ID, candidate.backupCode),
      );
    }

    // Domain separation: token hash berbeda dari code hash meski input identik
    const sharedInput = "00123456";
    expect(hashScanToken(sharedInput)).not.toBe(
      hashScanCode(MERCHANT_A_ID, sharedInput),
    );
  });

  it("isValidScanTokenFormat checks lc1. prefix and minimum base64url length", () => {
    expect(isValidScanTokenFormat(`lc1.${"a".repeat(32)}`)).toBe(true);
    expect(isValidScanTokenFormat(`lc1.${"A9_-".repeat(11)}`)).toBe(true);
    expect(isValidScanTokenFormat("lc1.short")).toBe(false);
    expect(isValidScanTokenFormat(`lc2.${"a".repeat(43)}`)).toBe(false);
    expect(isValidScanTokenFormat(`lc1.${"a".repeat(32)}=`)).toBe(false);
    expect(isValidScanTokenFormat("0382 5160")).toBe(false);
  });

  it("issueScanSchema enforces earn vs redeem boundaries and strict keys", () => {
    expect(
      issueScanSchema.safeParse({
        membership_id: MEMBERSHIP_ID,
        purpose: "earn",
      }).success,
    ).toBe(true);

    expect(
      issueScanSchema.safeParse({
        membership_id: MEMBERSHIP_ID,
        purpose: "redeem",
        reward_id: REWARD_ID,
        reward_version: 1,
      }).success,
    ).toBe(true);

    // earn tidak boleh menyertakan reward_id atau reward_version
    expect(
      issueScanSchema.safeParse({
        membership_id: MEMBERSHIP_ID,
        purpose: "earn",
        reward_id: REWARD_ID,
      }).success,
    ).toBe(false);

    // redeem wajib menyertakan reward_id dan reward_version >= 1
    expect(
      issueScanSchema.safeParse({
        membership_id: MEMBERSHIP_ID,
        purpose: "redeem",
      }).success,
    ).toBe(false);

    expect(
      issueScanSchema.safeParse({
        membership_id: MEMBERSHIP_ID,
        purpose: "redeem",
        reward_id: REWARD_ID,
        reward_version: 0,
      }).success,
    ).toBe(false);

    // Unknown key ditolak (.strict())
    expect(
      issueScanSchema.safeParse({
        membership_id: MEMBERSHIP_ID,
        purpose: "earn",
        extra: true,
      }).success,
    ).toBe(false);
  });

  it("claimScanSchema enforces XOR qr_payload vs backup_code while allowing malformed formats through for rate-limiting", () => {
    expect(
      claimScanSchema.safeParse({
        outlet_id: OUTLET_ID,
        qr_payload: "abc",
      }).success,
    ).toBe(true);

    expect(
      claimScanSchema.safeParse({
        outlet_id: OUTLET_ID,
        backup_code: "abc",
      }).success,
    ).toBe(true);

    expect(
      claimScanSchema.safeParse({
        outlet_id: OUTLET_ID,
        backup_code: "123456",
      }).success,
    ).toBe(true);

    // Menolak kedua field sekaligus atau kosong keduanya
    expect(
      claimScanSchema.safeParse({
        outlet_id: OUTLET_ID,
        qr_payload: "lc1.test",
        backup_code: "0382 5160",
      }).success,
    ).toBe(false);

    expect(
      claimScanSchema.safeParse({
        outlet_id: OUTLET_ID,
      }).success,
    ).toBe(false);

    expect(
      claimScanSchema.safeParse({
        outlet_id: OUTLET_ID,
        backup_code: "   ",
      }).success,
    ).toBe(false);

    // Menolak koersi angka pada backup_code
    expect(
      claimScanSchema.safeParse({
        outlet_id: OUTLET_ID,
        backup_code: 123456,
      }).success,
    ).toBe(false);
  });
});
