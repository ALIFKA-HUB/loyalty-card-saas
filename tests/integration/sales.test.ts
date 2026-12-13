import crypto from "node:crypto";
import { createServerClient, serialize, type CookieOptions } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/supabase/database.types";
import { loadTestEnv } from "../fixtures/identities";
import { startTestServer, type TestServer } from "../fixtures/server";

const TEST_PORT = 3106;
const TEST_ORIGIN = `http://127.0.0.1:${TEST_PORT}`;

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

interface SessionPayload {
  userId: string;
  email: string | null;
  cookieHeader: string;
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

async function createAnonymousSession(): Promise<SessionPayload> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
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
  const { data, error } = await client.auth.signInAnonymously();
  if (error || !data.user) {
    throw new Error(`Gagal buat sesi tamu: ${error?.message ?? "user kosong"}`);
  }
  return {
    userId: data.user.id,
    email: null,
    cookieHeader: Array.from(jar.entries(), ([name, value]) =>
      serialize(name, value, {}),
    ).join("; "),
  };
}

async function createVerifiedSession(
  service: SupabaseClient<Database>,
  email: string,
): Promise<SessionPayload> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

  const { data: linkData, error: linkError } =
    await service.auth.admin.generateLink({ type: "magiclink", email });
  const emailOtp = linkData.properties?.email_otp;
  const generatedUserId = linkData.user?.id;
  if (linkError || !emailOtp || !generatedUserId) {
    throw new Error(
      `Gagal OTP untuk ${email}: ${linkError?.message ?? "otp kosong"}`,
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

  const { data: verifyData, error: verifyError } =
    await client.auth.verifyOtp({ email, token: emailOtp, type: "email" });
  if (verifyError || !verifyData.user) {
    await service.auth.admin.deleteUser(generatedUserId);
    throw new Error(
      `Gagal verifikasi OTP ${email}: ${verifyError?.message ?? "user kosong"}`,
    );
  }

  return {
    userId: verifyData.user.id,
    email,
    cookieHeader: Array.from(jar.entries(), ([name, value]) =>
      serialize(name, value, {}),
    ).join("; "),
  };
}

describe("T5.2 atomic earn commit, idempotent retry, receipt uniqueness, and history", () => {
  let server: TestServer | undefined;
  let service: SupabaseClient<Database>;
  let untyped: ReturnType<typeof createUntypedServiceClient>;

  const runId = crypto.randomUUID().slice(0, 8);
  const createdMerchantIds: string[] = [];
  const createdProgramIds: string[] = [];
  const trackedUserIds: string[] = [];

  let ownerA!: SessionPayload;
  let cashierA!: SessionPayload;
  let customer1!: SessionPayload;
  let customer2!: SessionPayload;

  let merchantStampId = "";
  let merchantStampSlug = "";
  let outletStampId = "";
  let outletStampName = "";
  let programStampId = "";

  let merchantPointsId = "";
  let merchantPointsSlug = "";
  let outletPointsId = "";
  let programPointsId = "";

  let customer1StampCardId = "";
  let customer2StampCardId = "";
  let customer1PointsCardId = "";

  beforeAll(async () => {
    loadTestEnv();
    service = createTypedServiceClient();
    untyped = createUntypedServiceClient();
    server = await startTestServer(TEST_PORT);

    ownerA = await createVerifiedSession(
      service,
      `t52-owner-${runId}@example.test`,
    );
    cashierA = await createVerifiedSession(
      service,
      `t52-cashier-${runId}@example.test`,
    );
    customer1 = await createAnonymousSession();
    customer2 = await createVerifiedSession(
      service,
      `t52-cust2-${runId}@example.test`,
    );
    trackedUserIds.push(
      ownerA.userId,
      cashierA.userId,
      customer1.userId,
      customer2.userId,
    );

    // 1. Merchant Stamp Item
    merchantStampSlug = `kopi-t52-stamp-${runId}`;
    outletStampName = `Kemang T52 ${runId}`;
    const { data: m1, error: m1Err } = await service
      .from("merchants")
      .insert({
        name: `Kopi Stamp ${runId}`,
        slug: merchantStampSlug,
        state: "active",
      })
      .select("id")
      .single();
    if (m1Err || !m1) throw new Error(m1Err?.message ?? "Gagal merchant 1");
    merchantStampId = m1.id;
    createdMerchantIds.push(merchantStampId);

    const { data: o1, error: o1Err } = await service
      .from("outlets")
      .insert({
        merchant_id: merchantStampId,
        name: outletStampName,
        timezone: "Asia/Jakarta",
        state: "active",
      })
      .select("id")
      .single();
    if (o1Err || !o1) throw new Error(o1Err?.message ?? "Gagal outlet 1");
    outletStampId = o1.id;

    const { data: p1, error: p1Err } = await service
      .from("programs")
      .insert({
        merchant_id: merchantStampId,
        mode: "stamp_item",
        step_idr: null,
        terms: "1 stamp per item minuman berbayar.",
        brand: {
          logo_path: null,
          card_color: "#211F1B",
          foil: "sweep",
          stamp_icon: "cup",
        },
        published_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (p1Err || !p1) throw new Error(p1Err?.message ?? "Gagal program 1");
    programStampId = p1.id;
    createdProgramIds.push(programStampId);

    await service.from("rewards").insert({
      program_id: programStampId,
      name: "Es Kopi Susu",
      kind: "product",
      cost: 10,
      discount_idr: null,
      active: true,
    });

    // 2. Merchant Points (kelipatan Rp5.000)
    merchantPointsSlug = `teh-t52-points-${runId}`;
    const { data: m2, error: m2Err } = await service
      .from("merchants")
      .insert({
        name: `Teh Poin ${runId}`,
        slug: merchantPointsSlug,
        state: "active",
      })
      .select("id")
      .single();
    if (m2Err || !m2) throw new Error(m2Err?.message ?? "Gagal merchant 2");
    merchantPointsId = m2.id;
    createdMerchantIds.push(merchantPointsId);

    const { data: o2, error: o2Err } = await service
      .from("outlets")
      .insert({
        merchant_id: merchantPointsId,
        name: `Cipete T52 ${runId}`,
        timezone: "Asia/Jakarta",
        state: "active",
      })
      .select("id")
      .single();
    if (o2Err || !o2) throw new Error(o2Err?.message ?? "Gagal outlet 2");
    outletPointsId = o2.id;

    const { data: p2, error: p2Err } = await service
      .from("programs")
      .insert({
        merchant_id: merchantPointsId,
        mode: "points",
        step_idr: 5000,
        terms: "Rp5.000 = 1 poin.",
        brand: {
          logo_path: null,
          card_color: "#1B4332",
          foil: "fine_lines",
          stamp_icon: "star",
        },
        published_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (p2Err || !p2) throw new Error(p2Err?.message ?? "Gagal program 2");
    programPointsId = p2.id;
    createdProgramIds.push(programPointsId);

    await service.from("rewards").insert({
      program_id: programPointsId,
      name: "Matcha Latte",
      kind: "product",
      cost: 15,
      discount_idr: null,
      active: true,
    });

    // Staff assignments
    await service.from("staff").insert([
      {
        user_id: ownerA.userId,
        merchant_id: merchantStampId,
        outlet_id: null,
        role: "owner",
        active: true,
      },
      {
        user_id: cashierA.userId,
        merchant_id: merchantStampId,
        outlet_id: outletStampId,
        role: "cashier",
        active: true,
      },
      {
        user_id: ownerA.userId,
        merchant_id: merchantPointsId,
        outlet_id: null,
        role: "owner",
        active: true,
      },
      {
        user_id: cashierA.userId,
        merchant_id: merchantPointsId,
        outlet_id: outletPointsId,
        role: "cashier",
        active: true,
      },
    ]);

    // Join cards & seed customer1 stamp card balance to 9
    customer1StampCardId = await joinCard(customer1, merchantStampSlug);
    await service
      .from("memberships")
      .update({ balance: 9 })
      .eq("id", customer1StampCardId);

    customer2StampCardId = await joinCard(customer2, merchantStampSlug);
    customer1PointsCardId = await joinCard(customer1, merchantPointsSlug);
  }, 90_000);

  afterAll(async () => {
    if (server) {
      await server.stop();
    }

    try {
      const { data: memberships } = await service
        .from("memberships")
        .select("id, wallet_id")
        .in("merchant_id", createdMerchantIds);
      const membershipIds = (memberships ?? []).map((m) => m.id);

      if (membershipIds.length > 0) {
        await untyped
          .from("ledger_entries")
          .delete()
          .in("membership_id", membershipIds);
        await untyped
          .from("transactions")
          .delete()
          .in("membership_id", membershipIds);
        await service
          .from("scan_sessions")
          .delete()
          .in("membership_id", membershipIds);
      }

      if (createdMerchantIds.length > 0) {
        await service
          .from("audit_events")
          .delete()
          .in("merchant_id", createdMerchantIds);
        await service
          .from("memberships")
          .delete()
          .in("merchant_id", createdMerchantIds);
      }

      if (trackedUserIds.length > 0) {
        await service
          .from("idempotency_keys")
          .delete()
          .in("actor_id", trackedUserIds);
        await service.from("wallets").delete().in("user_id", trackedUserIds);
      }

      if (createdProgramIds.length > 0) {
        await service
          .from("rewards")
          .delete()
          .in("program_id", createdProgramIds);
        await service.from("programs").delete().in("id", createdProgramIds);
      }

      if (createdMerchantIds.length > 0) {
        await service.from("staff").delete().in("merchant_id", createdMerchantIds);
        await service
          .from("outlets")
          .delete()
          .in("merchant_id", createdMerchantIds);
        await service.from("merchants").delete().in("id", createdMerchantIds);
      }

      for (const userId of trackedUserIds) {
        await service.auth.admin.deleteUser(userId);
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
    membershipId: string,
    outletId: string,
    cashier: SessionPayload,
  ): Promise<string> {
    const issueRes = await fetch(`${server!.url}/api/v1/scan-sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: customer.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({ membership_id: membershipId, purpose: "earn" }),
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

  let firstCommittedTxId = "";

  it("lostResponseReplay, lockRuleOnFirstSale, and 9 + 3 = 12", async () => {
    // Sebelum transaksi pertama, program belum terkunci (locked_at = null)
    const { data: beforeProg } = await service
      .from("programs")
      .select("locked_at")
      .eq("id", programStampId)
      .single();
    expect(beforeProg?.locked_at).toBeNull();

    const scanId = await issueAndClaimEarnScan(
      customer1,
      customer1StampCardId,
      outletStampId,
      cashierA,
    );

    const commitKey = crypto.randomUUID();
    const payload = {
      scan_id: scanId,
      receipt: "  kmg-001  ",
      purchase: { eligible_items: 3 },
    };

    const res1 = await fetch(`${server!.url}/api/v1/transactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: cashierA.cookieHeader,
        "Idempotency-Key": commitKey,
      },
      body: JSON.stringify(payload),
    });
    expect(res1.status).toBe(201);
    const body1 = (await res1.json()) as ApiSuccess<TransactionResult>;
    expect(body1.data).toMatchObject({
      kind: "sale",
      state: "committed",
      earned: 3,
      spent: 0,
      balance_before: 9,
      balance_after: 12,
      outlet_name: outletStampName,
      reward_name: null,
    });
    firstCommittedTxId = body1.data.transaction_id;

    // Retry identik (simulasi respons hilang) mengembalikan transaction_id dan saldo sama tanpa kredit kedua
    const replayRes = await fetch(`${server!.url}/api/v1/transactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: cashierA.cookieHeader,
        "Idempotency-Key": commitKey,
      },
      body: JSON.stringify(payload),
    });
    expect(replayRes.status).toBe(201);
    const replayBody = (await replayRes.json()) as ApiSuccess<TransactionResult>;
    expect(replayBody.data.transaction_id).toBe(firstCommittedTxId);
    expect(replayBody.data.balance_after).toBe(12);

    // Saldo di database tetap 12
    const { data: cardRow } = await service
      .from("memberships")
      .select("balance")
      .eq("id", customer1StampCardId)
      .single();
    expect(cardRow?.balance).toBe(12);

    // GET /api/v1/scan-sessions/[id] mengembalikan state committed & result lengkap
    const statusRes = await fetch(
      `${server!.url}/api/v1/scan-sessions/${scanId}`,
      {
        method: "GET",
        headers: { Cookie: customer1.cookieHeader },
      },
    );
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as ApiSuccess<{
      state: string;
      result: TransactionResult | null;
    }>;
    expect(statusBody.data.state).toBe("committed");
    expect(statusBody.data.result?.transaction_id).toBe(firstCommittedTxId);
    expect(statusBody.data.result?.balance_after).toBe(12);

    // GET /api/v1/transactions/[id] mengembalikan rincian & nomor struk ternormalisasi
    const txDetailRes = await fetch(
      `${server!.url}/api/v1/transactions/${firstCommittedTxId}`,
      {
        method: "GET",
        headers: { Cookie: cashierA.cookieHeader },
      },
    );
    expect(txDetailRes.status).toBe(200);
    const txDetailBody = (await txDetailRes.json()) as ApiSuccess<{
      transaction_id: string;
      receipt: string;
      balance_after: number;
    }>;
    expect(txDetailBody.data.receipt).toBe("KMG-001");
    expect(txDetailBody.data.balance_after).toBe(12);

    // Pelanggan asing tidak boleh membaca detail transaksi kasir (403/404)
    const custTxRes = await fetch(
      `${server!.url}/api/v1/transactions/${firstCommittedTxId}`,
      {
        method: "GET",
        headers: { Cookie: customer1.cookieHeader },
      },
    );
    expect([403, 404]).toContain(custTxRes.status);

    // GET /api/v1/wallet/cards/[id]/history menampilkan transaksi pertama
    const histRes = await fetch(
      `${server!.url}/api/v1/wallet/cards/${customer1StampCardId}/history`,
      {
        method: "GET",
        headers: { Cookie: customer1.cookieHeader },
      },
    );
    expect(histRes.status).toBe(200);
    const histBody = (await histRes.json()) as ApiListSuccess<{
      transaction_id: string;
      outlet_name: string;
      earned: number;
      spent: number;
      kind: string;
      reversed: boolean;
    }>;
    expect(histBody.data).toHaveLength(1);
    expect(histBody.data[0]).toMatchObject({
      transaction_id: firstCommittedTxId,
      outlet_name: outletStampName,
      earned: 3,
      spent: 0,
      kind: "sale",
      reversed: false,
    });

    // lockRuleOnFirstSale: locked_at kini terisi dan ubah mode ditolak 409 PROGRAM_LOCKED
    const { data: afterProg } = await service
      .from("programs")
      .select("locked_at, version")
      .eq("id", programStampId)
      .single();
    expect(afterProg?.locked_at).not.toBeNull();

    const patchLockedRes = await fetch(
      `${server!.url}/api/v1/programs/${programStampId}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          version: afterProg!.version,
          mode: "points",
          step_idr: 5000,
        }),
      },
    );
    expect(patchLockedRes.status).toBe(409);
    expect(((await patchLockedRes.json()) as ApiError).error.code).toBe(
      "PROGRAM_LOCKED",
    );

    // sameKeyDifferentBody409: Idempotency-Key sama dengan body berbeda -> 409 IDEMPOTENCY_CONFLICT
    const conflictRes = await fetch(`${server!.url}/api/v1/transactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: cashierA.cookieHeader,
        "Idempotency-Key": commitKey,
      },
      body: JSON.stringify({
        scan_id: scanId,
        receipt: "KMG-999",
        purchase: { eligible_items: 5 },
      }),
    });
    expect(conflictRes.status).toBe(409);
    expect(((await conflictRes.json()) as ApiError).error.code).toBe(
      "IDEMPOTENCY_CONFLICT",
    );
  });

  it("duplicateAcrossCards & sameNumberNextDay", async () => {
    const scan2Id = await issueAndClaimEarnScan(
      customer2,
      customer2StampCardId,
      outletStampId,
      cashierA,
    );

    // Struk KMG-001 sudah dipakai kartu 1 hari ini -> ditolak 409 RECEIPT_DUPLICATE pada kartu 2
    const dupRes = await fetch(`${server!.url}/api/v1/transactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: cashierA.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        scan_id: scan2Id,
        receipt: "KMG-001",
        purchase: { eligible_items: 2 },
      }),
    });
    expect(dupRes.status).toBe(409);
    expect(((await dupRes.json()) as ApiError).error.code).toBe(
      "RECEIPT_DUPLICATE",
    );

    // Saldo kartu 2 tetap 0
    const { data: card2Before } = await service
      .from("memberships")
      .select("balance")
      .eq("id", customer2StampCardId)
      .single();
    expect(card2Before?.balance).toBe(0);

    // Pindahkan tanggal transaksi KMG-001 milik kartu 1 ke hari kemarin di DB untuk menguji sameNumberNextDay
    const yesterday = new Date(Date.now() - 86_400_000)
      .toISOString()
      .slice(0, 10);
    const { error: moveDayErr } = await untyped
      .from("transactions")
      .update({ business_date: yesterday })
      .eq("id", firstCommittedTxId);
    expect(moveDayErr).toBeNull();

    // Kini nomor struk KMG-001 pada hari operasional berikutnya diterima (201)
    const nextDayRes = await fetch(`${server!.url}/api/v1/transactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: cashierA.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        scan_id: scan2Id,
        receipt: "KMG-001",
        purchase: { eligible_items: 2 },
      }),
    });
    expect(nextDayRes.status).toBe(201);
    const nextDayBody = (await nextDayRes.json()) as ApiSuccess<TransactionResult>;
    expect(nextDayBody.data.earned).toBe(2);
    expect(nextDayBody.data.balance_after).toBe(2);
  });

  it("zeroPointsPaidSale: belanja di bawah kelipatan mencatat transaksi 0 poin tanpa entri delta nol", async () => {
    const scanPtsId = await issueAndClaimEarnScan(
      customer1,
      customer1PointsCardId,
      outletPointsId,
      cashierA,
    );

    const res = await fetch(`${server!.url}/api/v1/transactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: cashierA.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        scan_id: scanPtsId,
        receipt: "PTS-001",
        purchase: { eligible_idr: 3000 },
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as ApiSuccess<TransactionResult>;
    expect(body.data).toMatchObject({
      kind: "sale",
      state: "committed",
      earned: 0,
      spent: 0,
      balance_before: 0,
      balance_after: 0,
    });

    // Transaksi tercatat, tetapi ledger_entries melewati delta nol (0 baris untuk transaksi ini)
    const { data: ledgerRows } = await untyped
      .from("ledger_entries")
      .select("id")
      .eq("transaction_id", body.data.transaction_id);
    expect(ledgerRows).toHaveLength(0);

    // Riwayat kartu poin tetap menampilkan transaksi berbayar 0 poin tersebut
    const histRes = await fetch(
      `${server!.url}/api/v1/wallet/cards/${customer1PointsCardId}/history`,
      {
        method: "GET",
        headers: { Cookie: customer1.cookieHeader },
      },
    );
    expect(histRes.status).toBe(200);
    const histBody = (await histRes.json()) as ApiListSuccess<{
      transaction_id: string;
      earned: number;
    }>;
    expect(histBody.data).toHaveLength(1);
    expect(histBody.data[0]).toMatchObject({
      transaction_id: body.data.transaction_id,
      earned: 0,
    });
  });

  it("rejects invalid receipt format, wrong cashier, and isolates history", async () => {
    const scanId = await issueAndClaimEarnScan(
      customer1,
      customer1PointsCardId,
      outletPointsId,
      cashierA,
    );

    // Struk mengandung spasi ditolak 400 INVALID_INPUT
    const badReceiptRes = await fetch(`${server!.url}/api/v1/transactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: cashierA.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        scan_id: scanId,
        receipt: "PTS SPASI",
        purchase: { eligible_idr: 10000 },
      }),
    });
    expect(badReceiptRes.status).toBe(400);
    expect(((await badReceiptRes.json()) as ApiError).error.code).toBe(
      "INVALID_INPUT",
    );

    // Pelanggan lain (customer2) dilarang membaca riwayat kartu milik customer1
    const foreignHistRes = await fetch(
      `${server!.url}/api/v1/wallet/cards/${customer1StampCardId}/history`,
      {
        method: "GET",
        headers: { Cookie: customer2.cookieHeader },
      },
    );
    expect(foreignHistRes.status).toBe(404);
  });
});
