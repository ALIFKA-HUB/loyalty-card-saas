import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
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

export function parseCookieHeaderForPlaywright(
  cookieHeader: string,
  url: string,
): { name: string; value: string; url: string }[] {
  return cookieHeader
    .split(/;\s*/)
    .map((segment) => {
      const eqIdx = segment.indexOf("=");
      if (eqIdx <= 0) return null;
      return {
        name: segment.slice(0, eqIdx).trim(),
        value: segment.slice(eqIdx + 1).trim(),
        url,
      };
    })
    .filter(
      (entry): entry is { name: string; value: string; url: string } =>
        entry !== null,
    );
}

export async function createVerifiedPasswordCookieSession(
  emailPrefix = "pw-test",
  cookieName?: string,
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
  const password = `Test-${crypto.randomUUID()}-!1a`;

  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (created.error || !created.data.user) {
    throw new Error(
      `Gagal membuat pengguna uji staging: ${created.error?.message ?? "user kosong"}`,
    );
  }

  const userId = created.data.user.id;
  const jar = createInMemoryCookieJar();
  const supabase = createServerClient<Database>(
    config.url,
    config.publishableKey,
    {
      cookies: jar.cookies,
      ...(cookieName
        ? {
            cookieOptions: {
              name: cookieName,
              sameSite: "lax" as const,
              path: "/",
            },
          }
        : {}),
    },
  );

  const signedIn = await supabase.auth.signInWithPassword({ email, password });
  if (signedIn.error || !signedIn.data.session) {
    await deleteTestUserBestEffort(config, userId);
    throw new Error(
      `Gagal masuk pengguna uji staging: ${signedIn.error?.message ?? "sesi kosong"}`,
    );
  }

  return {
    userId,
    email,
    cookieHeader: jar.toHeader(),
    accessToken: signedIn.data.session.access_token,
    cleanup: () => deleteTestUserBestEffort(config, userId),
  };
}

export interface TwoScreenFixtureOptions {
  readonly browser?: Browser;
  readonly baseUrl?: string;
  readonly mode?: "stamp_item" | "stamp_receipt" | "points";
  readonly stepIdr?: number | null;
  readonly rewardCost?: number;
  readonly rewardName?: string;
  readonly customerMode?: "guest" | "verified";
  readonly outletState?: "active" | "stopped";
  readonly blockCustomerRealtime?: boolean;
  readonly reducedMotion?: "reduce" | "no-preference";
}

export interface TwoScreenFixture {
  readonly merchantId: string;
  readonly merchantName: string;
  readonly merchantSlug: string;
  readonly outletId: string;
  readonly siblingOutletId: string;
  readonly programId: string;
  readonly rewardId: string;
  readonly rewardName: string;
  readonly rewardCost: number;
  readonly cashierUserId: string;
  readonly cashierEmail: string;
  readonly customerUserId: string | null;
  readonly customerContext: BrowserContext;
  readonly customerPage: Page;
  readonly cashierContext: BrowserContext;
  readonly cashierPage: Page;
  readonly trackUserId: (userId: string) => void;
  readonly cleanup: () => Promise<void>;
}

