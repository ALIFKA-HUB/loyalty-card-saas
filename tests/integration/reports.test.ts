import crypto from "node:crypto";
import { createServerClient, serialize, type CookieOptions } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/supabase/database.types";
import { loadTestEnv } from "../fixtures/identities";
import { startTestServer, type TestServer } from "../fixtures/server";

const TEST_PORT = 3110;
const TEST_ORIGIN = `http://127.0.0.1:${TEST_PORT}`;

interface SessionPayload {
  userId: string;
  email: string;
  cookieHeader: string;
}

interface ApiSuccess<T> {
  data: T;
  request_id: string;
}

interface MerchantReportPayload {
  new_members: number;
  paid_sales: number;
  redemptions: number;
  eligible: number;
  returned: number;
  pending: number;
  return_rate: number | null;
  ready_at: string | null;
  as_of: string;
}

interface PilotCohortPayload {
  cohort: number;
  size: number;
  matured: number;
  returned: number;
  return_rate: number | null;
  ready_at: string | null;
  as_of: string;
}

function createTypedServiceClient(): SupabaseClient<Database> {
  loadTestEnv();
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}

function createUntypedServiceClient() {
  loadTestEnv();
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}

async function createVerifiedPasswordSession(
  service: SupabaseClient<Database>,
  email: string,
): Promise<SessionPayload> {
  const password = `Test-${crypto.randomUUID()}-!1a`;
  const { data: created, error: createErr } =
    await service.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
  if (createErr || !created.user) {
    throw new Error(createErr?.message ?? "Gagal buat user uji T8.2.");
  }

  const jar = new Map<string, string>();
  const client = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return Array.from(jar.entries(), ([name, value]) => ({ name, value }));
        },
        setAll(
          cookiesToSet: { name: string; value: string; options: CookieOptions }[],
        ) {
          for (const { name, value, options } of cookiesToSet) {
            if (value === "" || options.maxAge === 0) jar.delete(name);
            else jar.set(name, value);
          }
        },
      },
    },
  );

  const { data: signInData, error: signInErr } =
    await client.auth.signInWithPassword({ email, password });
  if (signInErr || !signInData.user) {
    await service.auth.admin.deleteUser(created.user.id);
    throw new Error(signInErr?.message ?? "Gagal login user uji T8.2.");
  }

  return {
    userId: signInData.user.id,
    email,
    cookieHeader: Array.from(jar.entries(), ([name, value]) =>
      serialize(name, value, {}),
    ).join("; "),
  };
}

