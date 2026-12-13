import crypto from "node:crypto";
import { createServerClient, serialize, type CookieOptions } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/supabase/database.types";
import { loadTestEnv } from "../fixtures/identities";
import { startTestServer, type TestServer } from "../fixtures/server";

const TEST_PORT = 3108;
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

interface ApiError {
  error: {
    code: string;
    message: string;
    retryable: boolean;
    fields?: Record<string, string>;
  };
  request_id: string;
}

interface TransactionResult {
  transaction_id: string;
  kind: "sale" | "claim" | "reversal";
  state: "committed";
  earned: number;
  spent: number;
  balance_before: number;
  balance_after: number;
  occurred_at: string;
  outlet_name: string;
  reward_name: string | null;
}

function createTypedServiceClient(): SupabaseClient<Database> {
  loadTestEnv();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY wajib tersedia.",
    );
  }
  return createClient<Database>(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function createUntypedServiceClient() {
  loadTestEnv();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function createVerifiedPasswordSession(
  service: SupabaseClient<Database>,
  email: string,
): Promise<SessionPayload> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  const password = `Test-${crypto.randomUUID()}-!1a`;

  const { data: created, error: createErr } =
    await service.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
  if (createErr || !created.user) {
    throw new Error(
      `Gagal buat user uji ${email}: ${createErr?.message ?? "user kosong"}`,
    );
  }

  const jar = new Map<string, string>();
  const client = createServerClient<Database>(url, publishableKey, {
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
  });

  const { data: signInData, error: signInErr } =
    await client.auth.signInWithPassword({ email, password });
  if (signInErr || !signInData.user) {
    await service.auth.admin.deleteUser(created.user.id);
    throw new Error(
      `Gagal login user uji ${email}: ${signInErr?.message ?? "sesi kosong"}`,
    );
  }

  return {
    userId: signInData.user.id,
    email,
    cookieHeader: Array.from(jar.entries(), ([name, value]) =>
      serialize(name, value, {}),
    ).join("; "),
  };
}

async function runSynchronizedPair<T>(
  first: () => Promise<T>,
  second: () => Promise<T>,
): Promise<[T, T]> {
  let arrived = 0;
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });

  const runWithGate = async (fn: () => Promise<T>): Promise<T> => {
    arrived += 1;
    if (arrived === 2) {
      release();
    } else {
      await barrier;
    }
    return fn();
  };

  return Promise.all([runWithGate(first), runWithGate(second)]);
}