export async function twoScreenFixture(
  options: TwoScreenFixtureOptions = {},
): Promise<TwoScreenFixture> {
  const config = readFixtureSupabaseConfig();
  const service = createClient<Database>(config.url, config.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const untyped = createClient(config.url, config.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const runId = crypto.randomUUID().slice(0, 8);
  const baseUrl =
    options.baseUrl ?? process.env.NEXT_PUBLIC_APP_URL ?? "http://127.0.0.1:3100";
  const ownedBrowser = options.browser ? null : await chromium.launch();
  const browser = options.browser ?? ownedBrowser!;

  const merchantName = `Kopi Dual ${runId}`;
  const merchantSlug = `kopi-dual-${runId}`;
  const mode = options.mode ?? "stamp_item";
  const stepIdr = options.stepIdr ?? (mode === "points" ? 10_000 : null);
  const rewardCost = options.rewardCost ?? 2;
  const rewardName = options.rewardName ?? "Es Kopi Gratis";

  const trackedUserIds = new Set<string>();
  const cashierSession = await createVerifiedPasswordCookieSession(
    `e2e-cashier-${runId}`,
  );
  trackedUserIds.add(cashierSession.userId);

  let verifiedCustomerSession: VerifiedOtpCookieSession | null = null;
  if (options.customerMode === "verified") {
    verifiedCustomerSession = await createVerifiedPasswordCookieSession(
      `e2e-customer-${runId}`,
    );
    trackedUserIds.add(verifiedCustomerSession.userId);
  }

  const { data: merchant, error: mErr } = await service
    .from("merchants")
    .insert({
      name: merchantName,
      slug: merchantSlug,
      state: "active",
    })
    .select("id")
    .single();
  if (mErr || !merchant) {
    throw new Error(`Gagal membuat merchant fixture: ${mErr?.message}`);
  }

  const { data: outlets, error: oErr } = await service
    .from("outlets")
    .insert([
      {
        merchant_id: merchant.id,
        name: `Utama ${runId}`,
        timezone: "Asia/Jakarta",
        state: options.outletState ?? "active",
      },
      {
        merchant_id: merchant.id,
        name: `Cabang Dua ${runId}`,
        timezone: "Asia/Jakarta",
        state: "active",
      },
    ])
    .select("id, name");
  if (oErr || !outlets || outlets.length < 2) {
    throw new Error(`Gagal membuat outlet fixture: ${oErr?.message}`);
  }
  const outletId =
    outlets.find((o) => o.name === `Utama ${runId}`)?.id ?? outlets[0]!.id;
  const siblingOutletId =
    outlets.find((o) => o.name === `Cabang Dua ${runId}`)?.id ?? outlets[1]!.id;

  const { error: staffErr } = await service.from("staff").insert({
    user_id: cashierSession.userId,
    merchant_id: merchant.id,
    outlet_id: outletId,
    role: "cashier",
    active: true,
  });
  if (staffErr) {
    throw new Error(`Gagal membuat kasir fixture: ${staffErr.message}`);
  }

  const { data: program, error: pErr } = await service
    .from("programs")
    .insert({
      merchant_id: merchant.id,
      mode,
      step_idr: stepIdr,
      terms: "1 stempel per transaksi memenuhi syarat.",
      published_at: new Date(Date.now() - 86_400_000).toISOString(),
    })
    .select("id")
    .single();
  if (pErr || !program) {
    throw new Error(`Gagal membuat program fixture: ${pErr?.message}`);
  }

  const { data: reward, error: rErr } = await service
    .from("rewards")
    .insert({
      program_id: program.id,
      name: rewardName,
      kind: "product",
      cost: rewardCost,
      discount_idr: null,
      active: true,
    })
    .select("id")
    .single();
  if (rErr || !reward) {
    throw new Error(`Gagal membuat hadiah fixture: ${rErr?.message}`);
  }

  const customerContext = await browser.newContext({
    reducedMotion: options.reducedMotion ?? "no-preference",
  });
  if (verifiedCustomerSession) {
    await customerContext.addCookies(
      parseCookieHeaderForPlaywright(verifiedCustomerSession.cookieHeader, baseUrl),
    );
  }
  const customerPage = await customerContext.newPage();

  if (options.blockCustomerRealtime) {
    // ponytail: blokir koneksi WebSocket Realtime di klien agar polling status berjalan
    await customerPage.addInitScript(() => {
      const NativeWebSocket = window.WebSocket;
      class BlockedRealtimeWebSocket extends EventTarget {
        static readonly CONNECTING = 0;
        static readonly OPEN = 1;
        static readonly CLOSING = 2;
        static readonly CLOSED = 3;
        readonly CONNECTING = 0;
        readonly OPEN = 1;
        readonly CLOSING = 2;
        readonly CLOSED = 3;
        readyState = 3;
        bufferedAmount = 0;
        extensions = "";
        protocol = "";
        binaryType: BinaryType = "blob";
        url: string;
        onopen: ((ev: Event) => unknown) | null = null;
        onerror: ((ev: Event) => unknown) | null = null;
        onclose: ((ev: CloseEvent) => unknown) | null = null;
        onmessage: ((ev: MessageEvent) => unknown) | null = null;

        constructor(url: string | URL) {
          super();
          this.url = String(url);
          window.setTimeout(() => {
            const errEv = new Event("error");
            this.onerror?.(errEv);
            this.dispatchEvent(errEv);
            const closeEv = new CloseEvent("close", { code: 1006, wasClean: false });
            this.onclose?.(closeEv);
            this.dispatchEvent(closeEv);
          }, 0);
        }
        close() {}
        send() {}
      }

      window.WebSocket = function (
        url: string | URL,
        protocols?: string | string[],
      ) {
        if (String(url).includes("/realtime")) {
          return new BlockedRealtimeWebSocket(url) as unknown as WebSocket;
        }
        return protocols !== undefined
          ? new NativeWebSocket(url, protocols)
          : new NativeWebSocket(url);
      } as unknown as typeof WebSocket;
      Object.assign(window.WebSocket, {
        CONNECTING: 0,
        OPEN: 1,
        CLOSING: 2,
        CLOSED: 3,
      });
    });
  }

  const cashierContext = await browser.newContext();
  await cashierContext.addCookies(
    parseCookieHeaderForPlaywright(cashierSession.cookieHeader, baseUrl),
  );
  const cashierPage = await cashierContext.newPage();
  await cashierPage.addInitScript(() => {
    const mediaDevicesMock = {
      getUserMedia: async () => {
        throw new DOMException("Permission denied", "NotAllowedError");
      },
      enumerateDevices: async () => [],
    };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: mediaDevicesMock,
    });
  });

  return {
    merchantId: merchant.id,
    merchantName,
    merchantSlug,
    outletId,
    siblingOutletId,
    programId: program.id,
    rewardId: reward.id,
    rewardName,
    rewardCost,
    cashierUserId: cashierSession.userId,
    cashierEmail: cashierSession.email,
    customerUserId: verifiedCustomerSession?.userId ?? null,
    customerContext,
    customerPage,
    cashierContext,
    cashierPage,
    trackUserId(userId: string) {
      trackedUserIds.add(userId);
    },
    async cleanup() {
      await customerContext.close().catch(() => {});
      await cashierContext.close().catch(() => {});
      if (ownedBrowser) {
        await ownedBrowser.close().catch(() => {});
      }

      try {
        const { data: memberships } = await untyped
          .from("memberships")
          .select("id, wallet_id")
          .eq("merchant_id", merchant.id);
        const membershipIds = (memberships ?? [])
          .map((m: { id?: string }) => m.id)
          .filter((id): id is string => typeof id === "string");
        const walletIds = Array.from(
          new Set(
            (memberships ?? [])
              .map((m: { wallet_id?: string }) => m.wallet_id)
              .filter((id): id is string => typeof id === "string"),
          ),
        );

        if (membershipIds.length > 0) {
          await untyped
            .from("ledger_entries")
            .delete()
            .in("membership_id", membershipIds);
          await untyped
            .from("transactions")
            .delete()
            .in("membership_id", membershipIds);
          await untyped
            .from("scan_sessions")
            .delete()
            .in("membership_id", membershipIds);
          await untyped.from("memberships").delete().in("id", membershipIds);
        }
        if (walletIds.length > 0) {
          await untyped
            .from("merge_intents")
            .delete()
            .or(
              `guest_wallet_id.in.(${walletIds.join(",")}),target_wallet_id.in.(${walletIds.join(",")})`,
            );
          await untyped.from("wallets").delete().in("id", walletIds);
        }
        await service.from("staff").delete().eq("merchant_id", merchant.id);
        await service.from("outlets").delete().eq("merchant_id", merchant.id);
        await service.from("rewards").delete().eq("program_id", program.id);
        await service.from("programs").delete().eq("id", program.id);
        await service.from("merchants").delete().eq("id", merchant.id);
        for (const uid of trackedUserIds) {
          await deleteTestUserBestEffort(config, uid);
        }
      } catch {
        // Cleanup best-effort agar error tes utama tidak tertutup.
      }
    },
  };
}

