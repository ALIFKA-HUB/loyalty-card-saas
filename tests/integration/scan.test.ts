import crypto from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/supabase/database.types";
import {
  createGuestCookieSession,
  createVerifiedOtpCookieSession,
  loadTestEnv,
  type TestCookieSession,
  type VerifiedOtpCookieSession,
} from "../fixtures/identities";
import { startTestServer, type TestServer } from "../fixtures/server";

const TEST_PORT = 3105;
const TEST_ORIGIN = `http://127.0.0.1:${TEST_PORT}`;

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

interface IssuedScanData {
  id: string;
  qr_payload: string | null;
  backup_code: string | null;
  expires_at: string;
  purpose: "earn" | "redeem";
  cost: number | null;
}

interface ClaimedScanData {
  id: string;
  purpose: "earn" | "redeem";
  mode: "stamp_item" | "stamp_receipt" | "points";
  step_idr: number | null;
  reward: {
    id: string;
    name: string;
    kind: string;
    cost: number;
    discount_idr: number | null;
  } | null;
  balance: number;
  claim_until: string;
}

interface ScanStatusData {
  id: string;
  state: "open" | "claimed" | "committed" | "cancelled" | "expired";
  expires_at: string;
  claim_until?: string | null;
  result?: unknown;
  qr_payload?: unknown;
  backup_code?: unknown;
  token_hash?: unknown;
  code_hash?: unknown;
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
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY wajib tersedia.",
    );
  }
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function sha256ByteaHex(value: string): string {
  const digest = crypto.createHash("sha256").update(value, "utf8").digest("hex");
  return `\\x${digest}`;
}

function hmacScanTokenByteaHex(rawToken: string): string {
  const secret = process.env.SCAN_HMAC_SECRET;
  if (!secret) {
    throw new Error("SCAN_HMAC_SECRET wajib tersedia untuk tes scan.");
  }
  const digest = crypto
    .createHmac("sha256", secret)
    .update("scan-token-v1:", "utf8")
    .update(rawToken, "utf8")
    .digest("hex");
  return `\\x${digest}`;
}

function hmacScanCodeByteaHex(merchantId: string, normalizedCode: string): string {
  const secret = process.env.SCAN_HMAC_SECRET;
  if (!secret) {
    throw new Error("SCAN_HMAC_SECRET wajib tersedia untuk tes scan.");
  }
  const digest = crypto
    .createHmac("sha256", secret)
    .update(`scan-code-v1:${merchantId.toLowerCase()}:${normalizedCode}`, "utf8")
    .digest("hex");
  return `\\x${digest}`;
}

function extractProofCookiePair(res: Response): string {
  const setCookies =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : [res.headers.get("set-cookie") ?? ""];

  for (const raw of setCookies) {
    const firstPart = raw.split(";")[0]?.trim() ?? "";
    if (firstPart.startsWith("lc_merge_proof=")) {
      return firstPart;
    }
  }
  throw new Error("Header Set-Cookie lc_merge_proof tidak ditemukan pada respons.");
}

async function runSynchronizedPair<T>(
  first: () => Promise<T>,
  second: () => Promise<T>,
): Promise<[T, T]> {
  let readyCount = 0;
  let releaseGate!: () => void;
  const startGate = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });

  const runWithGate = async (task: () => Promise<T>): Promise<T> => {
    readyCount += 1;
    if (readyCount === 2) {
      releaseGate();
    }
    await startGate;
    return task();
  };

  return Promise.all([runWithGate(first), runWithGate(second)]);
}

