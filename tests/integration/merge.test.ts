import { createServerClient, serialize, type CookieOptions } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/supabase/database.types";
import { loadTestEnv } from "../fixtures/identities";
import { startTestServer, type TestServer } from "../fixtures/server";

const TEST_PORT = 3104;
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

interface SessionPayload {
  cookieHeader: string;
  userId: string;
  email: string | null;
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
          if (value === "" || options.maxAge === 0) {
            jar.delete(name);
          } else {
            jar.set(name, value);
          }
        }
      },
    },
  });

  const { data, error } = await client.auth.signInAnonymously();
  if (error || !data.user) {
    throw new Error(`Gagal membuat sesi tamu: ${error?.message ?? "user kosong"}`);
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
    await service.auth.admin.generateLink({
      type: "magiclink",
      email,
    });
  const emailOtp = linkData.properties?.email_otp;
  const generatedUserId = linkData.user?.id;
  if (linkError || !emailOtp || !generatedUserId) {
    throw new Error(
      `Gagal menghasilkan OTP untuk ${email}: ${linkError?.message ?? "otp kosong"}`,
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
          if (value === "" || options.maxAge === 0) {
            jar.delete(name);
          } else {
            jar.set(name, value);
          }
        }
      },
    },
  });

  const { data: verifyData, error: verifyError } =
    await client.auth.verifyOtp({
      email,
      token: emailOtp,
      type: "email",
    });
  if (verifyError || !verifyData.user) {
    await service.auth.admin.deleteUser(generatedUserId);
    throw new Error(
      `Gagal verifikasi OTP untuk ${email}: ${verifyError?.message ?? "user kosong"}`,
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

describe("T4.2 consented wallet merge and ledger zero-sum", () => {
  let server: TestServer | undefined;
  let service: SupabaseClient<Database>;
  let untyped: ReturnType<typeof createUntypedServiceClient>;

  const runId = crypto.randomUUID().slice(0, 8);
  const createdMerchantIds: string[] = [];
  const createdProgramIds: string[] = [];
  const trackedUserIds: string[] = [];

  let brand1Slug = "";
  let brand1MerchantId = "";
  let brand2Slug = "";
  let brand2MerchantId = "";

  beforeAll(async () => {
    loadTestEnv();
    service = createTypedServiceClient();
    untyped = createUntypedServiceClient();
    server = await startTestServer(TEST_PORT);

    const brands = [
      { name: `Kopi Sela Merge ${runId}`, slug: `kopi-merge-${runId}` },
      { name: `Teh Rona Merge ${runId}`, slug: `teh-merge-${runId}` },
    ];

    for (const [idx, b] of brands.entries()) {
      const { data: m, error: mErr } = await service
        .from("merchants")
        .insert({ name: b.name, slug: b.slug, state: "active" })
        .select("id")
        .single();
      if (mErr || !m) throw new Error(mErr?.message ?? "Gagal buat merchant");
      createdMerchantIds.push(m.id);

      const { error: oErr } = await service.from("outlets").insert({
        merchant_id: m.id,
        name: `Cabang ${idx + 1}`,
        timezone: "Asia/Jakarta",
        state: "active",
      });
      if (oErr) throw new Error(oErr.message);

      const { data: p, error: pErr } = await service
        .from("programs")
        .insert({
          merchant_id: m.id,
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
      if (pErr || !p) throw new Error(pErr?.message ?? "Gagal buat program");
      createdProgramIds.push(p.id);

      const { error: rErr } = await service.from("rewards").insert({
        program_id: p.id,
        name: "Es Kopi Gratis",
        kind: "product",
        cost: 10,
        discount_idr: null,
        active: true,
      });
      if (rErr) throw new Error(rErr.message);

      if (idx === 0) {
        brand1Slug = b.slug;
        brand1MerchantId = m.id;
      } else {
        brand2Slug = b.slug;
        brand2MerchantId = m.id;
      }
    }
  }, 90_000);

  afterAll(async () => {
    if (server) {
      await server.stop();
    }

    try {
      if (trackedUserIds.length > 0) {
        const { data: walletRows } = await service
          .from("wallets")
          .select("id")
          .in("user_id", trackedUserIds);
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
          .in("actor_id", trackedUserIds);
        await service
          .from("idempotency_keys")
          .delete()
          .in("actor_id", trackedUserIds);
        await service.from("wallets").delete().in("user_id", trackedUserIds);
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

      for (const userId of trackedUserIds) {
        await service.auth.admin.deleteUser(userId);
      }
    } catch {
      // Cleanup best-effort agar hasil tes tidak tertutup.
    }
  }, 60_000);

  async function joinAndSeedBalance(
    session: SessionPayload,
    slug: string,
    balance: number,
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

    if (balance > 0) {
      const { error } = await service
        .from("memberships")
        .update({ balance })
        .eq("id", cardId);
      expect(error).toBeNull();
    }
    return cardId;
  }

  it("guestTwoPlusEightIsTen, retryStillTen, moveDistinctBrand, and ledger zero-sum", async () => {
    if (!server) throw new Error("Server uji belum siap");

    const guest = await createAnonymousSession();
    const target = await createVerifiedSession(
      service,
      `t42-target-a-${runId}@example.test`,
    );
    trackedUserIds.push(guest.userId, target.userId);

    // Tamu punya 2 stamp di Kopi Sela dan 3 stamp di Teh Rona (merek berbeda)
    const guestBrand1Card = await joinAndSeedBalance(guest, brand1Slug, 2);
    const guestBrand2Card = await joinAndSeedBalance(guest, brand2Slug, 3);
    // Akun tetap punya 8 stamp di Kopi Sela
    const targetBrand1Card = await joinAndSeedBalance(target, brand1Slug, 8);

    // 1. Akun permanen dilarang membuat merge intent (tolak penggabungan 2 akun permanen)
    const permIntentRes = await fetch(
      `${server.url}/api/v1/wallet/merge-intents`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: target.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({}),
      },
    );
    expect(permIntentRes.status).toBe(403);

    // 2. Tamu membuat merge intent
    const createIntentRes = await fetch(
      `${server.url}/api/v1/wallet/merge-intents`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: guest.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({}),
      },
    );
    expect(createIntentRes.status).toBe(201);
    const proofCookie = extractProofCookiePair(createIntentRes);
    const createBody = (await createIntentRes.json()) as ApiSuccess<{
      id: string;
      expires_at: string;
    }>;
    const intentId = createBody.data.id;

    // 3. Akun tujuan membaca pratinjau dengan cookie bukti tamu
    const targetWithProofCookie = `${target.cookieHeader}; ${proofCookie}`;
    const previewRes = await fetch(
      `${server.url}/api/v1/wallet/merge-intents/${intentId}`,
      {
        method: "GET",
        headers: {
          Cookie: targetWithProofCookie,
        },
      },
    );
    expect(previewRes.status).toBe(200);
    const previewBody = (await previewRes.json()) as ApiSuccess<{
      id: string;
      version: number;
      cards: Array<{
        merchant_name: string;
        source: number;
        target: number;
        result: number;
      }>;
    }>;
    expect(previewBody.data.id).toBe(intentId);
    expect(previewBody.data.cards).toHaveLength(2);
    const brand1Preview = previewBody.data.cards.find((c) =>
      c.merchant_name.includes("Kopi Sela Merge"),
    );
    const brand2Preview = previewBody.data.cards.find((c) =>
      c.merchant_name.includes("Teh Rona Merge"),
    );
    expect(brand1Preview).toMatchObject({ source: 2, target: 8, result: 10 });
    expect(brand2Preview).toMatchObject({ source: 3, target: 0, result: 3 });

    // 4. Konfirmasi penggabungan
    const confirmKey = crypto.randomUUID();
    const confirmRes = await fetch(
      `${server.url}/api/v1/wallet/merge-intents/${intentId}/confirm`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: targetWithProofCookie,
          "Idempotency-Key": confirmKey,
        },
        body: JSON.stringify({ version: previewBody.data.version }),
      },
    );
    expect(confirmRes.status).toBe(200);
    const confirmBody = (await confirmRes.json()) as ApiSuccess<{
      merged_count: number;
      cards: Array<{ id: string; merchant_id: string; balance: number }>;
    }>;
    expect(confirmBody.data.merged_count).toBe(2);

    const finalBrand1 = confirmBody.data.cards.find(
      (c) => c.merchant_id === brand1MerchantId,
    );
    const finalBrand2 = confirmBody.data.cards.find(
      (c) => c.merchant_id === brand2MerchantId,
    );
    expect(finalBrand1?.id).toBe(targetBrand1Card);
    expect(finalBrand1?.balance).toBe(10);
    expect(finalBrand2?.id).toBe(guestBrand2Card);
    expect(finalBrand2?.balance).toBe(3);

    // 5. retryStillTen: retry idempoten (dan retry ulang akun tujuan sama) tetap saldo 10 tanpa transfer kedua
    const retryRes = await fetch(
      `${server.url}/api/v1/wallet/merge-intents/${intentId}/confirm`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: targetWithProofCookie,
          "Idempotency-Key": confirmKey,
        },
        body: JSON.stringify({ version: previewBody.data.version }),
      },
    );
    expect(retryRes.status).toBe(200);
    const retryBody = (await retryRes.json()) as ApiSuccess<{
      merged_count: number;
      cards: Array<{ merchant_id: string; balance: number }>;
    }>;
    expect(
      retryBody.data.cards.find((c) => c.merchant_id === brand1MerchantId)
        ?.balance,
    ).toBe(10);

    // 6. Verifikasi buku besar: transfer_out (-2) + transfer_in (+2) = 0, kartu asal 0 & merged
    const { data: ledgerRows, error: ledgerErr } = await untyped
      .from("ledger_entries")
      .select("membership_id, kind, delta, balance_after")
      .eq("merge_id", intentId);
    expect(ledgerErr).toBeNull();
    expect(ledgerRows).toHaveLength(2);
    const netDelta = (ledgerRows ?? []).reduce(
      (sum: number, row: { delta: number }) => sum + row.delta,
      0,
    );
    expect(netDelta).toBe(0);

    const { data: srcRow } = await service
      .from("memberships")
      .select("balance, merged_into_id")
      .eq("id", guestBrand1Card)
      .single();
    expect(srcRow?.balance).toBe(0);
    expect(srcRow?.merged_into_id).toBe(targetBrand1Card);

    // 7. Dompet sumber tamu sudah dinonaktifkan
    const guestWalletRes = await fetch(`${server.url}/api/v1/wallet`, {
      method: "GET",
      headers: { Cookie: guest.cookieHeader },
    });
    expect(guestWalletRes.status).toBe(403);
  });

  it("staleSnapshot: perubahan saldo sebelum konfirmasi mengembalikan 409 dan memperbarui pratinjau", async () => {
    if (!server) throw new Error("Server uji belum siap");

    const guest = await createAnonymousSession();
    const target = await createVerifiedSession(
      service,
      `t42-target-stale-${runId}@example.test`,
    );
    trackedUserIds.push(guest.userId, target.userId);

    await joinAndSeedBalance(guest, brand1Slug, 2);
    const targetCardId = await joinAndSeedBalance(target, brand1Slug, 8);

    const createRes = await fetch(`${server.url}/api/v1/wallet/merge-intents`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: guest.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({}),
    });
    expect(createRes.status).toBe(201);
    const proofCookie = extractProofCookiePair(createRes);
    const {
      data: { id: intentId },
    } = (await createRes.json()) as ApiSuccess<{ id: string }>;

    const targetWithProof = `${target.cookieHeader}; ${proofCookie}`;
    const preview1Res = await fetch(
      `${server.url}/api/v1/wallet/merge-intents/${intentId}`,
      {
        method: "GET",
        headers: { Cookie: targetWithProof },
      },
    );
    expect(preview1Res.status).toBe(200);
    const preview1 = (await preview1Res.json()) as ApiSuccess<{
      version: number;
    }>;

    // Simulasikan saldo & versi kartu tujuan berubah sebelum konfirmasi
    const { error: bumpErr } = await service
      .from("memberships")
      .update({ balance: 9, version: 2 })
      .eq("id", targetCardId);
    expect(bumpErr).toBeNull();

    const staleConfirmRes = await fetch(
      `${server.url}/api/v1/wallet/merge-intents/${intentId}/confirm`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: targetWithProof,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ version: preview1.data.version }),
      },
    );
    expect(staleConfirmRes.status).toBe(409);
    expect(((await staleConfirmRes.json()) as ApiError).error.code).toBe(
      "STALE_VERSION",
    );

    // Pratinjau diperbarui dengan versi & saldo baru
    const preview2Res = await fetch(
      `${server.url}/api/v1/wallet/merge-intents/${intentId}`,
      {
        method: "GET",
        headers: { Cookie: targetWithProof },
      },
    );
    expect(preview2Res.status).toBe(200);
    const preview2 = (await preview2Res.json()) as ApiSuccess<{
      version: number;
      cards: Array<{ source: number; target: number; result: number }>;
    }>;
    expect(preview2.data.version).toBeGreaterThan(preview1.data.version);
    expect(preview2.data.cards[0]).toMatchObject({
      source: 2,
      target: 9,
      result: 11,
    });

    const freshConfirmRes = await fetch(
      `${server.url}/api/v1/wallet/merge-intents/${intentId}/confirm`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: targetWithProof,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ version: preview2.data.version }),
      },
    );
    expect(freshConfirmRes.status).toBe(200);
    const freshConfirmBody = (await freshConfirmRes.json()) as ApiSuccess<{
      cards: Array<{ balance: number }>;
    }>;
    expect(freshConfirmBody.data.cards[0]?.balance).toBe(11);
  });

  it("forgedProof & cancelRestoresGuest", async () => {
    if (!server) throw new Error("Server uji belum siap");

    const guest = await createAnonymousSession();
    const target = await createVerifiedSession(
      service,
      `t42-target-cancel-${runId}@example.test`,
    );
    trackedUserIds.push(guest.userId, target.userId);

    const guestCardId = await joinAndSeedBalance(guest, brand1Slug, 4);

    const createRes = await fetch(`${server.url}/api/v1/wallet/merge-intents`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: guest.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({}),
    });
    expect(createRes.status).toBe(201);
    const proofCookie = extractProofCookiePair(createRes);
    const {
      data: { id: intentId },
    } = (await createRes.json()) as ApiSuccess<{ id: string }>;

    // Bukti palsu atau tanpa bukti ditolak
    const forgedPreview = await fetch(
      `${server.url}/api/v1/wallet/merge-intents/${intentId}`,
      {
        method: "GET",
        headers: {
          Cookie: `${target.cookieHeader}; lc_merge_proof=${intentId}.forged-token`,
        },
      },
    );
    expect(forgedPreview.status).toBe(403);

    const forgedConfirm = await fetch(
      `${server.url}/api/v1/wallet/merge-intents/${intentId}/confirm`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: `${target.cookieHeader}; lc_merge_proof=${intentId}.forged-token`,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ version: 1 }),
      },
    );
    expect(forgedConfirm.status).toBe(403);

    // Pembatalan dengan bukti sah memulihkan dompet tamu dan membatalkan intent
    const cancelRes = await fetch(
      `${server.url}/api/v1/wallet/merge-intents/${intentId}/cancel`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: `${guest.cookieHeader}; ${proofCookie}`,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({}),
      },
    );
    expect(cancelRes.status).toBe(200);
    const cancelBody = (await cancelRes.json()) as ApiSuccess<{ state: string }>;
    expect(cancelBody.data.state).toBe("cancelled");

    // Dompet tamu masih aktif dan saldonya utuh
    const guestWalletRes = await fetch(`${server.url}/api/v1/wallet`, {
      method: "GET",
      headers: { Cookie: guest.cookieHeader },
    });
    expect(guestWalletRes.status).toBe(200);
    const guestWalletBody = (await guestWalletRes.json()) as ApiSuccess<{
      is_guest: boolean;
      cards: Array<{ id: string; balance: number }>;
    }>;
    expect(guestWalletBody.data.is_guest).toBe(true);
    expect(guestWalletBody.data.cards[0]).toMatchObject({
      id: guestCardId,
      balance: 4,
    });

    // Konfirmasi setelah dibatalkan ditolak 410 MERGE_EXPIRED
    const postCancelConfirm = await fetch(
      `${server.url}/api/v1/wallet/merge-intents/${intentId}/confirm`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: `${target.cookieHeader}; ${proofCookie}`,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ version: 1 }),
      },
    );
    expect(postCancelConfirm.status).toBe(410);
    expect(((await postCancelConfirm.json()) as ApiError).error.code).toBe(
      "MERGE_EXPIRED",
    );
  });
});