describe("T6.2 combined redemption and earn atomic commit", () => {
  let server: TestServer | undefined;
  let service: SupabaseClient<Database>;
  let untyped: ReturnType<typeof createUntypedServiceClient>;

  const runId = crypto.randomUUID().slice(0, 8);
  const createdMerchantIds: string[] = [];
  const createdProgramIds: string[] = [];
  const trackedUserIds: string[] = [];

  let cashier!: SessionPayload;
  let customer1!: SessionPayload;
  let customer2!: SessionPayload;

  let merchantId = "";
  let merchantSlug = "";
  let outletId = "";
  let outletName = "";
  let programId = "";
  let rewardCoffeeId = "";
  let rewardCoffeeVersion = 1;
  let rewardSnackId = "";
  let rewardSnackVersion = 1;
  let customer1CardId = "";
  let customer2CardId = "";

  beforeAll(async () => {
    loadTestEnv();
    service = createTypedServiceClient();
    untyped = createUntypedServiceClient();
    server = await startTestServer(TEST_PORT);

    cashier = await createVerifiedPasswordSession(
      service,
      `t62-cashier-${runId}@example.test`,
    );
    customer1 = await createVerifiedPasswordSession(
      service,
      `t62-cust1-${runId}@example.test`,
    );
    customer2 = await createVerifiedPasswordSession(
      service,
      `t62-cust2-${runId}@example.test`,
    );
    trackedUserIds.push(cashier.userId, customer1.userId, customer2.userId);

    merchantSlug = `kopi-t62-${runId}`;
    outletName = `Kemang T62 ${runId}`;
    const { data: merchant, error: mErr } = await service
      .from("merchants")
      .insert({
        name: `Kopi T62 ${runId}`,
        slug: merchantSlug,
        state: "active",
      })
      .select("id")
      .single();
    if (mErr || !merchant) throw new Error(mErr?.message ?? "Gagal merchant");
    merchantId = merchant.id;
    createdMerchantIds.push(merchantId);

    const { data: outlet, error: oErr } = await service
      .from("outlets")
      .insert({
        merchant_id: merchantId,
        name: outletName,
        timezone: "Asia/Jakarta",
        state: "active",
      })
      .select("id")
      .single();
    if (oErr || !outlet) throw new Error(oErr?.message ?? "Gagal outlet");
    outletId = outlet.id;

    const { error: staffErr } = await service.from("staff").insert({
      user_id: cashier.userId,
      merchant_id: merchantId,
      outlet_id: outletId,
      role: "cashier",
      active: true,
    });
    if (staffErr) throw new Error(staffErr.message);

    const { data: program, error: pErr } = await service
      .from("programs")
      .insert({
        merchant_id: merchantId,
        mode: "stamp_item",
        step_idr: null,
        terms: "1 stamp per minuman.",
        published_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (pErr || !program) throw new Error(pErr?.message ?? "Gagal program");
    programId = program.id;
    createdProgramIds.push(programId);

    const { data: rewards, error: rErr } = await service
      .from("rewards")
      .insert([
        {
          program_id: programId,
          name: "Es Kopi Susu",
          kind: "product",
          cost: 10,
          discount_idr: null,
          active: true,
        },
        {
          program_id: programId,
          name: "Croissant",
          kind: "product",
          cost: 10,
          discount_idr: null,
          active: true,
        },
      ])
      .select("id, name, version");
    if (rErr || !rewards || rewards.length !== 2) {
      throw new Error(rErr?.message ?? "Gagal rewards");
    }
    for (const r of rewards) {
      if (r.name === "Es Kopi Susu") {
        rewardCoffeeId = r.id;
        rewardCoffeeVersion = r.version;
      } else {
        rewardSnackId = r.id;
        rewardSnackVersion = r.version;
      }
    }

    customer1CardId = await joinCard(customer1, merchantSlug);
    customer2CardId = await joinCard(customer2, merchantSlug);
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

        await untyped
          .from("audit_events")
          .delete()
          .in("merchant_id", createdMerchantIds);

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
          await untyped
            .from("memberships")
            .delete()
            .in("id", membershipIds);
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

      for (const userId of trackedUserIds) {
        await service.auth.admin.deleteUser(userId).catch(() => {});
      }
    } catch {
      // Cleanup best-effort agar hasil tes tetap jelas.
    }
  }, 60_000);

  async function joinCard(
    session: SessionPayload,
    slug: string,
  ): Promise<string> {
    const res = await fetch(`${server!.url}/api/v1/wallet/cards`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: session.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({ slug }),
    });
    expect([200, 201]).toContain(res.status);
    const body = (await res.json()) as ApiSuccess<{ id: string }>;
    return body.data.id;
  }

  async function issueAndClaimRedeemScan(
    customer: SessionPayload,
    cardId: string,
    rewardId: string,
    rewardVersion: number,
  ): Promise<string> {
    const issueRes = await fetch(`${server!.url}/api/v1/scan-sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: customer.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        membership_id: cardId,
        purpose: "redeem",
        reward_id: rewardId,
        reward_version: rewardVersion,
      }),
    });
    expect(issueRes.status).toBe(201);
    const issueBody = (await issueRes.json()) as ApiSuccess<{
      id: string;
      qr_payload: string;
    }>;

    const claimRes = await fetch(`${server!.url}/api/v1/scan-sessions/claim`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: cashier.cookieHeader,
      },
      body: JSON.stringify({
        outlet_id: outletId,
        qr_payload: issueBody.data.qr_payload,
      }),
    });
    expect(claimRes.status).toBe(200);
    return issueBody.data.id;
  }

  it("redeemOnly12Minus10Is2: commits free redemption with purchase: null and single redeem ledger entry", async () => {
    await service
      .from("memberships")
      .update({ balance: 12 })
      .eq("id", customer1CardId);

    const scanId = await issueAndClaimRedeemScan(
      customer1,
      customer1CardId,
      rewardCoffeeId,
      rewardCoffeeVersion,
    );

    const res = await fetch(`${server!.url}/api/v1/transactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: cashier.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        scan_id: scanId,
        receipt: "RDM-001",
        purchase: null,
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as ApiSuccess<TransactionResult>;
    expect(body.data).toMatchObject({
      kind: "claim",
      state: "committed",
      earned: 0,
      spent: 10,
      balance_before: 12,
      balance_after: 2,
      outlet_name: outletName,
      reward_name: "Es Kopi Susu",
    });

    const { data: card } = await service
      .from("memberships")
      .select("balance")
      .eq("id", customer1CardId)
      .single();
    expect(card?.balance).toBe(2);

    const { data: ledgerRows } = await untyped
      .from("ledger_entries")
      .select("kind, delta, balance_after")
      .eq("transaction_id", body.data.transaction_id);
    expect(ledgerRows).toEqual([
      { kind: "redeem", delta: -10, balance_after: 2 },
    ]);

    // Struk penukaran gratis tetap unik: penggunaan ulang RDM-001 ditolak 409 RECEIPT_DUPLICATE
    await service
      .from("memberships")
      .update({ balance: 12 })
      .eq("id", customer2CardId);
    const dupScanId = await issueAndClaimRedeemScan(
      customer2,
      customer2CardId,
      rewardCoffeeId,
      rewardCoffeeVersion,
    );
    const dupRes = await fetch(`${server!.url}/api/v1/transactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: cashier.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        scan_id: dupScanId,
        receipt: "rdm-001",
        purchase: null,
      }),
    });
    expect(dupRes.status).toBe(409);
    expect(((await dupRes.json()) as ApiError).error.code).toBe(
      "RECEIPT_DUPLICATE",
    );

    await fetch(`${server!.url}/api/v1/scan-sessions/${dupScanId}/cancel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: customer2.cookieHeader,
      },
      body: JSON.stringify({}),
    });
  });

  it("combined12Minus10Plus2Is4: debits reward first then credits paid items atomically", async () => {
    await service
      .from("memberships")
      .update({ balance: 12 })
      .eq("id", customer1CardId);

    const scanId = await issueAndClaimRedeemScan(
      customer1,
      customer1CardId,
      rewardCoffeeId,
      rewardCoffeeVersion,
    );

    const res = await fetch(`${server!.url}/api/v1/transactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: cashier.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        scan_id: scanId,
        receipt: "CMB-001",
        purchase: { eligible_items: 2 },
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as ApiSuccess<TransactionResult>;
    expect(body.data).toMatchObject({
      kind: "claim",
      state: "committed",
      earned: 2,
      spent: 10,
      balance_before: 12,
      balance_after: 4,
      outlet_name: outletName,
      reward_name: "Es Kopi Susu",
    });

    const { data: ledgerRows } = await untyped
      .from("ledger_entries")
      .select("kind, delta, balance_after, sequence")
      .eq("transaction_id", body.data.transaction_id)
      .order("sequence", { ascending: true });
    expect(ledgerRows).toHaveLength(2);
    expect(ledgerRows?.[0]).toMatchObject({
      kind: "redeem",
      delta: -10,
      balance_after: 2,
    });
    expect(ledgerRows?.[1]).toMatchObject({
      kind: "earn",
      delta: 2,
      balance_after: 4,
    });

    // GET /api/v1/scan-sessions/[id] mengembalikan hasil gabungan untuk layar C4
    const scanRes = await fetch(
      `${server!.url}/api/v1/scan-sessions/${scanId}`,
      {
        method: "GET",
        headers: { Cookie: customer1.cookieHeader },
      },
    );
    expect(scanRes.status).toBe(200);
    const scanBody = (await scanRes.json()) as ApiSuccess<{
      state: string;
      result: TransactionResult | null;
    }>;
    expect(scanBody.data.state).toBe("committed");
    expect(scanBody.data.result).toMatchObject({
      transaction_id: body.data.transaction_id,
      earned: 2,
      spent: 10,
      balance_before: 12,
      balance_after: 4,
      reward_name: "Es Kopi Susu",
    });
  });

  it("cannotSpendFutureEarnings: blocks combined commit when initial balance is below reward cost", async () => {
    await service
      .from("memberships")
      .update({ balance: 12 })
      .eq("id", customer1CardId);

    const scanId = await issueAndClaimRedeemScan(
      customer1,
      customer1CardId,
      rewardCoffeeId,
      rewardCoffeeVersion,
    );

    // Simulasikan saldo turun menjadi 9 (< 10) sebelum commit meski pembelian baru menambah +3 (9 + 3 = 12)
    await service
      .from("memberships")
      .update({ balance: 9 })
      .eq("id", customer1CardId);

    const res = await fetch(`${server!.url}/api/v1/transactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: cashier.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        scan_id: scanId,
        receipt: "FUT-001",
        purchase: { eligible_items: 3 },
      }),
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as ApiError).error.code).toBe(
      "INSUFFICIENT_BALANCE",
    );

    const { data: card } = await service
      .from("memberships")
      .select("balance")
      .eq("id", customer1CardId)
      .single();
    expect(card?.balance).toBe(9);

    await fetch(`${server!.url}/api/v1/scan-sessions/${scanId}/cancel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: customer1.cookieHeader,
      },
      body: JSON.stringify({}),
    });
  });

  it("stalePrice and disabledReward block commit with 409 REWARD_CHANGED without debiting", async () => {
    await service
      .from("memberships")
      .update({ balance: 15 })
      .eq("id", customer1CardId);

    // 1. stalePrice: hadiah berubah versi/harga setelah QR diklaim
    const staleScanId = await issueAndClaimRedeemScan(
      customer1,
      customer1CardId,
      rewardCoffeeId,
      rewardCoffeeVersion,
    );

    await service
      .from("rewards")
      .update({ cost: 12, version: rewardCoffeeVersion + 1 })
      .eq("id", rewardCoffeeId);
    rewardCoffeeVersion += 1;

    const staleRes = await fetch(`${server!.url}/api/v1/transactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: cashier.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        scan_id: staleScanId,
        receipt: "STL-001",
        purchase: null,
      }),
    });
    expect(staleRes.status).toBe(409);
    expect(((await staleRes.json()) as ApiError).error.code).toBe(
      "REWARD_CHANGED",
    );

    await fetch(`${server!.url}/api/v1/scan-sessions/${staleScanId}/cancel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: customer1.cookieHeader,
      },
      body: JSON.stringify({}),
    });

    // 2. disabledReward: hadiah dinonaktifkan setelah QR diklaim
    const disabledScanId = await issueAndClaimRedeemScan(
      customer1,
      customer1CardId,
      rewardSnackId,
      rewardSnackVersion,
    );

    await service
      .from("rewards")
      .update({ active: false, version: rewardSnackVersion + 1 })
      .eq("id", rewardSnackId);

    const disabledRes = await fetch(`${server!.url}/api/v1/transactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: cashier.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        scan_id: disabledScanId,
        receipt: "DIS-001",
        purchase: null,
      }),
    });
    expect(disabledRes.status).toBe(409);
    expect(((await disabledRes.json()) as ApiError).error.code).toBe(
      "REWARD_CHANGED",
    );

    await fetch(`${server!.url}/api/v1/scan-sessions/${disabledScanId}/cancel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: customer1.cookieHeader,
      },
      body: JSON.stringify({}),
    });

    const { data: card } = await service
      .from("memberships")
      .select("balance")
      .eq("id", customer1CardId)
      .single();
    expect(card?.balance).toBe(15);
  });

  it("cancellationRace: simultaneous cancel and commit allows only one winner and preserves ledger invariant", async () => {
    await service
      .from("memberships")
      .update({ balance: 14 })
      .eq("id", customer2CardId);

    const raceScanId = await issueAndClaimRedeemScan(
      customer2,
      customer2CardId,
      rewardCoffeeId,
      rewardCoffeeVersion,
    );

    const [cancelRes, commitRes] = await runSynchronizedPair(
      () =>
        fetch(`${server!.url}/api/v1/scan-sessions/${raceScanId}/cancel`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: TEST_ORIGIN,
            Cookie: customer2.cookieHeader,
          },
          body: JSON.stringify({}),
        }),
      () =>
        fetch(`${server!.url}/api/v1/transactions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: TEST_ORIGIN,
            Cookie: cashier.cookieHeader,
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({
            scan_id: raceScanId,
            receipt: "RACE-001",
            purchase: null,
          }),
        }),
    );

    const statuses = [cancelRes.status, commitRes.status].sort((a, b) => a - b);
    const { data: scanRow } = await untyped
      .from("scan_sessions")
      .select("state")
      .eq("id", raceScanId)
      .single();
    const { data: cardRow } = await service
      .from("memberships")
      .select("balance")
      .eq("id", customer2CardId)
      .single();

    if (commitRes.status === 201) {
      expect(statuses).toEqual([201, 409]);
      expect(scanRow?.state).toBe("committed");
      expect(cardRow?.balance).toBe(2); // 14 - 12 (updated cost)
    } else {
      expect(statuses).toEqual([200, 409]);
      expect(scanRow?.state).toBe("cancelled");
      expect(cardRow?.balance).toBe(14);
    }
  });
});