describe("T5.1 one-time QR scan sessions, concurrent claim race, TTL expiry, and rate limits", () => {
  let server: TestServer | undefined;
  let service: SupabaseClient<Database>;
  let untyped: ReturnType<typeof createUntypedServiceClient>;

  const runId = crypto.randomUUID().slice(0, 8);
  const createdMerchantIds: string[] = [];
  const createdOutletIds: string[] = [];
  const createdProgramIds: string[] = [];
  const createdMembershipIds: string[] = [];
  const trackedSessions: TestCookieSession[] = [];
  const trackedUserIds = new Set<string>();

  let merchantAId = "";
  let merchantASlug = "";
  let kemangOutletId = "";
  let cipeteOutletId = "";
  let isolatedOutletId = "";
  let outletRateLimit20Id = "";
  let rewardAId = "";

  let merchantBId = "";
  let merchantBSlug = "";
  let mentengOutletId = "";

  let ownerA!: VerifiedOtpCookieSession;
  let cashierKemang!: VerifiedOtpCookieSession;
  let cashierCipete!: VerifiedOtpCookieSession;
  let cashierB!: VerifiedOtpCookieSession;
  let cashierRateLimit!: VerifiedOtpCookieSession;
  let cashierRevoke!: VerifiedOtpCookieSession;

  beforeAll(async () => {
    loadTestEnv();
    service = createTypedServiceClient();
    untyped = createUntypedServiceClient();
    server = await startTestServer(TEST_PORT);

    // Merchant A: Kopi Sela (stamp_item) dengan Kemang, Cipete, dan outlet terisolasi untuk rate limit
    const { data: merchantA, error: mAErr } = await service
      .from("merchants")
      .insert({
        name: `Kopi Sela Scan ${runId}`,
        slug: `kopi-scan-${runId}`,
        state: "active",
      })
      .select("id, slug")
      .single();
    if (mAErr || !merchantA) {
      throw new Error(`Gagal membuat merchant A: ${mAErr?.message}`);
    }
    merchantAId = merchantA.id;
    merchantASlug = merchantA.slug;
    createdMerchantIds.push(merchantAId);

    const { data: outletsA, error: oAErr } = await service
      .from("outlets")
      .insert([
        {
          merchant_id: merchantAId,
          name: "Kemang",
          timezone: "Asia/Jakarta",
          state: "active",
        },
        {
          merchant_id: merchantAId,
          name: "Cipete",
          timezone: "Asia/Jakarta",
          state: "active",
        },
        {
          merchant_id: merchantAId,
          name: "Senopati Isolasi",
          timezone: "Asia/Jakarta",
          state: "active",
        },
        {
          merchant_id: merchantAId,
          name: "Blok M Isolasi",
          timezone: "Asia/Jakarta",
          state: "active",
        },
      ])
      .select("id, name");
    if (oAErr || !outletsA || outletsA.length !== 4) {
      throw new Error(`Gagal membuat outlet merchant A: ${oAErr?.message}`);
    }
    for (const o of outletsA) {
      createdOutletIds.push(o.id);
      if (o.name === "Kemang") kemangOutletId = o.id;
      if (o.name === "Cipete") cipeteOutletId = o.id;
      if (o.name === "Senopati Isolasi") isolatedOutletId = o.id;
      if (o.name === "Blok M Isolasi") outletRateLimit20Id = o.id;
    }

    const { data: progA, error: pAErr } = await service
      .from("programs")
      .insert({
        merchant_id: merchantAId,
        mode: "stamp_item",
        step_idr: null,
        terms: "1 stamp per minuman berbayar.",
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
    if (pAErr || !progA) {
      throw new Error(`Gagal membuat program A: ${pAErr?.message}`);
    }
    createdProgramIds.push(progA.id);

    const { data: rewA, error: rAErr } = await service
      .from("rewards")
      .insert({
        program_id: progA.id,
        name: "Es Kopi Susu",
        kind: "product",
        cost: 10,
        discount_idr: null,
        active: true,
      })
      .select("id")
      .single();
    if (rAErr || !rewA) {
      throw new Error(`Gagal membuat hadiah A: ${rAErr?.message}`);
    }
    rewardAId = rewA.id;

    // Merchant B: Teh Rona (stamp_receipt) dengan outlet Menteng
    const { data: merchantB, error: mBErr } = await service
      .from("merchants")
      .insert({
        name: `Teh Rona Scan ${runId}`,
        slug: `teh-scan-${runId}`,
        state: "active",
      })
      .select("id, slug")
      .single();
    if (mBErr || !merchantB) {
      throw new Error(`Gagal membuat merchant B: ${mBErr?.message}`);
    }
    merchantBId = merchantB.id;
    merchantBSlug = merchantB.slug;
    createdMerchantIds.push(merchantBId);

    const { data: outletB, error: oBErr } = await service
      .from("outlets")
      .insert({
        merchant_id: merchantBId,
        name: "Menteng",
        timezone: "Asia/Jakarta",
        state: "active",
      })
      .select("id")
      .single();
    if (oBErr || !outletB) {
      throw new Error(`Gagal membuat outlet B: ${oBErr?.message}`);
    }
    mentengOutletId = outletB.id;
    createdOutletIds.push(mentengOutletId);

    const { data: progB, error: pBErr } = await service
      .from("programs")
      .insert({
        merchant_id: merchantBId,
        mode: "stamp_receipt",
        step_idr: null,
        terms: "1 stamp per struk.",
        brand: {
          logo_path: null,
          card_color: "#1B3B2B",
          foil: "fine_lines",
          stamp_icon: "star",
        },
        published_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (pBErr || !progB) {
      throw new Error(`Gagal membuat program B: ${pBErr?.message}`);
    }
    createdProgramIds.push(progB.id);

    const { error: rBErr } = await service.from("rewards").insert({
      program_id: progB.id,
      name: "Teh Melati",
      kind: "product",
      cost: 5,
      discount_idr: null,
      active: true,
    });
    if (rBErr) {
      throw new Error(`Gagal membuat hadiah B: ${rBErr.message}`);
    }

    // Buat sesi staf terverifikasi untuk semua skenario
    ownerA = await createVerifiedOtpCookieSession(`t51-owner-a-${runId}`);
    cashierKemang = await createVerifiedOtpCookieSession(`t51-kemang-${runId}`);
    cashierCipete = await createVerifiedOtpCookieSession(`t51-cipete-${runId}`);
    cashierB = await createVerifiedOtpCookieSession(`t51-cashier-b-${runId}`);
    cashierRateLimit = await createVerifiedOtpCookieSession(`t51-rl-${runId}`);
    cashierRevoke = await createVerifiedOtpCookieSession(`t51-revoke-${runId}`);

    for (const s of [
      ownerA,
      cashierKemang,
      cashierCipete,
      cashierB,
      cashierRateLimit,
      cashierRevoke,
    ]) {
      trackedSessions.push(s);
      trackedUserIds.add(s.userId);
    }

    const { error: staffErr } = await service.from("staff").insert([
      {
        user_id: ownerA.userId,
        merchant_id: merchantAId,
        outlet_id: null,
        role: "owner",
        active: true,
      },
      {
        user_id: cashierKemang.userId,
        merchant_id: merchantAId,
        outlet_id: kemangOutletId,
        role: "cashier",
        active: true,
      },
      {
        user_id: cashierCipete.userId,
        merchant_id: merchantAId,
        outlet_id: cipeteOutletId,
        role: "cashier",
        active: true,
      },
      {
        user_id: cashierRateLimit.userId,
        merchant_id: merchantAId,
        outlet_id: isolatedOutletId,
        role: "cashier",
        active: true,
      },
      {
        user_id: cashierRevoke.userId,
        merchant_id: merchantAId,
        outlet_id: kemangOutletId,
        role: "cashier",
        active: true,
      },
      {
        user_id: cashierB.userId,
        merchant_id: merchantBId,
        outlet_id: mentengOutletId,
        role: "cashier",
        active: true,
      },
    ]);
    if (staffErr) {
      throw new Error(`Gagal menyiapkan staf uji: ${staffErr.message}`);
    }
  }, 90_000);

  afterAll(async () => {
    if (server) {
      await server.stop();
    }

    const userIds = Array.from(trackedUserIds);

    // 1. Hapus scan_sessions sebelum memberships agar tidak terhalang FK
    try {
      if (createdMerchantIds.length > 0) {
        await untyped
          .from("scan_sessions")
          .delete()
          .in("merchant_id", createdMerchantIds);
      }
    } catch {
      // Tabel mungkin belum ada pada tahap merah.
    }

    // 2. Hapus rate_buckets milik kartu, kasir, dan outlet uji
    try {
      const scopeHashes = [
        ...createdMembershipIds.map((id) => sha256ByteaHex(`card:${id}`)),
        ...userIds.map((id) => sha256ByteaHex(`cashier:${id}`)),
        ...createdOutletIds.map((id) => sha256ByteaHex(`outlet:${id}`)),
      ];
      if (scopeHashes.length > 0) {
        await untyped
          .from("rate_buckets")
          .delete()
          .in("scope_hash", scopeHashes);
      }
    } catch {
      // Tabel mungkin belum ada pada tahap merah.
    }

    // 3. Hapus merge_intents, ledger_entries, memberships, wallets, audit_events, idempotency_keys
    try {
      if (userIds.length > 0) {
        const { data: walletRows } = await service
          .from("wallets")
          .select("id")
          .in("user_id", userIds);
        const walletIds = (walletRows ?? []).map((w) => w.id);

        if (walletIds.length > 0) {
          const { data: intents } = await untyped
            .from("merge_intents")
            .select("id")
            .or(
              `guest_wallet_id.in.(${walletIds.join(",")}),target_wallet_id.in.(${walletIds.join(",")})`,
            );
          const intentIds = (intents ?? []).map((i: { id: string }) => i.id);

          if (intentIds.length > 0) {
            await untyped
              .from("ledger_entries")
              .delete()
              .in("merge_id", intentIds);
            await untyped
              .from("merge_intents")
              .delete()
              .in("id", intentIds);
          }

          await service
            .from("memberships")
            .delete()
            .in("wallet_id", walletIds);
        }

        await service
          .from("audit_events")
          .delete()
          .in("actor_id", userIds);
        await service
          .from("idempotency_keys")
          .delete()
          .in("actor_id", userIds);
        await service.from("wallets").delete().in("user_id", userIds);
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
        await service
          .from("staff")
          .delete()
          .in("merchant_id", createdMerchantIds);
      }

      if (createdProgramIds.length > 0) {
        await service
          .from("rewards")
          .delete()
          .in("program_id", createdProgramIds);
        await service.from("programs").delete().in("id", createdProgramIds);
      }

      if (createdMerchantIds.length > 0) {
        await service
          .from("outlets")
          .delete()
          .in("merchant_id", createdMerchantIds);
        await service.from("merchants").delete().in("id", createdMerchantIds);
      }
    } catch {
      // Cleanup best-effort agar tidak menutupi kegagalan tes.
    }

    for (const session of trackedSessions) {
      await session.cleanup();
    }
    for (const userId of userIds) {
      try {
        await service.auth.admin.deleteUser(userId);
      } catch {
        // Mungkin sudah dihapus via session.cleanup().
      }
    }
  }, 60_000);

  async function joinCard(
    session: TestCookieSession,
    slug: string,
    initialBalance = 0,
  ): Promise<string> {
    if (!server) throw new Error("Server uji belum siap");
    const res = await fetch(`${server.url}/api/v1/wallet/cards`, {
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
    const cardId = body.data.id;
    createdMembershipIds.push(cardId);

    if (initialBalance > 0) {
      const { error } = await service
        .from("memberships")
        .update({ balance: initialBalance })
        .eq("id", cardId);
      expect(error).toBeNull();
    }
    return cardId;
  }

  async function issueEarnScan(
    session: TestCookieSession,
    membershipId: string,
    idempotencyKey = crypto.randomUUID(),
  ): Promise<Response> {
    if (!server) throw new Error("Server uji belum siap");
    return fetch(`${server.url}/api/v1/scan-sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: session.cookieHeader,
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        membership_id: membershipId,
        purpose: "earn",
      }),
    });
  }

  async function claimWithBody(
    cashier: TestCookieSession,
    body: Record<string, unknown>,
  ): Promise<Response> {
    if (!server) throw new Error("Server uji belum siap");
    return fetch(`${server.url}/api/v1/scan-sessions/claim`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: cashier.cookieHeader,
      },
      body: JSON.stringify(body),
    });
  }

  it("twoCashiersOneWinner: concurrent claims with barrier allow exactly one winner (200) and one 409 SCAN_USED without changing balance", async () => {
    if (!server) throw new Error("Server uji belum siap");

    const customer = await createVerifiedOtpCookieSession(`t51-race1-${runId}`);
    trackedSessions.push(customer);
    trackedUserIds.add(customer.userId);

    const cardId = await joinCard(customer, merchantASlug, 4);
    const issueRes = await issueEarnScan(customer, cardId);
    expect(issueRes.status).toBe(201);
    const issued = (await issueRes.json()) as ApiSuccess<IssuedScanData>;

    expect(issued.data.qr_payload).toBeTruthy();
    expect(issued.data.qr_payload?.startsWith("lc1.")).toBe(true);
    expect(issued.data.backup_code).toMatch(/^\d{4} \d{4}$/);

    // Dua koneksi fetch independen + barrier serentak
    const [resA, resB] = await runSynchronizedPair(
      () =>
        claimWithBody(cashierKemang, {
          outlet_id: kemangOutletId,
          qr_payload: issued.data.qr_payload,
        }),
      () =>
        claimWithBody(cashierCipete, {
          outlet_id: cipeteOutletId,
          qr_payload: issued.data.qr_payload,
        }),
    );

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const winnerRes = resA.status === 200 ? resA : resB;
    const loserRes = resA.status === 409 ? resA : resB;

    const winnerBody = (await winnerRes.json()) as ApiSuccess<ClaimedScanData>;
    expect(winnerBody.data).toMatchObject({
      id: issued.data.id,
      purpose: "earn",
      mode: "stamp_item",
      balance: 4,
    });
    expect(typeof winnerBody.data.claim_until).toBe("string");
    expect(Date.parse(winnerBody.data.claim_until)).toBeGreaterThan(Date.now());

    const loserBody = (await loserRes.json()) as ApiError;
    expect(loserBody.error.code).toBe("SCAN_USED");

    // Saldo kartu tidak berubah setelah klaim
    const { data: membershipRow } = await service
      .from("memberships")
      .select("balance")
      .eq("id", cardId)
      .single();
    expect(membershipRow?.balance).toBe(4);

    // GET status oleh pelanggan menampilkan claimed tanpa rahasia QR/kode
    const statusRes = await fetch(
      `${server.url}/api/v1/scan-sessions/${issued.data.id}`,
      {
        method: "GET",
        headers: { Cookie: customer.cookieHeader },
      },
    );
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as ApiSuccess<ScanStatusData>;
    expect(statusBody.data.state).toBe("claimed");
    expect(statusBody.data.qr_payload).toBeUndefined();
    expect(statusBody.data.backup_code).toBeUndefined();
    expect(statusBody.data.token_hash).toBeUndefined();
    expect(statusBody.data.code_hash).toBeUndefined();
  });

  it("raceQrAgainstCode: issuing a new QR cancels previous open QR, and simultaneous QR vs backup_code claim yields one winner", async () => {
    const customer = await createVerifiedOtpCookieSession(`t51-race2-${runId}`);
    trackedSessions.push(customer);
    trackedUserIds.add(customer.userId);

    const cardId = await joinCard(customer, merchantASlug, 0);

    // Terbitkan QR pertama lalu terbitkan QR kedua -> QR pertama dibatalkan
    const firstRes = await issueEarnScan(customer, cardId);
    expect(firstRes.status).toBe(201);
    const firstScan = (await firstRes.json()) as ApiSuccess<IssuedScanData>;

    const secondRes = await issueEarnScan(customer, cardId);
    expect(secondRes.status).toBe(201);
    const secondScan = (await secondRes.json()) as ApiSuccess<IssuedScanData>;
    expect(secondScan.data.id).not.toBe(firstScan.data.id);

    const staleClaimRes = await claimWithBody(cashierKemang, {
      outlet_id: kemangOutletId,
      qr_payload: firstScan.data.qr_payload,
    });
    expect(staleClaimRes.status).toBe(409);
    const staleClaimBody = (await staleClaimRes.json()) as ApiError;
    expect(staleClaimBody.error.code).toBe("SCAN_USED");

    // Balapan serentak: satu kasir pakai qr_payload, satu kasir pakai backup_code
    const [qrRes, codeRes] = await runSynchronizedPair(
      () =>
        claimWithBody(cashierKemang, {
          outlet_id: kemangOutletId,
          qr_payload: secondScan.data.qr_payload,
        }),
      () =>
        claimWithBody(cashierCipete, {
          outlet_id: cipeteOutletId,
          backup_code: secondScan.data.backup_code,
        }),
    );

    const raceStatuses = [qrRes.status, codeRes.status].sort((a, b) => a - b);
    expect(raceStatuses).toEqual([200, 409]);

    const loser = qrRes.status === 409 ? qrRes : codeRes;
    expect(((await loser.json()) as ApiError).error.code).toBe("SCAN_USED");

    const { data: membershipRow } = await service
      .from("memberships")
      .select("balance")
      .eq("id", cardId)
      .single();
    expect(membershipRow?.balance).toBe(0);
  });

  it("codeLeadingZero: backup_code preserves leading zeros across spacing/hyphen normalization and rejects numeric coercion", async () => {
    if (!server) throw new Error("Server uji belum siap");

    const customer = await createVerifiedOtpCookieSession(`t51-zero-${runId}`);
    trackedSessions.push(customer);
    trackedUserIds.add(customer.userId);

    const cardId = await joinCard(customer, merchantASlug, 0);

    // 1. Verifikasi format terbit dari API selalu 4+4 digit string
    const issueRes = await issueEarnScan(customer, cardId);
    expect(issueRes.status).toBe(201);
    const issued = (await issueRes.json()) as ApiSuccess<IssuedScanData>;
    expect(issued.data.backup_code).toMatch(/^\d{4} \d{4}$/);

    // Batalkan agar bisa menyisipkan sesi deterministik berawalan nol
    const cancelRes = await fetch(
      `${server.url}/api/v1/scan-sessions/${issued.data.id}/cancel`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: customer.cookieHeader,
        },
        body: JSON.stringify({}),
      },
    );
    expect(cancelRes.status).toBe(200);

    // 2. Uji deterministik kode berawalan nol: "00123456", "03825160", "00001234"
    const deterministicCases: ReadonlyArray<{
      normalized: string;
      submitted: string;
    }> = [
      { normalized: "00123456", submitted: "0012-3456" },
      { normalized: "03825160", submitted: "0382 5160" },
      { normalized: "00001234", submitted: "00001234" },
    ];

    for (const [idx, testCase] of deterministicCases.entries()) {
      const rawToken = `lc1.${crypto.randomBytes(32).toString("base64url")}`;
      const scanId = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + 90_000).toISOString();

      const { error: insertErr } = await untyped.from("scan_sessions").insert({
        id: scanId,
        merchant_id: merchantAId,
        membership_id: cardId,
        purpose: "earn",
        token_hash: hmacScanTokenByteaHex(rawToken),
        code_hash: hmacScanCodeByteaHex(merchantAId, testCase.normalized),
        state: "open",
        expires_at: expiresAt,
      });
      expect(insertErr).toBeNull();

      // Pada kasus pertama, pastikan angka yang kehilangan nol awal ("123456") ditolak 400 INVALID_INPUT
      if (idx === 0) {
        const coercedRes = await claimWithBody(cashierCipete, {
          outlet_id: cipeteOutletId,
          backup_code: "123456",
        });
        expect(coercedRes.status).toBe(400);
        expect(((await coercedRes.json()) as ApiError).error.code).toBe(
          "INVALID_INPUT",
        );
      }

      // Klaim dengan format berawalan nol (spasi, tanda hubung, atau 8 digit rapat) berhasil 200
      const claimRes = await claimWithBody(cashierKemang, {
        outlet_id: kemangOutletId,
        backup_code: testCase.submitted,
      });
      expect(claimRes.status).toBe(200);
      const claimBody = (await claimRes.json()) as ApiSuccess<ClaimedScanData>;
      expect(claimBody.data.id).toBe(scanId);

      // Batalkan sesi agar iterasi berikutnya bisa menyisipkan sesi terbuka baru pada kartu yang sama
      const cleanupCancel = await fetch(
        `${server.url}/api/v1/scan-sessions/${scanId}/cancel`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: TEST_ORIGIN,
            Cookie: customer.cookieHeader,
          },
          body: JSON.stringify({}),
        },
      );
      expect(cleanupCancel.status).toBe(200);
    }
  });

  it("expiredAt90: open scan past expires_at returns 410 SCAN_EXPIRED on claim and state expired on GET", async () => {
    if (!server) throw new Error("Server uji belum siap");

    const customer = await createVerifiedOtpCookieSession(`t51-exp90-${runId}`);
    trackedSessions.push(customer);
    trackedUserIds.add(customer.userId);

    const cardId = await joinCard(customer, merchantASlug, 0);
    const issueRes = await issueEarnScan(customer, cardId);
    expect(issueRes.status).toBe(201);
    const issued = (await issueRes.json()) as ApiSuccess<IssuedScanData>;

    const { error: backdateErr } = await untyped
      .from("scan_sessions")
      .update({ expires_at: new Date(Date.now() - 1_000).toISOString() })
      .eq("id", issued.data.id);
    expect(backdateErr).toBeNull();

    const claimRes = await claimWithBody(cashierKemang, {
      outlet_id: kemangOutletId,
      qr_payload: issued.data.qr_payload,
    });
    expect(claimRes.status).toBe(410);
    expect(((await claimRes.json()) as ApiError).error.code).toBe(
      "SCAN_EXPIRED",
    );

    const statusRes = await fetch(
      `${server.url}/api/v1/scan-sessions/${issued.data.id}`,
      {
        method: "GET",
        headers: { Cookie: customer.cookieHeader },
      },
    );
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as ApiSuccess<ScanStatusData>;
    expect(statusBody.data.state).toBe("expired");
    expect(statusBody.data.qr_payload).toBeUndefined();
    expect(statusBody.data.backup_code).toBeUndefined();
  });

  it("claimExpiredAt120: claimed scan past claim_until reports expired and no longer blocks new QR issuance", async () => {
    if (!server) throw new Error("Server uji belum siap");

    const customer = await createVerifiedOtpCookieSession(`t51-exp120-${runId}`);
    trackedSessions.push(customer);
    trackedUserIds.add(customer.userId);

    const cardId = await joinCard(customer, merchantASlug, 0);
    const issueRes = await issueEarnScan(customer, cardId);
    expect(issueRes.status).toBe(201);
    const issued = (await issueRes.json()) as ApiSuccess<IssuedScanData>;

    const claimRes = await claimWithBody(cashierKemang, {
      outlet_id: kemangOutletId,
      qr_payload: issued.data.qr_payload,
    });
    expect(claimRes.status).toBe(200);

    // Mundurkan claim_until ke masa lalu (melewati 120 detik)
    const { error: backdateErr } = await untyped
      .from("scan_sessions")
      .update({ claim_until: new Date(Date.now() - 1_000).toISOString() })
      .eq("id", issued.data.id);
    expect(backdateErr).toBeNull();

    const statusRes = await fetch(
      `${server.url}/api/v1/scan-sessions/${issued.data.id}`,
      {
        method: "GET",
        headers: { Cookie: customer.cookieHeader },
      },
    );
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as ApiSuccess<ScanStatusData>;
    expect(statusBody.data.state).toBe("expired");

    // Pelanggan kini dapat menerbitkan QR baru tanpa terblokir klaim kedaluwarsa
    const reissueRes = await issueEarnScan(customer, cardId);
    expect(reissueRes.status).toBe(201);
  });

  it("revokedAccess and tenant/role boundaries: revoked staff, cross-merchant/outlet, stranger, and guest redeem are denied", async () => {
    if (!server) throw new Error("Server uji belum siap");

    const guest = await createGuestCookieSession();
    const stranger = await createVerifiedOtpCookieSession(`t51-stranger-${runId}`);
    trackedSessions.push(guest, stranger);
    trackedUserIds.add(guest.userId);
    trackedUserIds.add(stranger.userId);

    const guestCardId = await joinCard(guest, merchantASlug, 12);

    // Tamu dilarang menerbitkan scan redeem -> 403 VERIFICATION_REQUIRED
    const guestRedeemRes = await fetch(`${server.url}/api/v1/scan-sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: guest.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        membership_id: guestCardId,
        purpose: "redeem",
        reward_id: rewardAId,
        reward_version: 1,
      }),
    });
    expect(guestRedeemRes.status).toBe(403);
    expect(((await guestRedeemRes.json()) as ApiError).error.code).toBe(
      "VERIFICATION_REQUIRED",
    );

    // Terbitkan scan earn sah untuk diuji akses lintas merek/outlet dan pencabutan staf
    const issueRes = await issueEarnScan(guest, guestCardId);
    expect(issueRes.status).toBe(201);
    const issued = (await issueRes.json()) as ApiSuccess<IssuedScanData>;

    // Kasir cabang saudara (Cipete) tidak boleh mengklaim di Kemang -> 403 FORBIDDEN
    const siblingRes = await claimWithBody(cashierCipete, {
      outlet_id: kemangOutletId,
      qr_payload: issued.data.qr_payload,
    });
    expect(siblingRes.status).toBe(403);
    expect(((await siblingRes.json()) as ApiError).error.code).toBe("FORBIDDEN");

    // Kasir Merchant B tidak boleh mengklaim di outlet Merchant A -> 403 FORBIDDEN
    const crossOutletRes = await claimWithBody(cashierB, {
      outlet_id: kemangOutletId,
      qr_payload: issued.data.qr_payload,
    });
    expect(crossOutletRes.status).toBe(403);
    expect(((await crossOutletRes.json()) as ApiError).error.code).toBe(
      "FORBIDDEN",
    );

    // Orang asing membaca status scan -> 404 NOT_FOUND
    const strangerGetRes = await fetch(
      `${server.url}/api/v1/scan-sessions/${issued.data.id}`,
      {
        method: "GET",
        headers: { Cookie: stranger.cookieHeader },
      },
    );
    expect(strangerGetRes.status).toBe(404);
    expect(((await strangerGetRes.json()) as ApiError).error.code).toBe(
      "NOT_FOUND",
    );

    // cashierRevoke mengklaim scan terlebih dahulu, lalu akses staf dicabut
    const initialClaim = await claimWithBody(cashierRevoke, {
      outlet_id: kemangOutletId,
      qr_payload: issued.data.qr_payload,
    });
    expect(initialClaim.status).toBe(200);

    const { error: revokeErr } = await service
      .from("staff")
      .update({ active: false })
      .eq("user_id", cashierRevoke.userId)
      .eq("merchant_id", merchantAId);
    expect(revokeErr).toBeNull();

    // Setelah dicabut: GET, cancel, dan claim baru oleh cashierRevoke wajib 403 FORBIDDEN
    const revokedGetRes = await fetch(
      `${server.url}/api/v1/scan-sessions/${issued.data.id}`,
      {
        method: "GET",
        headers: { Cookie: cashierRevoke.cookieHeader },
      },
    );
    expect(revokedGetRes.status).toBe(403);
    expect(((await revokedGetRes.json()) as ApiError).error.code).toBe(
      "FORBIDDEN",
    );

    const revokedCancelRes = await fetch(
      `${server.url}/api/v1/scan-sessions/${issued.data.id}/cancel`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: cashierRevoke.cookieHeader,
        },
        body: JSON.stringify({}),
      },
    );
    expect(revokedCancelRes.status).toBe(403);
    expect(((await revokedCancelRes.json()) as ApiError).error.code).toBe(
      "FORBIDDEN",
    );

    const revokedClaimRes = await claimWithBody(cashierRevoke, {
      outlet_id: kemangOutletId,
      qr_payload: issued.data.qr_payload,
    });
    expect(revokedClaimRes.status).toBe(403);
    expect(((await revokedClaimRes.json()) as ApiError).error.code).toBe(
      "FORBIDDEN",
    );
  });

  it("rate limits, idempotency replay/conflict, and wallet merge SCAN_BUSY/open-cancel guards", async () => {
    if (!server) throw new Error("Server uji belum siap");

    // 1. Idempotency replay & conflict pada POST /api/v1/scan-sessions
    const guestA = await createGuestCookieSession();
    const guestB = await createGuestCookieSession();
    const verifiedTarget = await createVerifiedOtpCookieSession(
      `t51-merge-target-${runId}`,
    );
    trackedSessions.push(guestA, guestB, verifiedTarget);
    trackedUserIds.add(guestA.userId);
    trackedUserIds.add(guestB.userId);
    trackedUserIds.add(verifiedTarget.userId);

    const guestACard = await joinCard(guestA, merchantASlug, 5);
    const guestBCard = await joinCard(guestB, merchantBSlug, 2);

    const idemKey = crypto.randomUUID();
    const firstIssue = await issueEarnScan(guestA, guestACard, idemKey);
    expect(firstIssue.status).toBe(201);
    const firstData = ((await firstIssue.json()) as ApiSuccess<IssuedScanData>)
      .data;
    expect(firstData.qr_payload).toBeTruthy();
    expect(firstData.backup_code).toBeTruthy();

    // Replay identik mengembalikan ID sama tanpa rahasia sekali tampil (null)
    const replayIssue = await issueEarnScan(guestA, guestACard, idemKey);
    expect(replayIssue.status).toBe(201);
    const replayData = ((await replayIssue.json()) as ApiSuccess<IssuedScanData>)
      .data;
    expect(replayData.id).toBe(firstData.id);
    expect(replayData.qr_payload).toBeNull();
    expect(replayData.backup_code).toBeNull();

    // Kunci idempotensi sama dengan payload berbeda -> 409 IDEMPOTENCY_CONFLICT
    const conflictIssue = await fetch(`${server.url}/api/v1/scan-sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: guestA.cookieHeader,
        "Idempotency-Key": idemKey,
      },
      body: JSON.stringify({
        membership_id: guestACard,
        purpose: "redeem",
        reward_id: rewardAId,
        reward_version: 1,
      }),
    });
    expect(conflictIssue.status).toBe(409);
    expect(((await conflictIssue.json()) as ApiError).error.code).toBe(
      "IDEMPOTENCY_CONFLICT",
    );

    // 2. Merge blocked (409 SCAN_BUSY) saat kartu tamu berstatus claimed; open scan dibatalkan saat confirmMerge
    const mergeIntentRes = await fetch(
      `${server.url}/api/v1/wallet/merge-intents`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: guestA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({}),
      },
    );
    expect(mergeIntentRes.status).toBe(201);
    const proofCookie = extractProofCookiePair(mergeIntentRes);
    const intentId = (
      (await mergeIntentRes.json()) as ApiSuccess<{ id: string }>
    ).data.id;

    const previewRes = await fetch(
      `${server.url}/api/v1/wallet/merge-intents/${intentId}`,
      {
        method: "GET",
        headers: { Cookie: `${verifiedTarget.cookieHeader}; ${proofCookie}` },
      },
    );
    expect(previewRes.status).toBe(200);
    const previewVersion = (
      (await previewRes.json()) as ApiSuccess<{ version: number }>
    ).data.version;

    // Klaim QR tamu oleh kasir sehingga state = claimed
    const claimForMergeBlock = await claimWithBody(cashierKemang, {
      outlet_id: kemangOutletId,
      qr_payload: firstData.qr_payload,
    });
    expect(claimForMergeBlock.status).toBe(200);

    const blockedMergeRes = await fetch(
      `${server.url}/api/v1/wallet/merge-intents/${intentId}/confirm`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: `${verifiedTarget.cookieHeader}; ${proofCookie}`,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ version: previewVersion }),
      },
    );
    expect(blockedMergeRes.status).toBe(409);
    expect(((await blockedMergeRes.json()) as ApiError).error.code).toBe(
      "SCAN_BUSY",
    );

    // Batalkan sesi claimed lalu terbitkan sesi open baru, lalu confirmMerge harus berhasil dan membatalkan open scan
    const cancelClaimedRes = await fetch(
      `${server.url}/api/v1/scan-sessions/${firstData.id}/cancel`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: guestA.cookieHeader,
        },
        body: JSON.stringify({}),
      },
    );
    expect(cancelClaimedRes.status).toBe(200);

    const openScanRes = await issueEarnScan(guestA, guestACard);
    expect(openScanRes.status).toBe(201);
    const openScanId = (
      (await openScanRes.json()) as ApiSuccess<IssuedScanData>
    ).data.id;

    const confirmMergeRes = await fetch(
      `${server.url}/api/v1/wallet/merge-intents/${intentId}/confirm`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: `${verifiedTarget.cookieHeader}; ${proofCookie}`,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ version: previewVersion }),
      },
    );
    expect(confirmMergeRes.status).toBe(200);

    const { data: openScanAfterMerge } = await untyped
      .from("scan_sessions")
      .select("state")
      .eq("id", openScanId)
      .single();
    expect(openScanAfterMerge?.state).toBe("cancelled");

    // 3. Batas laju 12/card/min pada POST /api/v1/scan-sessions (termasuk gagal pasca-bucket seperti 403 VERIFICATION_REQUIRED)
    for (let i = 0; i < 11; i += 1) {
      const okRes = await issueEarnScan(guestB, guestBCard);
      expect(okRes.status).toBe(201);
    }
    // Permintaan ke-12 gagal validasi pasca-bucket (tamu mencoba redeem) -> tetap menghabiskan slot ke-12
    const twelfthFailRes = await fetch(`${server.url}/api/v1/scan-sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: guestB.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        membership_id: guestBCard,
        purpose: "redeem",
        reward_id: rewardAId,
        reward_version: 1,
      }),
    });
    expect(twelfthFailRes.status).toBe(403);

    const thirteenthRes = await issueEarnScan(guestB, guestBCard);
    expect(thirteenthRes.status).toBe(429);
    expect(((await thirteenthRes.json()) as ApiError).error.code).toBe(
      "RATE_LIMITED",
    );
    const cardRetryAfter = Number(thirteenthRes.headers.get("retry-after"));
    expect(Number.isFinite(cardRetryAfter) && cardRetryAfter >= 1).toBe(true);

    // 4. Batas laju 5/cashier dalam 5 menit untuk input kode/QR salah (kasir & outlet terisolasi)
    for (let i = 0; i < 5; i += 1) {
      const wrongRes = await claimWithBody(cashierRateLimit, {
        outlet_id: isolatedOutletId,
        backup_code: i % 2 === 0 ? "9999 9999" : "abc",
      });
      expect([400, 404]).toContain(wrongRes.status);
    }

    const sixthClaimRes = await claimWithBody(cashierRateLimit, {
      outlet_id: isolatedOutletId,
      backup_code: "0000 0000",
    });
    expect(sixthClaimRes.status).toBe(429);
    expect(((await sixthClaimRes.json()) as ApiError).error.code).toBe(
      "RATE_LIMITED",
    );
    const cashierRetryAfter = Number(sixthClaimRes.headers.get("retry-after"));
    expect(Number.isFinite(cashierRetryAfter) && cashierRetryAfter >= 1).toBe(
      true,
    );

    // 5. Batas laju 20/outlet dalam 5 menit: 4 kasir × 5 gagal = 20 gagal pada outletRateLimit20Id, lalu kasir ke-5 (0 gagal pribadi) tetap kena 429
    const outletCashiers = await Promise.all(
      [1, 2, 3, 4, 5].map((idx) =>
        createVerifiedOtpCookieSession(`t51-outlet-rl-${idx}-${runId}`),
      ),
    );
    for (const c of outletCashiers) {
      trackedSessions.push(c);
      trackedUserIds.add(c.userId);
    }

    const { error: outletStaffErr } = await service.from("staff").insert(
      outletCashiers.map((c) => ({
        user_id: c.userId,
        merchant_id: merchantAId,
        outlet_id: outletRateLimit20Id,
        role: "cashier" as const,
        active: true,
      })),
    );
    expect(outletStaffErr).toBeNull();

    for (const cashier of outletCashiers.slice(0, 4)) {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const failRes = await claimWithBody(cashier, {
          outlet_id: outletRateLimit20Id,
          backup_code: "9999 9999",
        });
        expect(failRes.status).toBe(404);
      }
    }

    const freshFifthCashier = outletCashiers[4];
    expect(freshFifthCashier).toBeDefined();
    if (!freshFifthCashier) {
      throw new Error("Kasir ke-5 untuk uji batas laju outlet tidak tersedia.");
    }
    const outlet21stRes = await claimWithBody(freshFifthCashier, {
      outlet_id: outletRateLimit20Id,
      backup_code: "0000 0000",
    });
    expect(outlet21stRes.status).toBe(429);
    expect(((await outlet21stRes.json()) as ApiError).error.code).toBe(
      "RATE_LIMITED",
    );
    const outletRetryAfter = Number(outlet21stRes.headers.get("retry-after"));
    expect(Number.isFinite(outletRetryAfter) && outletRetryAfter >= 1).toBe(
      true,
    );
  });

  it("T6.1 redeem consent: guest denied 403, REWARD_CHANGED & INSUFFICIENT_BALANCE 409, snapshotted cost, switching purpose cancels old QR, and earn cannot debit", async () => {
    if (!server) throw new Error("Server uji belum siap");

    const targetProgramId = createdProgramIds[0];
    if (!targetProgramId) throw new Error("Program A belum tersedia.");

    // Buat hadiah khusus uji T6.1 agar perubahan versi tidak mengganggu skenario T5.1 di atas
    const { data: redeemReward, error: rrErr } = await service
      .from("rewards")
      .insert({
        program_id: targetProgramId,
        name: `Hadiah Uji T61 ${runId}`,
        kind: "product",
        cost: 10,
        discount_idr: null,
        active: true,
      })
      .select("id, cost, version")
      .single();
    expect(rrErr).toBeNull();
    expect(redeemReward).toBeTruthy();
    if (!redeemReward) throw new Error("Gagal membuat hadiah T6.1.");

    const guest = await createGuestCookieSession();
    trackedSessions.push(guest);
    trackedUserIds.add(guest.userId);
    const guestCard = await joinCard(guest, merchantASlug, 12);

    // 1. Tamu ditolak membuat QR penukaran dengan 403 VERIFICATION_REQUIRED
    const guestRedeemRes = await fetch(`${server.url}/api/v1/scan-sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: guest.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        membership_id: guestCard,
        purpose: "redeem",
        reward_id: redeemReward.id,
        reward_version: redeemReward.version,
      }),
    });
    expect(guestRedeemRes.status).toBe(403);
    expect(((await guestRedeemRes.json()) as ApiError).error.code).toBe(
      "VERIFICATION_REQUIRED",
    );

    const member = await createVerifiedOtpCookieSession(`t61-member-${runId}`);
    trackedSessions.push(member);
    trackedUserIds.add(member.userId);
    const memberCard = await joinCard(member, merchantASlug, 12);

    // 2. QR earn menolak reward_id / tidak bisa membawa perintah debit hadiah
    const earnWithRewardRes = await fetch(`${server.url}/api/v1/scan-sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: member.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        membership_id: memberCard,
        purpose: "earn",
        reward_id: redeemReward.id,
        reward_version: redeemReward.version,
      }),
    });
    expect(earnWithRewardRes.status).toBe(400);

    // 3. Terbitkan QR earn terbuka, lalu beralih ke redeem harus membatalkan QR earn lama & menyimpan snapshot biaya
    const openEarnRes = await issueEarnScan(member, memberCard);
    expect(openEarnRes.status).toBe(201);
    const openEarnId = (
      (await openEarnRes.json()) as ApiSuccess<IssuedScanData>
    ).data.id;

    // Versi hadiah usang ditolak 409 REWARD_CHANGED
    const staleVersionRes = await fetch(`${server.url}/api/v1/scan-sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: member.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        membership_id: memberCard,
        purpose: "redeem",
        reward_id: redeemReward.id,
        reward_version: redeemReward.version + 99,
      }),
    });
    expect(staleVersionRes.status).toBe(409);
    expect(((await staleVersionRes.json()) as ApiError).error.code).toBe(
      "REWARD_CHANGED",
    );

    // Penerbitan redeem valid (saldo 12 >= biaya 10)
    const redeemIssueRes = await fetch(`${server.url}/api/v1/scan-sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: member.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        membership_id: memberCard,
        purpose: "redeem",
        reward_id: redeemReward.id,
        reward_version: redeemReward.version,
      }),
    });
    expect(redeemIssueRes.status).toBe(201);
    const redeemIssued = (
      (await redeemIssueRes.json()) as ApiSuccess<IssuedScanData>
    ).data;
    expect(redeemIssued.purpose).toBe("redeem");
    expect(redeemIssued.cost).toBe(10);

    // QR earn sebelumnya otomatis dibatalkan saat beralih jenis
    const { data: oldEarnRow } = await untyped
      .from("scan_sessions")
      .select("state")
      .eq("id", openEarnId)
      .single();
    expect(oldEarnRow?.state).toBe("cancelled");

    // Biaya snapshotted tersimpan di scan_sessions
    const { data: redeemRow } = await untyped
      .from("scan_sessions")
      .select("purpose, cost, reward_id, reward_version")
      .eq("id", redeemIssued.id)
      .single();
    expect(redeemRow).toMatchObject({
      purpose: "redeem",
      cost: 10,
      reward_id: redeemReward.id,
      reward_version: redeemReward.version,
    });

    // Beralih kembali ke earn membatalkan QR redeem terbuka tanpa mengubah saldo 12
    const switchBackEarnRes = await issueEarnScan(member, memberCard);
    expect(switchBackEarnRes.status).toBe(201);

    const { data: oldRedeemRow } = await untyped
      .from("scan_sessions")
      .select("state")
      .eq("id", redeemIssued.id)
      .single();
    expect(oldRedeemRow?.state).toBe("cancelled");

    const { data: balRow } = await service
      .from("memberships")
      .select("balance")
      .eq("id", memberCard)
      .single();
    expect(balRow?.balance).toBe(12);

    // Hadiah lebih mahal dari saldo -> 409 INSUFFICIENT_BALANCE
    const { data: costlyReward } = await service
      .from("rewards")
      .insert({
        program_id: targetProgramId,
        name: `Hadiah Mahal ${runId}`,
        kind: "product",
        cost: 25,
        discount_idr: null,
        active: true,
      })
      .select("id, version")
      .single();
    expect(costlyReward).toBeTruthy();

    const insuffRes = await fetch(`${server.url}/api/v1/scan-sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: member.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        membership_id: memberCard,
        purpose: "redeem",
        reward_id: costlyReward!.id,
        reward_version: costlyReward!.version,
      }),
    });
    expect(insuffRes.status).toBe(409);
    expect(((await insuffRes.json()) as ApiError).error.code).toBe(
      "INSUFFICIENT_BALANCE",
    );
  });
});
