import crypto from "node:crypto";
import { createServerClient, serialize, type CookieOptions } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/supabase/database.types";
import { loadTestEnv } from "../fixtures/identities";
import { startTestServer, type TestServer } from "../fixtures/server";

const TEST_PORT = 3113;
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

interface StopOutletResult {
  outlet_state: "stopped" | "redemption_only";
  merchant_state: "active" | "closing";
  redeem_until: string | null;
  closing_outlet_id: string | null;
}

interface ScanIssueResult {
  id: string;
  qr_payload: string | null;
  backup_code: string | null;
  expires_at: string;
  purpose: "earn" | "redeem";
  cost: number | null;
}

interface ScanClaimResult {
  id: string;
  purpose: "earn" | "redeem";
  claim_until: string;
  balance: number;
}

interface TransactionResult {
  transaction_id: string;
  kind: "sale" | "claim" | "reversal";
  state: "committed";
  earned: number;
  spent: number;
  balance_before: number;
  balance_after: number;
}

interface WalletResponse {
  is_guest: boolean;
  cards: Array<{
    id: string;
    merchant_id: string;
    balance: number;
    state: "active" | "closing" | "archived";
    redeem_until: string | null;
  }>;
  archived: Array<{
    id: string;
    merchant_id: string;
    balance: number;
    state: "active" | "closing" | "archived";
    redeem_until: string | null;
  }>;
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

async function createVerifiedPasswordSession(
  service: SupabaseClient<Database>,
  email: string,
): Promise<SessionPayload> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  const password = `Pass!${crypto.randomUUID()}Aa1`;

  const created = await service.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (created.error || !created.data.user) {
    throw new Error(
      `Gagal membuat user uji ${email}: ${created.error?.message ?? "unknown"}`,
    );
  }

  const jar = new Map<string, string>();
  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return Array.from(jar.entries()).map(([name, value]) => ({
          name,
          value,
        }));
      },
      setAll(
        cookiesToSet: Array<{
          name: string;
          value: string;
          options: CookieOptions;
        }>,
      ) {
        for (const c of cookiesToSet) {
          if (!c.value) jar.delete(c.name);
          else jar.set(c.name, c.value);
        }
      },
    },
  });

  const signedIn = await supabase.auth.signInWithPassword({ email, password });
  if (signedIn.error || !signedIn.data.user) {
    throw new Error(
      `Gagal signIn user uji ${email}: ${signedIn.error?.message ?? "unknown"}`,
    );
  }

  const cookieHeader = Array.from(jar.entries())
    .map(([name, value]) => serialize(name, value))
    .join("; ");

  return {
    userId: created.data.user.id,
    email,
    cookieHeader,
  };
}

async function parseJsonOrThrow<T>(res: Response, path: string): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(
      `Non-JSON response on ${path} (${res.status}): ${text.slice(0, 200)}`,
    );
  }
}

async function postJson<T>(
  path: string,
  cookieHeader: string,
  body: unknown,
  idempotencyKey = crypto.randomUUID(),
): Promise<{ status: number; json: T }> {
  const res = await fetch(`${TEST_ORIGIN}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: TEST_ORIGIN,
      Cookie: cookieHeader,
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(body),
  });
  const json = await parseJsonOrThrow<T>(res, path);
  return { status: res.status, json };
}

async function patchJson<T>(
  path: string,
  cookieHeader: string,
  body: unknown,
  idempotencyKey = crypto.randomUUID(),
): Promise<{ status: number; json: T }> {
  const res = await fetch(`${TEST_ORIGIN}${path}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Origin: TEST_ORIGIN,
      Cookie: cookieHeader,
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(body),
  });
  const json = await parseJsonOrThrow<T>(res, path);
  return { status: res.status, json };
}

async function getJson<T>(
  path: string,
  cookieHeader: string,
): Promise<{ status: number; json: T }> {
  const res = await fetch(`${TEST_ORIGIN}${path}`, {
    method: "GET",
    headers: { Cookie: cookieHeader },
  });
  const json = await parseJsonOrThrow<T>(res, path);
  return { status: res.status, json };
}

