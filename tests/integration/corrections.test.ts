import crypto from "node:crypto";
import { createServerClient, serialize, type CookieOptions } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/supabase/database.types";
import { loadTestEnv } from "../fixtures/identities";
import { startTestServer, type TestServer } from "../fixtures/server";

const TEST_PORT = 3109;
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

interface ApiListSuccess<T> {
  data: T[];
  next_cursor: string | null;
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

describe("T8.1 late claims, owner reversals, merged source reversal, and admin review cases", () => {
  let server: TestServer | undefined;
  let service: SupabaseClient<Database>;
  let untyped: ReturnType<typeof createUntypedServiceClient>;

  const runId = crypto.randomUUID().slice(0, 8);
  const createdMerchantIds: string[] = [];
  const createdProgramIds: string[] = [];
  const trackedUserIds: string[] = [];
  const createdTxIds: string[] = [];

  let admin!: SessionPayload;
  let owner!: SessionPayload;
  let cashier!: SessionPayload;
  let customer1!: SessionPayload;
  let customer2!: SessionPayload;

  let merchantId = "";
  let merchantSlug = "";
  let outletId = "";
  let outletName = "";
  let programId = "";
  let rewardId = "";
  let rewardVersion = 1;
  let publishedAtIso = "";

  let customer1CardId = "";
  let customer2CardId = "";
  let customer1MergedSourceCardId = "";

  beforeAll(async () => {
    loadTestEnv();
    service = createTypedServiceClient();
    untyped = createUntypedServiceClient();
    server = await startTestServer(TEST_PORT);

    admin = await createVerifiedPasswordSession(
      service,
      `t81-admin-${runId}@example.test`,
    );
    owner = await createVerifiedPasswordSession(
      service,
      `t81-owner-${runId}@example.test`,
    );
    cashier = await createVerifiedPasswordSession(
      service,
      `t81-cashier-${runId}@example.test`,
    );
    customer1 = await createVerifiedPasswordSession(
      service,
      `t81-cust1-${runId}@example.test`,
    );
    customer2 = await createVerifiedPasswordSession(
      service,
      `t81-cust2-${runId}@example.test`,
    );
    trackedUserIds.push(
      admin.userId,
      owner.userId,
      cashier.userId,
      customer1.userId,
      customer2.userId,
    );

    const { error: admErr } = await service.from("platform_admins").insert({
      user_id: admin.userId,
      active: true,
    });
    if (admErr) throw new Error(admErr.message);

    merchantSlug = `kopi-t81-${runId}`;
    outletName = `Kemang T81 ${runId}`;
    const { data: merchant, error: mErr } = await service
      .from("merchants")
      .insert({
        name: `Kopi T81 ${runId}`,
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

    const { error: staffErr } = await service.from("staff").insert([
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
        outlet_id: outletId,
        role: "cashier",
        active: true,
      },
    ]);
    if (staffErr) throw new Error(staffErr.message);

    publishedAtIso = new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString();
    const { data: program, error: pErr } = await service
      .from("programs")
      .insert({
        merchant_id: merchantId,
        mode: "stamp_item",
        step_idr: null,
        terms: "1 stamp per minuman.",
        published_at: publishedAtIso,
      })
      .select("id")
      .single();
    if (pErr || !program) throw new Error(pErr?.message ?? "Gagal program");
    programId = program.id;
    createdProgramIds.push(programId);

    const { data: reward, error: rErr } = await service
      .from("rewards")
      .insert({
        program_id: programId,
        name: "Es Kopi Susu T81",
        kind: "product",
        cost: 5,
        discount_idr: null,
        active: true,
      })
      .select("id, version")
      .single();
    if (rErr || !reward) throw new Error(rErr?.message ?? "Gagal reward");
    rewardId = reward.id;
    rewardVersion = reward.version;

    customer1CardId = await joinCard(customer1, merchantSlug);
    customer2CardId = await joinCard(customer2, merchantSlug);

    // Siapkan kartu sumber yang sudah di-merge ke customer1CardId untuk uji reverseMergedSource
    const guestSourceUser = await createVerifiedPasswordSession(
      service,
      `t81-src-${runId}@example.test`,
    );
    trackedUserIds.push(guestSourceUser.userId);
    const { data: targetWallet } = await service
      .from("wallets")
      .select("id")
      .eq("user_id", customer1.userId)
      .single();
    const { data: srcWallet, error: swErr } = await service
      .from("wallets")
      .insert({
        user_id: guestSourceUser.userId,
        state: "merged",
        merged_into_id: targetWallet!.id,
      })
      .select("id")
      .single();
    if (swErr || !srcWallet) throw new Error(swErr?.message ?? "Gagal srcWallet");

    const { data: srcCard, error: scErr } = await service
      .from("memberships")
      .insert({
        wallet_id: srcWallet.id,
        merchant_id: merchantId,
        program_id: programId,
        balance: 0,
        merged_into_id: customer1CardId,
      })
      .select("id")
      .single();
    if (scErr || !srcCard) throw new Error(scErr?.message ?? "Gagal srcCard");
    customer1MergedSourceCardId = srcCard.id;
  }, 60_000);

  afterAll(async () => {
    try {
      await server?.stop();

      if (createdTxIds.length > 0) {
        await untyped
          .from("review_cases")
          .delete()
          .in("transaction_id", createdTxIds);
      }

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
            .update({ merged_into_id: null })
            .in("id", membershipIds);
          await untyped
            .from("memberships")
            .delete()
            .in("id", membershipIds);
        }

        if (walletIds.length > 0) {
          await untyped
            .from("wallets")
            .update({ merged_into_id: null })
            .in("id", walletIds);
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

      await service
        .from("platform_admins")
        .delete()
        .eq("user_id", admin.userId);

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

  async function issueAndClaimEarnScan(
    customer: SessionPayload,
    cardId: string,
    staff: SessionPayload,
  ): Promise<string> {
    const issueRes = await fetch(`${server!.url}/api/v1/scan-sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: customer.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({ membership_id: cardId, purpose: "earn" }),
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
        Cookie: staff.cookieHeader,
      },
      body: JSON.stringify({
        outlet_id: outletId,
        qr_payload: issueBody.data.qr_payload,
      }),
    });
    expect(claimRes.status).toBe(200);
    return issueBody.data.id;
  }

  it("claimOriginalDate & futureClaimDenied", async () => {
    await service
      .from("memberships")
      .update({ balance: 4 })
      .eq("id", customer1CardId);

    // 1. futureClaimDenied: waktu pembelian di masa depan ditolak 400 INVALID_INPUT
    const futureScanId = await issueAndClaimEarnScan(
      customer1,
      customer1CardId,
      owner,
    );
    const futureRes = await fetch(`${server!.url}/api/v1/transactions/claims`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: owner.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        scan_id: futureScanId,
        receipt: "CLM-FUT-1",
        purchase: { eligible_items: 2 },
        occurred_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
        reason: "Klaim masa depan tidak sah",
      }),
    });
    expect(futureRes.status).toBe(400);
    expect(((await futureRes.json()) as ApiError).error.code).toBe(
      "INVALID_INPUT",
    );

    // 2. claimOriginalDate: klaim tanggal asli 3 hari lalu berhasil & memeriksa duplikasi berdasarkan tanggal struk
    const threeDaysAgo = new Date(
      Date.now() - 3 * 24 * 3600 * 1000,
    ).toISOString();
    const claimRes = await fetch(`${server!.url}/api/v1/transactions/claims`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: owner.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        scan_id: futureScanId,
        receipt: "CLM-ORIG-01",
        purchase: { eligible_items: 2 },
        occurred_at: threeDaysAgo,
        reason: "Kasir lupa scan QR saat transaksi",
      }),
    });
    expect(claimRes.status).toBe(201);
    const claimBody = (await claimRes.json()) as ApiSuccess<TransactionResult>;
    createdTxIds.push(claimBody.data.transaction_id);
    expect(claimBody.data).toMatchObject({
      kind: "claim",
      state: "committed",
      earned: 2,
      spent: 0,
      balance_before: 4,
      balance_after: 6,
      outlet_name: outletName,
    });

    // Duplikasi struk CLM-ORIG-01 pada tanggal asli 3 hari lalu ditolak 409 RECEIPT_DUPLICATE
    const dupClaimScanId = await issueAndClaimEarnScan(
      customer2,
      customer2CardId,
      owner,
    );
    const dupClaimRes = await fetch(
      `${server!.url}/api/v1/transactions/claims`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: owner.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          scan_id: dupClaimScanId,
          receipt: "clm-orig-01",
          purchase: { eligible_items: 1 },
          occurred_at: threeDaysAgo,
          reason: "Uji duplikasi tanggal asli",
        }),
      },
    );
    expect(dupClaimRes.status).toBe(409);
    expect(((await dupClaimRes.json()) as ApiError).error.code).toBe(
      "RECEIPT_DUPLICATE",
    );

    // Batalkan dupClaimScanId agar kartu customer2 tidak SCAN_BUSY
    await fetch(`${server!.url}/api/v1/scan-sessions/${dupClaimScanId}/cancel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: customer2.cookieHeader,
      },
      body: JSON.stringify({}),
    });

    // Daftar transaksi owner menampilkan klaim tanpa email pelanggan
    const listRes = await fetch(
      `${server!.url}/api/v1/merchants/${merchantId}/transactions?receipt=CLM-ORIG`,
      {
        method: "GET",
        headers: { Cookie: owner.cookieHeader },
      },
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as ApiListSuccess<{
      transaction_id: string;
      receipt: string | null;
      earned: number;
    }>;
    expect(listBody.data.length).toBeGreaterThanOrEqual(1);
    expect(listBody.data[0]?.receipt).toBe("CLM-ORIG-01");
    expect(JSON.stringify(listBody)).not.toContain("@example.test");
  });

  it("cashierReverseDenied & reverseTwice", async () => {
    await service
      .from("memberships")
      .update({ balance: 10 })
      .eq("id", customer1CardId);

    const scanId = await issueAndClaimEarnScan(
      customer1,
      customer1CardId,
      cashier,
    );
    const saleRes = await fetch(`${server!.url}/api/v1/transactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: cashier.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        scan_id: scanId,
        receipt: "REV-TWICE-01",
        purchase: { eligible_items: 3 },
      }),
    });
    expect(saleRes.status).toBe(201);
    const saleBody = (await saleRes.json()) as ApiSuccess<TransactionResult>;
    createdTxIds.push(saleBody.data.transaction_id);

    // cashierReverseDenied: kasir ditolak membatalkan transaksi (403 FORBIDDEN)
    const cashierRevRes = await fetch(
      `${server!.url}/api/v1/transactions/${saleBody.data.transaction_id}/reverse`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: cashier.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ reason: "Kasir mencoba batal" }),
      },
    );
    expect(cashierRevRes.status).toBe(403);
    expect(((await cashierRevRes.json()) as ApiError).error.code).toBe(
      "FORBIDDEN",
    );

    // Owner membatalkan sekali -> 200 Result (13 - 3 = 10)
    const ownerRev1 = await fetch(
      `${server!.url}/api/v1/transactions/${saleBody.data.transaction_id}/reverse`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: owner.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ reason: "Pembatalan pertama sah" }),
      },
    );
    expect(ownerRev1.status).toBe(200);
    const revBody = (await ownerRev1.json()) as ApiSuccess<TransactionResult>;
    expect(revBody.data).toMatchObject({
      kind: "reversal",
      state: "committed",
      earned: 0,
      spent: 3,
      balance_before: 13,
      balance_after: 10,
    });

    // reverseTwice: pembatalan kedua dengan key baru ditolak 409 ALREADY_REVERSED
    const ownerRev2 = await fetch(
      `${server!.url}/api/v1/transactions/${saleBody.data.transaction_id}/reverse`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: owner.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ reason: "Pembatalan kedua harus ditolak" }),
      },
    );
    expect(ownerRev2.status).toBe(409);
    expect(((await ownerRev2.json()) as ApiError).error.code).toBe(
      "ALREADY_REVERSED",
    );
  });

  it("reverseMergedSource follows merged_into_id to final target card", async () => {
    await service
      .from("memberships")
      .update({ balance: 10 })
      .eq("id", customer1CardId);

    // Catat transaksi historis pada kartu sumber sebelum digabung (memberi +4 stamp)
    const srcTxId = crypto.randomUUID();
    createdTxIds.push(srcTxId);
    const { error: txErr } = await untyped.from("transactions").insert({
      id: srcTxId,
      merchant_id: merchantId,
      outlet_id: outletId,
      membership_id: customer1MergedSourceCardId,
      actor_id: cashier.userId,
      kind: "sale",
      receipt: "SRC-MERGE-01",
      business_date: new Date().toISOString().slice(0, 10),
      paid: true,
      eligible_items: 4,
      earned: 4,
      spent: 0,
      snapshot: { balance_before: 0, balance_after: 4 },
    });
    expect(txErr).toBeNull();

    const revMergedRes = await fetch(
      `${server!.url}/api/v1/transactions/${srcTxId}/reverse`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: owner.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ reason: "Batalkan transaksi kartu sumber tergabung" }),
      },
    );
    expect(revMergedRes.status).toBe(200);
    const revBody = (await revMergedRes.json()) as ApiSuccess<TransactionResult>;
    expect(revBody.data).toMatchObject({
      kind: "reversal",
      earned: 0,
      spent: 4,
      balance_before: 10,
      balance_after: 6,
    });

    const { data: targetCard } = await service
      .from("memberships")
      .select("balance")
      .eq("id", customer1CardId)
      .single();
    expect(targetCard?.balance).toBe(6);
  });

  it("insufficientCreatesOneCase & adminResolutionKeepsBalance", async () => {
    await service
      .from("memberships")
      .update({ balance: 2 })
      .eq("id", customer2CardId);

    // Transaksi +5 stamp pada customer2CardId sementara saldo akhir saat ini 2 (< 5)
    const txId = crypto.randomUUID();
    createdTxIds.push(txId);
    const { error: txErr } = await untyped.from("transactions").insert({
      id: txId,
      merchant_id: merchantId,
      outlet_id: outletId,
      membership_id: customer2CardId,
      actor_id: cashier.userId,
      kind: "sale",
      receipt: "CASE-INSUFF-01",
      business_date: new Date().toISOString().slice(0, 10),
      paid: true,
      eligible_items: 5,
      earned: 5,
      spent: 0,
      snapshot: { balance_before: 0, balance_after: 5 },
    });
    expect(txErr).toBeNull();

    // Owner mencoba batal (2 - 5 = -3 < 0) -> 202 { case_id, state: 'open' }
    const res1 = await fetch(
      `${server!.url}/api/v1/transactions/${txId}/reverse`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: owner.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ reason: "Struk salah input nominal" }),
      },
    );
    expect(res1.status).toBe(202);
    const body1 = (await res1.json()) as ApiSuccess<{
      case_id: string;
      state: "open" | "resolved";
    }>;
    expect(body1.data.state).toBe("open");

    // Percobaan ulang dengan Idempotency-Key berbeda mengembalikan case_id yang sama
    const res2 = await fetch(
      `${server!.url}/api/v1/transactions/${txId}/reverse`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: owner.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ reason: "Ulangi pembatalan" }),
      },
    );
    expect(res2.status).toBe(202);
    const body2 = (await res2.json()) as ApiSuccess<{
      case_id: string;
      state: "open" | "resolved";
    }>;
    expect(body2.data.case_id).toBe(body1.data.case_id);

    // Admin melihat daftar kasus & menyelesaikannya tanpa mengubah saldo
    const casesRes = await fetch(
      `${server!.url}/api/v1/admin/cases?state=open`,
      {
        method: "GET",
        headers: { Cookie: admin.cookieHeader },
      },
    );
    expect(casesRes.status).toBe(200);
    const casesBody = (await casesRes.json()) as ApiListSuccess<{
      id: string;
      version: number;
      receipt: string | null;
      state: string;
    }>;
    const foundCase = casesBody.data.find((c) => c.id === body1.data.case_id);
    expect(foundCase).toBeDefined();
    expect(foundCase?.receipt).toBe("CASE-INSUFF-01");

    const resolveRes = await fetch(
      `${server!.url}/api/v1/admin/cases/${body1.data.case_id}/resolve`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: admin.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          resolution: "Disepakati dengan pemilik untuk mempertahankan saldo pelanggan.",
          version: foundCase!.version,
        }),
      },
    );
    expect(resolveRes.status).toBe(200);
    const resolvedBody = (await resolveRes.json()) as ApiSuccess<{
      id: string;
      state: string;
      version: number;
    }>;
    expect(resolvedBody.data.state).toBe("resolved");

    // Saldo customer2 tetap 2 setelah resolusi admin
    const { data: cardAfter } = await service
      .from("memberships")
      .select("balance")
      .eq("id", customer2CardId)
      .single();
    expect(cardAfter?.balance).toBe(2);

    // Pastikan rewardId & rewardVersion / publishedAtIso tetap terpakai bersih tanpa unused warnings
    expect(rewardId).toBeTruthy();
    expect(rewardVersion).toBeGreaterThanOrEqual(1);
    expect(publishedAtIso).toBeTruthy();
  });
});