describe("T8.2 mature 30-day cohort reports (owner M6 and admin pilot A1)", () => {
  let server: TestServer | undefined;
  let service: SupabaseClient<Database>;
  let untyped: ReturnType<typeof createUntypedServiceClient>;

  const runId = crypto.randomUUID().slice(0, 8);
  const createdMerchantIds: string[] = [];
  const createdProgramIds: string[] = [];
  const trackedUserIds: string[] = [];

  let admin!: SessionPayload;
  let owner!: SessionPayload;
  let foreignOwner!: SessionPayload;
  let cashier!: SessionPayload;

  let merchantId = "";
  let outletWibId = "";
  let outletWitId = "";
  let programId = "";
  let rewardId = "";

  beforeAll(async () => {
    loadTestEnv();
    service = createTypedServiceClient();
    untyped = createUntypedServiceClient();
    server = await startTestServer(TEST_PORT);

    admin = await createVerifiedPasswordSession(
      service,
      `t82-admin-${runId}@example.test`,
    );
    owner = await createVerifiedPasswordSession(
      service,
      `t82-owner-${runId}@example.test`,
    );
    foreignOwner = await createVerifiedPasswordSession(
      service,
      `t82-foreign-${runId}@example.test`,
    );
    cashier = await createVerifiedPasswordSession(
      service,
      `t82-cashier-${runId}@example.test`,
    );
    trackedUserIds.push(
      admin.userId,
      owner.userId,
      foreignOwner.userId,
      cashier.userId,
    );

    await service.from("platform_admins").insert({
      user_id: admin.userId,
      active: true,
    });

    const { data: merchant, error: mErr } = await service
      .from("merchants")
      .insert({
        name: `Kopi T82 ${runId}`,
        slug: `kopi-t82-${runId}`,
        state: "active",
      })
      .select("id")
      .single();
    if (mErr || !merchant) throw new Error(mErr?.message ?? "Gagal merchant");
    merchantId = merchant.id;
    createdMerchantIds.push(merchantId);

    const { data: outlets, error: oErr } = await service
      .from("outlets")
      .insert([
        {
          merchant_id: merchantId,
          name: "Kemang WIB",
          timezone: "Asia/Jakarta",
          state: "active",
        },
        {
          merchant_id: merchantId,
          name: "Jayapura WIT",
          timezone: "Asia/Jayapura",
          state: "active",
        },
      ])
      .select("id, timezone");
    if (oErr || !outlets || outlets.length !== 2) {
      throw new Error(oErr?.message ?? "Gagal outlets");
    }
    for (const o of outlets) {
      if (o.timezone === "Asia/Jakarta") outletWibId = o.id;
      if (o.timezone === "Asia/Jayapura") outletWitId = o.id;
    }

    await service.from("staff").insert([
      {
        user_id: owner.userId,
        merchant_id: merchantId,
        outlet_id: null,
        role: "owner",
        active: true,
      },
      {
        user_id: cashier.userId,
        merchant_id: merchantId,
        outlet_id: outletWibId,
        role: "cashier",
        active: true,
      },
    ]);

    const { data: program, error: pErr } = await service
      .from("programs")
      .insert({
        merchant_id: merchantId,
        mode: "points",
        step_idr: 5000,
        terms: "1 poin per Rp5.000.",
        published_at: "2026-09-01T00:00:00Z",
      })
      .select("id")
      .single();
    if (pErr || !program) throw new Error(pErr?.message ?? "Gagal program");
    programId = program.id;
    createdProgramIds.push(programId);

    const { data: reward } = await service
      .from("rewards")
      .insert({
        program_id: programId,
        name: "Kopi Gratis",
        kind: "product",
        cost: 5,
        discount_idr: null,
        active: true,
      })
      .select("id")
      .single();
    rewardId = reward!.id;
  }, 60_000);

  afterAll(async () => {
    try {
      await server?.stop();

      if (createdMerchantIds.length > 0) {
        const { data: memberships } = await untyped
          .from("memberships")
          .select("id, wallet_id")
          .in("merchant_id", createdMerchantIds);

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
          await untyped.from("ledger_entries").delete().in("membership_id", membershipIds);
          await untyped.from("transactions").delete().in("membership_id", membershipIds);
          await untyped.from("memberships").delete().in("id", membershipIds);
        }
        if (walletIds.length > 0) {
          await untyped.from("wallets").delete().in("id", walletIds);
        }
      }

      if (createdProgramIds.length > 0) {
        await service.from("rewards").delete().in("program_id", createdProgramIds);
        await service.from("programs").delete().in("id", createdProgramIds);
      }

      if (createdMerchantIds.length > 0) {
        await service.from("staff").delete().in("merchant_id", createdMerchantIds);
        await service.from("outlets").delete().in("merchant_id", createdMerchantIds);
        await service.from("merchants").delete().in("id", createdMerchantIds);
      }

      await service.from("platform_admins").delete().eq("user_id", admin.userId);
      for (const uid of trackedUserIds) {
        await service.auth.admin.deleteUser(uid).catch(() => {});
      }
    } catch {
      // Cleanup best-effort.
    }
  }, 60_000);

  async function createCustomerCard(): Promise<string> {
    const cust = await createVerifiedPasswordSession(
      service,
      `t82-cust-${crypto.randomUUID().slice(0, 8)}@example.test`,
    );
    trackedUserIds.push(cust.userId);

    const { data: wallet, error: wErr } = await service
      .from("wallets")
      .insert({ user_id: cust.userId, state: "active" })
      .select("id")
      .single();
    if (wErr || !wallet) throw new Error(wErr?.message ?? "Gagal wallet");

    const { data: card, error: cErr } = await service
      .from("memberships")
      .insert({
        wallet_id: wallet.id,
        merchant_id: merchantId,
        program_id: programId,
        balance: 0,
      })
      .select("id")
      .single();
    if (cErr || !card) throw new Error(cErr?.message ?? "Gagal card");
    return card.id;
  }

  it("enforces owner/admin isolation, 30-day window, zero-earned paid sale, free redemption exclusion, and immature null return_rate", async () => {
    const cardA = await createCustomerCard();
    const cardB = await createCustomerCard();
    const cardImmature = await createCustomerCard();

    const { error: txErr } = await untyped.from("transactions").insert([
      // cardA: pembelian Rp3.000 (earned = 0, paid = true) pada 1 Okt (Day 0) + pembelian kembali 15 Okt -> dihitung kembali!
      {
        merchant_id: merchantId,
        outlet_id: outletWibId,
        membership_id: cardA,
        actor_id: cashier.userId,
        kind: "sale",
        receipt: "T82-A0",
        business_date: "2026-10-01",
        occurred_at: "2026-10-01T10:00:00+07:00",
        paid: true,
        eligible_idr: 3000,
        earned: 0,
        spent: 0,
        snapshot: {},
      },
      {
        merchant_id: merchantId,
        outlet_id: outletWitId,
        membership_id: cardA,
        actor_id: cashier.userId,
        kind: "sale",
        receipt: "T82-A15",
        business_date: "2026-10-15",
        occurred_at: "2026-10-15T12:00:00+09:00",
        paid: true,
        eligible_idr: 10000,
        earned: 2,
        spent: 0,
        snapshot: {},
      },
      // cardB: pembelian 2 Okt (Day 0) + penukaran gratis (paid = false) 5 Okt -> NOT returned!
      {
        merchant_id: merchantId,
        outlet_id: outletWibId,
        membership_id: cardB,
        actor_id: cashier.userId,
        kind: "sale",
        receipt: "T82-B0",
        business_date: "2026-10-02",
        occurred_at: "2026-10-02T10:00:00+07:00",
        paid: true,
        eligible_idr: 10000,
        earned: 2,
        spent: 0,
        snapshot: {},
      },
      {
        merchant_id: merchantId,
        outlet_id: outletWibId,
        membership_id: cardB,
        actor_id: cashier.userId,
        kind: "claim",
        receipt: "T82-B5-FREE",
        business_date: "2026-10-05",
        occurred_at: "2026-10-05T10:00:00+07:00",
        paid: false,
        earned: 0,
        spent: 5,
        reward_id: rewardId,
        snapshot: {},
      },
      // cardImmature: pembelian 5 hari lalu pada bulan 2026-12 -> masih pending
      {
        merchant_id: merchantId,
        outlet_id: outletWibId,
        membership_id: cardImmature,
        actor_id: cashier.userId,
        kind: "sale",
        receipt: "T82-IMM",
        business_date: "2026-12-08",
        occurred_at: "2026-12-08T10:00:00+07:00",
        paid: true,
        eligible_idr: 10000,
        earned: 2,
        spent: 0,
        snapshot: {},
      },
    ]);
    expect(txErr).toBeNull();

    // 1. Kasir & pemilik asing ditolak membaca laporan
    const cashierRes = await fetch(
      `${server!.url}/api/v1/merchants/${merchantId}/reports?month=2026-10`,
      { headers: { Cookie: cashier.cookieHeader } },
    );
    expect(cashierRes.status).toBe(403);

    const foreignRes = await fetch(
      `${server!.url}/api/v1/merchants/${merchantId}/reports?month=2026-10`,
      { headers: { Cookie: foreignOwner.cookieHeader } },
    );
    expect(foreignRes.status).toBe(403);

    // 2. Laporan 2026-10 matang: 2 anggota baru, 2 eligible, 1 returned (50.0%), 3 paid_sales, 1 redemption
    const octRes = await fetch(
      `${server!.url}/api/v1/merchants/${merchantId}/reports?month=2026-10`,
      { headers: { Cookie: owner.cookieHeader } },
    );
    expect(octRes.status).toBe(200);
    const octBody = (await octRes.json()) as ApiSuccess<MerchantReportPayload>;
    expect(octBody.data).toMatchObject({
      new_members: 2,
      paid_sales: 3,
      redemptions: 1,
      eligible: 2,
      returned: 1,
      pending: 0,
      return_rate: 50.0,
    });

    // 3. Laporan 2026-12 belum matang: pending = 1, return_rate = null, ready_at terisi
    const decRes = await fetch(
      `${server!.url}/api/v1/merchants/${merchantId}/reports?month=2026-12`,
      { headers: { Cookie: owner.cookieHeader } },
    );
    expect(decRes.status).toBe(200);
    const decBody = (await decRes.json()) as ApiSuccess<MerchantReportPayload>;
    expect(decBody.data.new_members).toBe(1);
    expect(decBody.data.eligible).toBe(0);
    expect(decBody.data.pending).toBe(1);
    expect(decBody.data.return_rate).toBeNull();
    expect(decBody.data.ready_at).toBeTruthy();

    // 4. Admin pilot hanya boleh diakses admin & tanpa PII
    const nonAdminPilot = await fetch(
      `${server!.url}/api/v1/admin/pilot?cohort=1`,
      { headers: { Cookie: owner.cookieHeader } },
    );
    expect(nonAdminPilot.status).toBe(403);

    const adminPilot = await fetch(
      `${server!.url}/api/v1/admin/pilot?cohort=1`,
      { headers: { Cookie: admin.cookieHeader } },
    );
    expect(adminPilot.status).toBe(200);
    const pilotBody = (await adminPilot.json()) as ApiSuccess<PilotCohortPayload>;
    expect(pilotBody.data.cohort).toBe(1);
    expect(pilotBody.data.size).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(pilotBody)).not.toContain("@example.test");
    expect(TEST_ORIGIN).toBeTruthy();
  });
});
