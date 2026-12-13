import fs from "node:fs";
import path from "node:path";
import { createServerClient, serialize, type CookieOptions } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/supabase/database.types";

export const SEED_EMAILS = {
  admin: "admin@loyalty.example.test",
  ownerSela: "owner.sela@example.test",
  kasirKemang: "kasir.kemang@example.test",
  kasirCipete: "kasir.cipete@example.test",
  revokedSela: "revoked.sela@example.test",
  ownerRona: "owner.rona@example.test",
  kasirRona: "kasir.rona@example.test",
  pelanggan: "pelanggan@example.test",
  guest: null,
} as const;

export const SEED_SLUGS = {
  kopiSela: "kopi-sela",
  tehRona: "teh-rona",
} as const;

export const SEED_IDS = {
  users: {
    admin: "10000000-0000-4000-8000-000000000001",
    ownerSela: "10000000-0000-4000-8000-000000000002",
    kasirKemang: "10000000-0000-4000-8000-000000000003",
    kasirCipete: "10000000-0000-4000-8000-000000000004",
    revokedSela: "10000000-0000-4000-8000-000000000005",
    ownerRona: "10000000-0000-4000-8000-000000000006",
    kasirRona: "10000000-0000-4000-8000-000000000007",
    pelanggan: "10000000-0000-4000-8000-000000000008",
    guest: "10000000-0000-4000-8000-000000000009",
  },
  merchants: {
    kopiSela: "20000000-0000-4000-8000-000000000001",
    tehRona: "20000000-0000-4000-8000-000000000002",
  },
  outlets: {
    kemang: "30000000-0000-4000-8000-000000000001",
    cipete: "30000000-0000-4000-8000-000000000002",
    menteng: "30000000-0000-4000-8000-000000000003",
  },
  wallets: {
    pelanggan: "40000000-0000-4000-8000-000000000001",
    guest: "40000000-0000-4000-8000-000000000002",
  },
  platformAdmins: {
    admin: "50000000-0000-4000-8000-000000000001",
  },
  staff: {
    ownerSela: "60000000-0000-4000-8000-000000000001",
    kasirKemang: "60000000-0000-4000-8000-000000000002",
    kasirCipete: "60000000-0000-4000-8000-000000000003",
    revokedSela: "60000000-0000-4000-8000-000000000004",
    ownerRona: "60000000-0000-4000-8000-000000000005",
    kasirRona: "60000000-0000-4000-8000-000000000006",
  },
  subscriptions: {
    kemang: "70000000-0000-4000-8000-000000000001",
    cipete: "70000000-0000-4000-8000-000000000002",
    menteng: "70000000-0000-4000-8000-000000000003",
  },
  invitations: {
    sela: "80000000-0000-4000-8000-000000000001",
    rona: "80000000-0000-4000-8000-000000000002",
  },
  payments: {
    kemang: "90000000-0000-4000-8000-000000000001",
    menteng: "90000000-0000-4000-8000-000000000002",
  },
  auditEvents: {
    sela: "a0000000-0000-4000-8000-000000000001",
    rona: "a0000000-0000-4000-8000-000000000002",
  },
  requestIds: {
    selaAudit: "b0000000-0000-4000-8000-000000000001",
    ronaAudit: "b0000000-0000-4000-8000-000000000002",
  },
} as const;

export type SeedUserKey = keyof typeof SEED_IDS.users;
export type SeedMerchantKey = keyof typeof SEED_IDS.merchants;
export type SeedOutletKey = keyof typeof SEED_IDS.outlets;

export interface SyntheticStaffSeed {
  readonly staffId: string;
  readonly userId: string;
  readonly email: string;
  readonly merchantId: string;
  readonly outletId: string | null;
  readonly role: "owner" | "cashier";
  readonly active: boolean;
}

export const SEED_STAFF: readonly SyntheticStaffSeed[] = [
  {
    staffId: SEED_IDS.staff.ownerSela,
    userId: SEED_IDS.users.ownerSela,
    email: SEED_EMAILS.ownerSela,
    merchantId: SEED_IDS.merchants.kopiSela,
    outletId: null,
    role: "owner",
    active: true,
  },
  {
    staffId: SEED_IDS.staff.kasirKemang,
    userId: SEED_IDS.users.kasirKemang,
    email: SEED_EMAILS.kasirKemang,
    merchantId: SEED_IDS.merchants.kopiSela,
    outletId: SEED_IDS.outlets.kemang,
    role: "cashier",
    active: true,
  },
  {
    staffId: SEED_IDS.staff.kasirCipete,
    userId: SEED_IDS.users.kasirCipete,
    email: SEED_EMAILS.kasirCipete,
    merchantId: SEED_IDS.merchants.kopiSela,
    outletId: SEED_IDS.outlets.cipete,
    role: "cashier",
    active: true,
  },
  {
    staffId: SEED_IDS.staff.revokedSela,
    userId: SEED_IDS.users.revokedSela,
    email: SEED_EMAILS.revokedSela,
    merchantId: SEED_IDS.merchants.kopiSela,
    outletId: SEED_IDS.outlets.kemang,
    role: "cashier",
    active: false,
  },
  {
    staffId: SEED_IDS.staff.ownerRona,
    userId: SEED_IDS.users.ownerRona,
    email: SEED_EMAILS.ownerRona,
    merchantId: SEED_IDS.merchants.tehRona,
    outletId: null,
    role: "owner",
    active: true,
  },
  {
    staffId: SEED_IDS.staff.kasirRona,
    userId: SEED_IDS.users.kasirRona,
    email: SEED_EMAILS.kasirRona,
    merchantId: SEED_IDS.merchants.tehRona,
    outletId: SEED_IDS.outlets.menteng,
    role: "cashier",
    active: true,
  },
] as const;