describe("Integrasi penutupan program 720 jam & rekonsiliasi saldo (T8.3)", () => {
  const service = createTypedServiceClient();
  let server: TestServer;

  let adminSession: SessionPayload;
  let ownerSession: SessionPayload;
  let cashierASession: SessionPayload;
  let cashierBSession: SessionPayload;
  let customerSession: SessionPayload;
  let secondCustomerSession: SessionPayload;

  let merchantId: string;
  let merchantSlug: string;
  let outletAId: string;
  let outletBId: string;
  let foreignOutletId: string;
  let programId: string;
  let rewardId: string;
  let rewardVersion: number;
  let cardId: string;
  let preStopScanToken: string;

  beforeAll(async () => {
    server = await startTestServer(TEST_PORT);
    const suffix = crypto.randomUUID().slice(0, 8);
    merchantSlug = `tutup-${suffix}`;

    [
      adminSession,
      ownerSession,
      cashierASession,
      cashierBSession,
      customerSession,
      secondCustomerSession,
    ] = await Promise.all([
      createVerifiedPasswordSession(service, `admin-t83-${suffix}@example.test`),
      createVerifiedPasswordSession(service, `owner-t83-${suffix}@example.test`),
      createVerifiedPasswordSession(service, `cashier-a-t83-${suffix}@example.test`),
      createVerifiedPasswordSession(service, `cashier-b-t83-${suffix}@example.test`),
      createVerifiedPasswordSession(service, `cust1-t83-${suffix}@example.test`),
      createVerifiedPasswordSession(service, `cust2-t83-${suffix}@example.test`),
    ]);

    const { error: admErr } = await service
      .from("platform_admins")
      .insert({ user_id: adminSession.userId, active: true });
    if (admErr) throw new Error(`Gagal buat admin: ${admErr.message}`);

    const { data: merchantRow, error: merchantErr } = await service
      .from("merchants")
      .insert({
        name: `Kopi Tutup ${suffix}`,
        slug: merchantSlug,
        state: "active",
      })
      .select("id")
      .single();
    if (merchantErr || !merchantRow) {
      throw new Error(`Gagal buat merchant: ${merchantErr?.message}`);
    }
    merchantId = merchantRow.id;

    const { data: outlets, error: outletErr } = await service
      .from("outlets")
      .insert([
        {
          merchant_id: merchantId,
          name: "Cabang Utama",
          timezone: "Asia/Jakarta",
          state: "active",
        },
        {
          merchant_id: merchantId,
          name: "Cabang Penutupan",
          timezone: "Asia/Jakarta",
          state: "active",
        },
      ])
      .select("id, name");
    if (outletErr || !outlets || outlets.length < 2) {
      throw new Error(`Gagal buat outlets: ${outletErr?.message}`);
    }
    const foundA = outlets.find((o) => o.name === "Cabang Utama")?.id ?? outlets[0]?.id;
    const foundB = outlets.find((o) => o.name === "Cabang Penutupan")?.id ?? outlets[1]?.id;
    if (!foundA || !foundB) {
      throw new Error("ID outlet uji tidak ditemukan setelah insert.");
    }
    outletAId = foundA;
    outletBId = foundB;
    foreignOutletId = "30000000-0000-4000-8000-000000000003";

    const { error: staffErr } = await service.from("staff").insert([
      {
        user_id: ownerSession.userId,
        merchant_id: merchantId,
        outlet_id: null,
        role: "owner",
        active: true,
      },
      {
        user_id: cashierASession.userId,
        merchant_id: merchantId,
        outlet_id: outletAId,
        role: "cashier",
        active: true,
      },
      {
        user_id: cashierBSession.userId,
        merchant_id: merchantId,
        outlet_id: outletBId,
        role: "cashier",
        active: true,
      },
    ]);
    if (staffErr) throw new Error(`Gagal buat staff: ${staffErr.message}`);

    const { data: programRow, error: progErr } = await service
      .from("programs")
      .insert({
        merchant_id: merchantId,
        mode: "stamp_item",
        step_idr: null,
        terms: "1 stempel per minuman.",
        published_at: new Date(Date.now() - 86_400_000).toISOString(),
      })
      .select("id")
      .single();
    if (progErr || !programRow) {
      throw new Error(`Gagal buat program: ${progErr?.message}`);
    }
    programId = programRow.id;

    const { data: rewardRow, error: rewardErr } = await service
      .from("rewards")
      .insert({
        program_id: programId,
        name: "Es Kopi Gratis",
        kind: "product",
        cost: 2,
        discount_idr: null,
        active: true,
      })
      .select("id, version")
      .single();
    if (rewardErr || !rewardRow) {
      throw new Error(`Gagal buat reward: ${rewardErr?.message}`);
    }
    rewardId = rewardRow.id;
    rewardVersion = rewardRow.version;

    // Pelanggan bergabung dan memperoleh 6 stempel di Cabang Utama sebelum penutupan
    const joined = await postJson<ApiSuccess<{ id: string }>>(
      "/api/v1/wallet/cards",
      customerSession.cookieHeader,
      { slug: merchantSlug },
    );
    expect(joined.status).toBe(201);
    cardId = joined.json.data.id;

    const earnIssue = await postJson<ApiSuccess<ScanIssueResult>>(
      "/api/v1/scan-sessions",
      customerSession.cookieHeader,
      { membership_id: cardId, purpose: "earn" },
    );
    expect(earnIssue.status).toBe(201);
    expect(earnIssue.json.data.qr_payload).toBeTruthy();

    const earnClaim = await postJson<ApiSuccess<ScanClaimResult>>(
      "/api/v1/scan-sessions/claim",
      cashierASession.cookieHeader,
      {
        outlet_id: outletAId,
        qr_payload: earnIssue.json.data.qr_payload!,
      },
    );
    expect(earnClaim.status).toBe(200);

    const earnSale = await postJson<ApiSuccess<TransactionResult>>(
      "/api/v1/transactions",
      cashierASession.cookieHeader,
      {
        scan_id: earnIssue.json.data.id,
        receipt: `INIT-${suffix.toUpperCase()}`,
        purchase: { eligible_items: 6 },
      },
    );
    expect(earnSale.status).toBe(201);
    expect(earnSale.json.data.balance_after).toBe(6);

    // Pelanggan juga membuat QR earn sebelum cabang dihentikan (untuk uji staleScanRejected)
    const staleIssue = await postJson<ApiSuccess<ScanIssueResult>>(
      "/api/v1/scan-sessions",
      customerSession.cookieHeader,
      { membership_id: cardId, purpose: "earn" },
    );
    expect(staleIssue.status).toBe(201);
    preStopScanToken = staleIssue.json.data.qr_payload!;
  }, 60_000);

  afterAll(async () => {
    await server?.stop();
  });

  it("non-admin tidak boleh menghentikan outlet (403)", async () => {
    const res = await postJson<ApiError>(
      `/api/v1/admin/outlets/${outletAId}/stop`,
      ownerSession.cookieHeader,
      { reason: "Owner mencoba menghentikan cabang" },
    );
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe("FORBIDDEN");
  });

  it("oneBranchStops: menghentikan satu cabang menjaga merek dan cabang lain tetap aktif, dan menolak scan lama di cabang terhenti", async () => {
    const stopOne = await postJson<ApiSuccess<StopOutletResult>>(
      `/api/v1/admin/outlets/${outletAId}/stop`,
      adminSession.cookieHeader,
      { reason: "Cabang Utama tutup permanen" },
    );
    expect(stopOne.status).toBe(200);
    expect(stopOne.json.data.outlet_state).toBe("stopped");
    expect(stopOne.json.data.merchant_state).toBe("active");
    expect(stopOne.json.data.redeem_until).toBeNull();
    expect(stopOne.json.data.closing_outlet_id).toBeNull();

    // Cabang Utama tidak lagi dapat mengklaim transaksi
    const claimAtStopped = await postJson<ApiError>(
      "/api/v1/scan-sessions/claim",
      cashierASession.cookieHeader,
      { outlet_id: outletAId, qr_payload: preStopScanToken },
    );
    expect(claimAtStopped.status).toBe(409);
    expect(claimAtStopped.json.error.code).toBe("OUTLET_INACTIVE");

    // Pelanggan masih dapat memperoleh stempel di Cabang Penutupan yang masih aktif
    const secondEarn = await postJson<ApiSuccess<ScanIssueResult>>(
      "/api/v1/scan-sessions",
      customerSession.cookieHeader,
      { membership_id: cardId, purpose: "earn" },
    );
    expect(secondEarn.status).toBe(201);

    const claimAtB = await postJson<ApiSuccess<ScanClaimResult>>(
      "/api/v1/scan-sessions/claim",
      cashierBSession.cookieHeader,
      { outlet_id: outletBId, qr_payload: secondEarn.json.data.qr_payload! },
    );
    expect(claimAtB.status).toBe(200);

    const saleAtB = await postJson<ApiSuccess<TransactionResult>>(
      "/api/v1/transactions",
      cashierBSession.cookieHeader,
      {
        scan_id: secondEarn.json.data.id,
        receipt: `STILL-ACTIVE-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
        purchase: { eligible_items: 1 },
      },
    );
    expect(saleAtB.status).toBe(201);
    expect(saleAtB.json.data.balance_after).toBe(7);
  });

  it("finalStopRequiresOutlet: menghentikan outlet aktif terakhir mewajibkan closing_outlet_id milik merek yang sama", async () => {
    const missingOutlet = await postJson<ApiError>(
      `/api/v1/admin/outlets/${outletBId}/stop`,
      adminSession.cookieHeader,
      { reason: "Penutupan program seluruh merek" },
    );
    expect(missingOutlet.status).toBe(400);
    expect(missingOutlet.json.error.code).toBe("INVALID_INPUT");

    const foreignOutlet = await postJson<ApiError>(
      `/api/v1/admin/outlets/${outletBId}/stop`,
      adminSession.cookieHeader,
      {
        reason: "Penutupan program dengan outlet merek lain",
        closing_outlet_id: foreignOutletId,
      },
    );
    expect(foreignOutlet.status).toBe(400);
    expect(foreignOutlet.json.error.code).toBe("INVALID_INPUT");
  });

  it("closingBlocksEarn & staleScanRejected: penutupan akhir membatalkan scan terbuka, mengunci katalog hadiah, dan menolak perolehan/pendaftaran baru", async () => {
    // Buat QR earn terbuka tepat sebelum penutupan final
    const openEarnBeforeStop = await postJson<ApiSuccess<ScanIssueResult>>(
      "/api/v1/scan-sessions",
      customerSession.cookieHeader,
      { membership_id: cardId, purpose: "earn" },
    );
    expect(openEarnBeforeStop.status).toBe(201);

    // Buat QR redeem dan klaim di kasir B tepat sebelum penutupan final agar diuji pembatalannya
    const staleRedeemIssue = await postJson<ApiSuccess<ScanIssueResult>>(
      "/api/v1/scan-sessions",
      customerSession.cookieHeader,
      {
        membership_id: cardId,
        purpose: "redeem",
        reward_id: rewardId,
        reward_version: rewardVersion,
      },
    );
    expect(staleRedeemIssue.status).toBe(201);

    const staleRedeemClaim = await postJson<ApiSuccess<ScanClaimResult>>(
      "/api/v1/scan-sessions/claim",
      cashierBSession.cookieHeader,
      {
        outlet_id: outletBId,
        qr_payload: staleRedeemIssue.json.data.qr_payload!,
      },
    );
    expect(staleRedeemClaim.status).toBe(200);

    // Hentikan outlet aktif terakhir dengan menunjuk outlet B sebagai outlet penutupan
    const finalStopKey = crypto.randomUUID();
    const finalStop = await postJson<ApiSuccess<StopOutletResult>>(
      `/api/v1/admin/outlets/${outletBId}/stop`,
      adminSession.cookieHeader,
      {
        reason: "Penutupan program 720 jam",
        closing_outlet_id: outletBId,
      },
      finalStopKey,
    );
    expect(finalStop.status).toBe(200);
    expect(finalStop.json.data.outlet_state).toBe("redemption_only");
    expect(finalStop.json.data.merchant_state).toBe("closing");
    expect(finalStop.json.data.closing_outlet_id).toBe(outletBId);
    expect(finalStop.json.data.redeem_until).toBeTruthy();

    const redeemUntilMs = new Date(finalStop.json.data.redeem_until!).getTime();
    const hoursDiff = (redeemUntilMs - Date.now()) / 3_600_000;
    expect(hoursDiff).toBeGreaterThan(719);
    expect(hoursDiff).toBeLessThanOrEqual(720.1);

    // Idempotent retry mengembalikan hasil yang sama
    const replayStop = await postJson<ApiSuccess<StopOutletResult>>(
      `/api/v1/admin/outlets/${outletBId}/stop`,
      adminSession.cookieHeader,
      {
        reason: "Penutupan program 720 jam",
        closing_outlet_id: outletBId,
      },
      finalStopKey,
    );
    expect(replayStop.status).toBe(200);
    expect(replayStop.json.data.redeem_until).toBe(finalStop.json.data.redeem_until);

    // staleScanRejected: scan yang dibuat sebelum stop langsung dibatalkan
    const claimStaleEarn = await postJson<ApiError>(
      "/api/v1/scan-sessions/claim",
      cashierBSession.cookieHeader,
      {
        outlet_id: outletBId,
        qr_payload: openEarnBeforeStop.json.data.qr_payload!,
      },
    );
    expect(claimStaleEarn.status).toBe(409);

    const commitStaleRedeem = await postJson<ApiError>(
      "/api/v1/transactions",
      cashierBSession.cookieHeader,
      {
        scan_id: staleRedeemIssue.json.data.id,
        receipt: `STALE-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
        purchase: null,
      },
    );
    expect(commitStaleRedeem.status).toBe(409);

    // closingBlocksEarn: QR earn baru ditolak
    const issueEarnClosing = await postJson<ApiError>(
      "/api/v1/scan-sessions",
      customerSession.cookieHeader,
      { membership_id: cardId, purpose: "earn" },
    );
    expect(issueEarnClosing.status).toBe(409);
    expect(issueEarnClosing.json.error.code).toBe("REDEMPTION_ONLY");

    // Pendaftaran anggota baru ditolak
    const joinClosing = await postJson<ApiError>(
      "/api/v1/wallet/cards",
      secondCustomerSession.cookieHeader,
      { slug: merchantSlug },
    );
    expect(joinClosing.status).toBe(409);
    expect(joinClosing.json.error.code).toBe("REDEMPTION_ONLY");

    // Katalog hadiah dibekukan saat closing
    const editRewardClosing = await patchJson<ApiError>(
      `/api/v1/programs/${programId}/rewards/${rewardId}`,
      ownerSession.cookieHeader,
      { version: rewardVersion, cost: 1 },
    );
    expect(editRewardClosing.status).toBe(409);
    expect(editRewardClosing.json.error.code).toBe("PROGRAM_ARCHIVED");
  });

  it("redeemAt719Hours: penukaran tanpa pembelian masih berhasil pada jam ke-719", async () => {
    const oneHourLater = new Date(Date.now() + 3_600_000).toISOString();
    const closingAt719 = new Date(Date.now() - 719 * 3_600_000).toISOString();
    const { error: updateErr } = await service
      .from("merchants")
      .update({
        closing_at: closingAt719,
        redeem_until: oneHourLater,
      })
      .eq("id", merchantId);
    expect(updateErr).toBeNull();

    // Dompet menampilkan kartu dalam cards dengan status closing
    const walletAt719 = await getJson<ApiSuccess<WalletResponse>>(
      "/api/v1/wallet",
      customerSession.cookieHeader,
    );
    expect(walletAt719.status).toBe(200);
    const activeCard = walletAt719.json.data.cards.find((c) => c.id === cardId);
    expect(activeCard).toBeDefined();
    expect(activeCard?.state).toBe("closing");

    // Penukaran hadiah tanpa pembelian di outlet penutupan berhasil
    const redeemIssue = await postJson<ApiSuccess<ScanIssueResult>>(
      "/api/v1/scan-sessions",
      customerSession.cookieHeader,
      {
        membership_id: cardId,
        purpose: "redeem",
        reward_id: rewardId,
        reward_version: rewardVersion,
      },
    );
    expect(redeemIssue.status).toBe(201);

    const redeemClaim = await postJson<ApiSuccess<ScanClaimResult>>(
      "/api/v1/scan-sessions/claim",
      cashierBSession.cookieHeader,
      {
        outlet_id: outletBId,
        qr_payload: redeemIssue.json.data.qr_payload!,
      },
    );
    expect(redeemClaim.status).toBe(200);

    // Pembelian gabungan saat masa penutupan ditolak
    const comboBlocked = await postJson<ApiError>(
      "/api/v1/transactions",
      cashierBSession.cookieHeader,
      {
        scan_id: redeemIssue.json.data.id,
        receipt: `COMBO-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
        purchase: { eligible_items: 1 },
      },
    );
    expect(comboBlocked.status).toBe(409);
    expect(comboBlocked.json.error.code).toBe("REDEMPTION_ONLY");

    const pureRedeem = await postJson<ApiSuccess<TransactionResult>>(
      "/api/v1/transactions",
      cashierBSession.cookieHeader,
      {
        scan_id: redeemIssue.json.data.id,
        receipt: `REDEEM-719-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
        purchase: null,
      },
    );
    expect(pureRedeem.status).toBe(201);
    expect(pureRedeem.json.data.spent).toBe(2);
    expect(pureRedeem.json.data.balance_after).toBe(5);
  });

  it("archiveAt720Hours: begitu redeem_until terlewati (>= 720 jam), penukaran ditolak 410 PROGRAM_ARCHIVED dan kartu berpindah ke arsip", async () => {
    const expiredAt = new Date(Date.now() - 60_000).toISOString();
    const closingAt720 = new Date(Date.now() - 720 * 3_600_000 - 60_000).toISOString();
    const { error: updateErr } = await service
      .from("merchants")
      .update({
        closing_at: closingAt720,
        redeem_until: expiredAt,
      })
      .eq("id", merchantId);
    expect(updateErr).toBeNull();

    const redeemExpired = await postJson<ApiError>(
      "/api/v1/scan-sessions",
      customerSession.cookieHeader,
      {
        membership_id: cardId,
        purpose: "redeem",
        reward_id: rewardId,
        reward_version: rewardVersion,
      },
    );
    expect(redeemExpired.status).toBe(410);
    expect(redeemExpired.json.error.code).toBe("PROGRAM_ARCHIVED");

    const joinExpired = await postJson<ApiError>(
      "/api/v1/wallet/cards",
      secondCustomerSession.cookieHeader,
      { slug: merchantSlug },
    );
    expect(joinExpired.status).toBe(410);
    expect(joinExpired.json.error.code).toBe("PROGRAM_ARCHIVED");

    const walletArchived = await getJson<ApiSuccess<WalletResponse>>(
      "/api/v1/wallet",
      customerSession.cookieHeader,
    );
    expect(walletArchived.status).toBe(200);
    expect(
      walletArchived.json.data.cards.find((c) => c.id === cardId),
    ).toBeUndefined();
    const archivedCard = walletArchived.json.data.archived.find(
      (c) => c.id === cardId,
    );
    expect(archivedCard).toBeDefined();
    expect(archivedCard?.state).toBe("archived");
  });
});
