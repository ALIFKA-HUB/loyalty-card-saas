import { describe, expect, it } from "vitest";
import { ALLOWED_PUBLIC_ENV_KEYS, readEnv, readPublicEnv } from "./env";

const VALID_SECRET_A = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";
const VALID_SECRET_B = "ZYXWVUTSRQPONMLKJIHGFEDCBA9876543210abcdefg";

const validLocalSource: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_local_test_key",
  SCAN_HMAC_SECRET: VALID_SECRET_A,
  MERGE_HMAC_SECRET: VALID_SECRET_B,
};

describe("readEnv", () => {
  it("missingSecret: menolak konfigurasi tanpa SCAN_HMAC_SECRET saat runtime", () => {
    const withoutScanSecret: NodeJS.ProcessEnv = {
      ...validLocalSource,
      SCAN_HMAC_SECRET: undefined,
    };

    expect(() => readEnv(withoutScanSecret)).toThrow(/SCAN_HMAC_SECRET/);
  });

  it("missingSecret: menolak konfigurasi jika rahasia sama atau terlalu pendek", () => {
    expect(() =>
      readEnv({
        ...validLocalSource,
        SCAN_HMAC_SECRET: "pendek",
      }),
    ).toThrow(/SCAN_HMAC_SECRET/);

    expect(() =>
      readEnv({
        ...validLocalSource,
        MERGE_HMAC_SECRET: VALID_SECRET_A,
      }),
    ).toThrow(/MERGE_HMAC_SECRET/);
  });

  it("validLocalEnv: menerima konfigurasi lokal yang valid sesuai README", () => {
    const env = readEnv(validLocalSource);

    expect(env).toEqual({
      NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_local_test_key",
      SCAN_HMAC_SECRET: VALID_SECRET_A,
      MERGE_HMAC_SECRET: VALID_SECRET_B,
    });
  });

  it("publicBundle: hanya mengekspor variabel NEXT_PUBLIC_ yang diizinkan README", () => {
    const extraSource: NodeJS.ProcessEnv = {
      ...validLocalSource,
      NEXT_PUBLIC_UNEXPECTED_SECRET: "jangan-bocor",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-secret",
    };

    const pub = readPublicEnv(extraSource);
    const keys = Object.keys(pub).sort();

    expect(keys).toEqual([...ALLOWED_PUBLIC_ENV_KEYS].sort());
    expect(pub).not.toHaveProperty("SCAN_HMAC_SECRET");
    expect(pub).not.toHaveProperty("MERGE_HMAC_SECRET");
    expect(pub).not.toHaveProperty("NEXT_PUBLIC_UNEXPECTED_SECRET");
    expect(pub).not.toHaveProperty("SUPABASE_SERVICE_ROLE_KEY");
  });
});