interface FixtureSupabaseConfig {
  readonly url: string;
  readonly publishableKey: string;
  readonly serviceRoleKey: string;
}

export interface TestCookieSession {
  readonly userId: string;
  readonly cookieHeader: string;
  readonly accessToken: string;
  readonly cleanup: () => Promise<void>;
}

export interface VerifiedOtpCookieSession extends TestCookieSession {
  readonly email: string;
}

export function loadTestEnv(envFile = ".env.local"): void {
  const resolved = path.resolve(process.cwd(), envFile);
  if (fs.existsSync(resolved)) {
    process.loadEnvFile(resolved);
  }
}

function readFixtureSupabaseConfig(): FixtureSupabaseConfig {
  loadTestEnv();

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !publishableKey || !serviceRoleKey) {
    throw new Error(
      "Fixture auth membutuhkan NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, dan SUPABASE_SERVICE_ROLE_KEY.",
    );
  }

  return { url, publishableKey, serviceRoleKey };
}

function createInMemoryCookieJar() {
  const store = new Map<string, string>();

  return {
    cookies: {
      getAll(): { name: string; value: string }[] {
        return Array.from(store.entries(), ([name, value]) => ({ name, value }));
      },
      setAll(
        cookiesToSet: { name: string; value: string; options: CookieOptions }[],
      ): void {
        for (const { name, value, options } of cookiesToSet) {
          if (value === "" || options.maxAge === 0) {
            store.delete(name);
          } else {
            store.set(name, value);
          }
        }
      },
    },
    toHeader(): string {
      return Array.from(store.entries(), ([name, value]) =>
        serialize(name, value, {}),
      ).join("; ");
    },
  };
}

async function deleteTestUserBestEffort(
  config: FixtureSupabaseConfig,
  userId: string,
): Promise<void> {
  try {
    const admin = createClient<Database>(config.url, config.serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    await admin.auth.admin.deleteUser(userId);
  } catch {
    // Cleanup bersifat best-effort agar tidak menutupi hasil tes.
  }
}

export async function createGuestCookieSession(): Promise<TestCookieSession> {
  const config = readFixtureSupabaseConfig();
  const jar = createInMemoryCookieJar();
  const supabase = createServerClient<Database>(
    config.url,
    config.publishableKey,
    { cookies: jar.cookies },
  );

  const { data, error } = await supabase.auth.signInAnonymously();
  if (error || !data.user || !data.session) {
    throw new Error(
      `Gagal membuat sesi tamu anonim staging: ${error?.message ?? "user kosong"}`,
    );
  }

  const userId = data.user.id;
  return {
    userId,
    cookieHeader: jar.toHeader(),
    accessToken: data.session.access_token,
    cleanup: () => deleteTestUserBestEffort(config, userId),
  };
}

export async function createVerifiedOtpCookieSession(
  emailPrefix = "session-test",
): Promise<VerifiedOtpCookieSession> {
  const config = readFixtureSupabaseConfig();
  const admin = createClient<Database>(config.url, config.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const safePrefix = emailPrefix
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/^-+|-+$/g, "");
  const email = `${safePrefix || "test"}-${crypto.randomUUID()}@example.test`;

  const { data: linkData, error: linkError } =
    await admin.auth.admin.generateLink({
      type: "magiclink",
      email,
    });

  const emailOtp = linkData.properties?.email_otp;
  const generatedUserId = linkData.user?.id;
  if (linkError || !emailOtp || !generatedUserId) {
    throw new Error(
      `Gagal menghasilkan tautan OTP staging: ${linkError?.message ?? "email_otp tidak tersedia"}`,
    );
  }

  const jar = createInMemoryCookieJar();
  const supabase = createServerClient<Database>(
    config.url,
    config.publishableKey,
    { cookies: jar.cookies },
  );

  const { data: verifyData, error: verifyError } =
    await supabase.auth.verifyOtp({
      email,
      token: emailOtp,
      type: "email",
    });

  let finalUser = verifyData.user;
  let finalSession = verifyData.session;

  if (
    (verifyError || !finalUser || !finalSession) &&
    /rate limit/i.test(verifyError?.message ?? "")
  ) {
    // Staging GoTrue membatasi burst verifyOtp per menit; pakai akun terkonfirmasi resmi agar suite paralel/beruntun tidak flaky.
    const fallbackPassword = `Test-${crypto.randomUUID()}-!1a`;
    const { error: updateErr } = await admin.auth.admin.updateUserById(
      generatedUserId,
      { password: fallbackPassword, email_confirm: true },
    );
    if (!updateErr) {
      const { data: pwData, error: pwErr } =
        await supabase.auth.signInWithPassword({
          email,
          password: fallbackPassword,
        });
      if (!pwErr && pwData.user && pwData.session) {
        finalUser = pwData.user;
        finalSession = pwData.session;
      }
    }
  }

  if (!finalUser || !finalSession) {
    await deleteTestUserBestEffort(config, generatedUserId);
    throw new Error(
      `Gagal memverifikasi OTP staging: ${verifyError?.message ?? "sesi kosong"}`,
    );
  }

  const userId = finalUser.id;
  return {
    userId,
    email,
    cookieHeader: jar.toHeader(),
    accessToken: finalSession.access_token,
    cleanup: () => deleteTestUserBestEffort(config, userId),
  };
}

