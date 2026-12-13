import { createServerClient, serialize, type CookieOptions } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/supabase/database.types";
import { loadTestEnv } from "../fixtures/identities";
import { startTestServer, type TestServer } from "../fixtures/server";

const TEST_PORT = 3102;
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

interface TestUserSession {
  userId: string;
  email: string;
  cookieHeader: string;
}

function createServiceClient(): SupabaseClient<Database> {
  loadTestEnv();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY wajib tersedia untuk tes integrasi.",
    );
  }
  return createClient<Database>(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function createVerifiedUserSession(
  service: SupabaseClient<Database>,
  email: string,
): Promise<TestUserSession> {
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
      `Gagal menghasilkan tautan OTP untuk ${email}: ${linkError?.message ?? "email_otp kosong"}`,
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

  if (verifyError || !verifyData.user || !verifyData.session) {
    await service.auth.admin.deleteUser(generatedUserId);
    throw new Error(
      `Gagal memverifikasi OTP untuk ${email}: ${verifyError?.message ?? "sesi kosong"}`,
    );
  }

  const cookieHeader = Array.from(jar.entries(), ([name, value]) =>
    serialize(name, value, {}),
  ).join("; ");

  return {
    userId: verifyData.user.id,
    email,
    cookieHeader,
  };
}

function extractTokenFromInviteUrl(inviteUrl: string): string {
  const parsed = new URL(inviteUrl);
  expect(parsed.pathname).toBe("/invite");
  expect(parsed.search).toBe("");
  const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  const token = hashParams.get("token");
  expect(token).toBeTruthy();
  return token!;
}

describe("T3.1 onboarding, invitations, outlets, and manual billing", () => {
  let server: TestServer | undefined;
  let service: SupabaseClient<Database>;

  const runId = crypto.randomUUID().slice(0, 8);
  const createdUserIds: string[] = [];
  const createdMerchantIds: string[] = [];

  let adminUser: TestUserSession;
  let ownerA: TestUserSession;
  let ownerB: TestUserSession;
  let wrongUser: TestUserSession;
  let cashierUser: TestUserSession;

  let merchantAId = "";
  let outletAId = "";

  beforeAll(async () => {
    loadTestEnv();
    service = createServiceClient();
    server = await startTestServer(TEST_PORT);

    adminUser = await createVerifiedUserSession(
      service,
      `t31-admin-${runId}@example.test`,
    );
    createdUserIds.push(adminUser.userId);

    const { error: adminInsertError } = await service
      .from("platform_admins")
      .insert({ user_id: adminUser.userId, active: true });
    if (adminInsertError) {
      throw new Error(`Gagal mendaftarkan admin uji: ${adminInsertError.message}`);
    }

    ownerA = await createVerifiedUserSession(
      service,
      `t31-owner-a-${runId}@example.test`,
    );
    ownerB = await createVerifiedUserSession(
      service,
      `t31-owner-b-${runId}@example.test`,
    );
    wrongUser = await createVerifiedUserSession(
      service,
      `t31-wrong-${runId}@example.test`,
    );
    cashierUser = await createVerifiedUserSession(
      service,
      `t31-cashier-${runId}@example.test`,
    );
    createdUserIds.push(
      ownerA.userId,
      ownerB.userId,
      wrongUser.userId,
      cashierUser.userId,
    );
  }, 90_000);

  afterAll(async () => {
    if (server) {
      await server.stop();
    }

    if (createdMerchantIds.length > 0) {
      const { data: outlets } = await service
        .from("outlets")
        .select("id")
        .in("merchant_id", createdMerchantIds);
      const outletIds = (outlets ?? []).map((row) => row.id);

      await service
        .from("audit_events")
        .delete()
        .in("merchant_id", createdMerchantIds);

      if (outletIds.length > 0) {
        await service.from("payments").delete().in("outlet_id", outletIds);
        await service.from("subscriptions").delete().in("outlet_id", outletIds);
      }

      await service
        .from("invitations")
        .delete()
        .in("merchant_id", createdMerchantIds);
      await service.from("staff").delete().in("merchant_id", createdMerchantIds);
      await service
        .from("outlets")
        .delete()
        .in("merchant_id", createdMerchantIds);
      await service.from("merchants").delete().in("id", createdMerchantIds);
    }

    if (createdUserIds.length > 0) {
      await service
        .from("platform_admins")
        .delete()
        .in("user_id", createdUserIds);

      for (const userId of createdUserIds) {
        await service.auth.admin.deleteUser(userId);
      }
    }
  }, 60_000);

  it("inviteOnce: undangan pemilik hanya dapat diterima sekali dan idempoten", async () => {
    if (!server) throw new Error("Server uji belum siap");

    const createMerchantKey = crypto.randomUUID();
    const createRes = await fetch(`${server.url}/api/v1/admin/merchants`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: adminUser.cookieHeader,
        "Idempotency-Key": createMerchantKey,
      },
      body: JSON.stringify({
        name: `Kedai Uji ${runId}`,
        slug: `kedai-uji-${runId}`,
        owner_email: ownerA.email,
      }),
    });

    expect(createRes.status).toBe(201);
    expect(createRes.headers.get("cache-control") ?? "").toContain("no-store");

    const createBody = (await createRes.json()) as ApiSuccess<{
      merchant_id: string;
      invitation_id: string;
      invite_url: string;
      expires_at: string;
    }>;
    merchantAId = createBody.data.merchant_id;
    createdMerchantIds.push(merchantAId);
    expect(createBody.data.invitation_id).toBeTruthy();

    const token = extractTokenFromInviteUrl(createBody.data.invite_url);

    // Retry dengan Idempotency-Key sama & body identik mengembalikan hasil sama tanpa membuat merchant baru
    const replayCreateRes = await fetch(
      `${server.url}/api/v1/admin/merchants`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: adminUser.cookieHeader,
          "Idempotency-Key": createMerchantKey,
        },
        body: JSON.stringify({
          name: `Kedai Uji ${runId}`,
          slug: `kedai-uji-${runId}`,
          owner_email: ownerA.email,
        }),
      },
    );
    expect(replayCreateRes.status).toBe(201);
    const replayCreateBody = (await replayCreateRes.json()) as ApiSuccess<{
      merchant_id: string;
      invitation_id: string;
    }>;
    expect(replayCreateBody.data.merchant_id).toBe(merchantAId);

    // Konflik idempotency key sama dengan body berbeda
    const conflictCreateRes = await fetch(
      `${server.url}/api/v1/admin/merchants`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: adminUser.cookieHeader,
          "Idempotency-Key": createMerchantKey,
        },
        body: JSON.stringify({
          name: `Kedai Beda ${runId}`,
          slug: `kedai-beda-${runId}`,
          owner_email: ownerA.email,
        }),
      },
    );
    expect(conflictCreateRes.status).toBe(409);
    const conflictCreateBody = (await conflictCreateRes.json()) as ApiError;
    expect(conflictCreateBody.error.code).toBe("IDEMPOTENCY_CONFLICT");

    // Pemilik menerima undangan
    const acceptKey = crypto.randomUUID();
    const acceptRes = await fetch(
      `${server.url}/api/v1/merchants/invitations/accept`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": acceptKey,
        },
        body: JSON.stringify({ token }),
      },
    );
    expect(acceptRes.status).toBe(200);
    const acceptBody = (await acceptRes.json()) as ApiSuccess<{
      merchant_id: string;
      role: string;
      outlet_id: string | null;
    }>;
    expect(acceptBody.data).toEqual({
      merchant_id: merchantAId,
      role: "owner",
      outlet_id: null,
    });

    // Pemakaian kedua dengan Idempotency-Key baru harus ditolak
    const secondAcceptRes = await fetch(
      `${server.url}/api/v1/merchants/invitations/accept`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ token }),
      },
    );
    expect(secondAcceptRes.status).toBe(410);
    const secondAcceptBody = (await secondAcceptRes.json()) as ApiError;
    expect(secondAcceptBody.error.code).toBe("INVITE_EXPIRED");
  });

  it("wrongEmailDenied: akun dengan email berbeda ditolak menerima undangan", async () => {
    if (!server) throw new Error("Server uji belum siap");

    const createRes = await fetch(`${server.url}/api/v1/admin/merchants`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: adminUser.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        name: `Kedai B ${runId}`,
        slug: `kedai-b-${runId}`,
        owner_email: ownerB.email,
      }),
    });
    expect(createRes.status).toBe(201);
    const createBody = (await createRes.json()) as ApiSuccess<{
      merchant_id: string;
      invitation_id: string;
      invite_url: string;
    }>;
    createdMerchantIds.push(createBody.data.merchant_id);
    const token = extractTokenFromInviteUrl(createBody.data.invite_url);

    const wrongRes = await fetch(
      `${server.url}/api/v1/merchants/invitations/accept`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: wrongUser.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ token }),
      },
    );
    expect(wrongRes.status).toBe(403);
    const wrongBody = (await wrongRes.json()) as ApiError;
    expect(wrongBody.error.code).toBe("FORBIDDEN");

    // Penerima sah tetap dapat menerima undangan yang belum terpakai
    const validRes = await fetch(
      `${server.url}/api/v1/merchants/invitations/accept`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerB.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ token }),
      },
    );
    expect(validRes.status).toBe(200);
  });

  it("expiredInvitation & reissue: undangan kedaluwarsa ditolak dan tautan baru menonaktifkan tautan lama", async () => {
    if (!server) throw new Error("Server uji belum siap");

    const createRes = await fetch(`${server.url}/api/v1/admin/merchants`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: adminUser.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        name: `Kedai Expire ${runId}`,
        slug: `kedai-expire-${runId}`,
        owner_email: wrongUser.email,
      }),
    });
    expect(createRes.status).toBe(201);
    const createBody = (await createRes.json()) as ApiSuccess<{
      merchant_id: string;
      invitation_id: string;
      invite_url: string;
    }>;
    createdMerchantIds.push(createBody.data.merchant_id);

    const oldToken = extractTokenFromInviteUrl(createBody.data.invite_url);

    // Paksa kedaluwarsa di DB untuk menguji penolakan 410 INVITE_EXPIRED
    const { error: expireErr } = await service
      .from("invitations")
      .update({ expires_at: new Date(Date.now() - 60_000).toISOString() })
      .eq("id", createBody.data.invitation_id);
    expect(expireErr).toBeNull();

    const expiredRes = await fetch(
      `${server.url}/api/v1/merchants/invitations/accept`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: wrongUser.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ token: oldToken }),
      },
    );
    expect(expiredRes.status).toBe(410);
    const expiredBody = (await expiredRes.json()) as ApiError;
    expect(expiredBody.error.code).toBe("INVITE_EXPIRED");

    // Admin terbitkan ulang undangan -> tautan baru harus valid, tautan lama nonaktif
    const reissueRes = await fetch(
      `${server.url}/api/v1/admin/invitations/${createBody.data.invitation_id}/reissue`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: adminUser.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({}),
      },
    );
    expect(reissueRes.status).toBe(200);
    const reissueBody = (await reissueRes.json()) as ApiSuccess<{
      invitation_id: string;
      invite_url: string;
    }>;
    const newToken = extractTokenFromInviteUrl(reissueBody.data.invite_url);
    expect(newToken).not.toBe(oldToken);

    // Pulihkan expires_at baris lama untuk memastikan pencabutan (revoked_at) sendiri menolak tautan lama
    await service
      .from("invitations")
      .update({ expires_at: new Date(Date.now() + 3_600_000).toISOString() })
      .eq("id", createBody.data.invitation_id);

    const oldAfterReissueRes = await fetch(
      `${server.url}/api/v1/merchants/invitations/accept`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: wrongUser.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ token: oldToken }),
      },
    );
    expect(oldAfterReissueRes.status).toBe(410);
    const oldAfterReissueBody = (await oldAfterReissueRes.json()) as ApiError;
    expect(oldAfterReissueBody.error.code).toBe("INVITE_EXPIRED");

    // Tautan baru diterima sukses
    const newAcceptRes = await fetch(
      `${server.url}/api/v1/merchants/invitations/accept`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: wrongUser.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ token: newToken }),
      },
    );
    expect(newAcceptRes.status).toBe(200);
  });

  it("ownerCreatesOutlet, ownerCannotBill, and paymentReferenceUnique", async () => {
    if (!server) throw new Error("Server uji belum siap");
    expect(merchantAId).toBeTruthy();

    // Pemilik membuat outlet draf
    const createOutletRes = await fetch(
      `${server.url}/api/v1/merchants/${merchantAId}/outlets`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          name: "Outlet Senopati",
          timezone: "Asia/Jakarta",
        }),
      },
    );
    expect(createOutletRes.status).toBe(201);
    const createOutletBody = (await createOutletRes.json()) as ApiSuccess<{
      id: string;
      state: string;
      version: number;
    }>;
    expect(createOutletBody.data.state).toBe("draft");
    expect(createOutletBody.data.version).toBe(1);
    outletAId = createOutletBody.data.id;

    // Pemilik memperbarui nama outlet dengan version check
    const patchOutletRes = await fetch(
      `${server.url}/api/v1/merchants/${merchantAId}/outlets/${outletAId}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          name: "Outlet Senopati Baru",
          version: 1,
        }),
      },
    );
    expect(patchOutletRes.status).toBe(200);
    const patchOutletBody = (await patchOutletRes.json()) as ApiSuccess<{
      name: string;
      version: number;
    }>;
    expect(patchOutletBody.data.name).toBe("Outlet Senopati Baru");
    expect(patchOutletBody.data.version).toBe(2);

    // Version lama ditolak 409 STALE_VERSION
    const staleOutletRes = await fetch(
      `${server.url}/api/v1/merchants/${merchantAId}/outlets/${outletAId}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          name: "Outlet Usang",
          version: 1,
        }),
      },
    );
    expect(staleOutletRes.status).toBe(409);
    const staleOutletBody = (await staleOutletRes.json()) as ApiError;
    expect(staleOutletBody.error.code).toBe("STALE_VERSION");

    // ownerCannotBill: pemilik ditolak mengatur langganan & pembayaran
    const ownerSubRes = await fetch(
      `${server.url}/api/v1/admin/outlets/${outletAId}/subscription`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          monthly_idr: 150000,
          trial_ends_at: new Date(Date.now() + 14 * 86_400_000).toISOString(),
        }),
      },
    );
    expect(ownerSubRes.status).toBe(403);
    expect(((await ownerSubRes.json()) as ApiError).error.code).toBe("FORBIDDEN");

    const ownerPayRes = await fetch(
      `${server.url}/api/v1/admin/outlets/${outletAId}/payments`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          amount_idr: 150000,
          reference: `OWNER-FORBIDDEN-${runId}`,
          paid_at: new Date().toISOString(),
          covers_until: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        }),
      },
    );
    expect(ownerPayRes.status).toBe(403);
    expect(((await ownerPayRes.json()) as ApiError).error.code).toBe("FORBIDDEN");

    // Admin menyetel langganan trial & mengaktifkan outlet
    const adminSubRes = await fetch(
      `${server.url}/api/v1/admin/outlets/${outletAId}/subscription`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: adminUser.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          monthly_idr: 150000,
          trial_ends_at: new Date(Date.now() + 14 * 86_400_000).toISOString(),
        }),
      },
    );
    expect(adminSubRes.status).toBe(200);
    const adminSubBody = (await adminSubRes.json()) as ApiSuccess<{
      subscription: { state: string; monthly_idr: number };
      outlet: { state: string };
    }>;
    expect(adminSubBody.data.subscription.state).toBe("trial");
    expect(adminSubBody.data.outlet.state).toBe("active");

    // paymentReferenceUnique: catat pembayaran manual pertama
    const payPayload = {
      amount_idr: 150000,
      reference: `TRF-${runId}-001`,
      paid_at: new Date().toISOString(),
      covers_until: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    };
    const payKey = crypto.randomUUID();

    const firstPayRes = await fetch(
      `${server.url}/api/v1/admin/outlets/${outletAId}/payments`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: adminUser.cookieHeader,
          "Idempotency-Key": payKey,
        },
        body: JSON.stringify(payPayload),
      },
    );
    expect(firstPayRes.status).toBe(201);
    const firstPayBody = (await firstPayRes.json()) as ApiSuccess<{
      payment: { id: string; reference: string };
      subscription: { state: string };
    }>;
    expect(firstPayBody.data.subscription.state).toBe("paid");

    // Retry idempoten dengan key sama mengembalikan pembayaran sama
    const replayPayRes = await fetch(
      `${server.url}/api/v1/admin/outlets/${outletAId}/payments`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: adminUser.cookieHeader,
          "Idempotency-Key": payKey,
        },
        body: JSON.stringify(payPayload),
      },
    );
    expect(replayPayRes.status).toBe(201);
    const replayPayBody = (await replayPayRes.json()) as ApiSuccess<{
      payment: { id: string };
    }>;
    expect(replayPayBody.data.payment.id).toBe(firstPayBody.data.payment.id);

    // Permintaan baru dengan referensi sama harus ditolak dan hanya 1 pembayaran tercatat
    const dupPayRes = await fetch(
      `${server.url}/api/v1/admin/outlets/${outletAId}/payments`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: adminUser.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify(payPayload),
      },
    );
    expect(dupPayRes.status).toBe(409);

    const { data: paymentRows, error: paymentQueryError } = await service
      .from("payments")
      .select("id")
      .eq("outlet_id", outletAId)
      .eq("reference", payPayload.reference);
    expect(paymentQueryError).toBeNull();
    expect(paymentRows?.length).toBe(1);
  });

  it("cashierRevoked: kasir menerima undangan lalu dicabut aksesnya seketika", async () => {
    if (!server) throw new Error("Server uji belum siap");
    expect(merchantAId).toBeTruthy();
    expect(outletAId).toBeTruthy();

    // Pemilik mengundang kasir dua kali -> tautan pertama otomatis nonaktif
    const invite1Res = await fetch(
      `${server.url}/api/v1/merchants/${merchantAId}/invitations`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          email: cashierUser.email,
          outlet_id: outletAId,
        }),
      },
    );
    expect(invite1Res.status).toBe(201);
    const invite1Body = (await invite1Res.json()) as ApiSuccess<{
      invite_url: string;
    }>;
    const oldCashierToken = extractTokenFromInviteUrl(invite1Body.data.invite_url);

    const invite2Res = await fetch(
      `${server.url}/api/v1/merchants/${merchantAId}/invitations`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          email: cashierUser.email,
          outlet_id: outletAId,
        }),
      },
    );
    expect(invite2Res.status).toBe(201);
    const invite2Body = (await invite2Res.json()) as ApiSuccess<{
      invite_url: string;
    }>;
    const newCashierToken = extractTokenFromInviteUrl(invite2Body.data.invite_url);

    const staleCashierAccept = await fetch(
      `${server.url}/api/v1/merchants/invitations/accept`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: cashierUser.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ token: oldCashierToken }),
      },
    );
    expect(staleCashierAccept.status).toBe(410);

    const acceptCashierRes = await fetch(
      `${server.url}/api/v1/merchants/invitations/accept`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: cashierUser.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ token: newCashierToken }),
      },
    );
    expect(acceptCashierRes.status).toBe(200);
    const acceptCashierBody = (await acceptCashierRes.json()) as ApiSuccess<{
      merchant_id: string;
      role: string;
      outlet_id: string | null;
    }>;
    expect(acceptCashierBody.data).toEqual({
      merchant_id: merchantAId,
      role: "cashier",
      outlet_id: outletAId,
    });

    // Kasir aktif dapat membaca GET /api/v1/merchants
    const cashierListRes = await fetch(`${server.url}/api/v1/merchants`, {
      method: "GET",
      headers: { Cookie: cashierUser.cookieHeader },
    });
    expect(cashierListRes.status).toBe(200);
    const cashierListBody = (await cashierListRes.json()) as ApiListSuccess<{
      id: string;
      role: string;
      outlets: { id: string }[];
    }>;
    expect(cashierListBody.data).toHaveLength(1);
    expect(cashierListBody.data[0]?.id).toBe(merchantAId);
    expect(cashierListBody.data[0]?.outlets.map((o) => o.id)).toEqual([outletAId]);

    // Pemilik membaca detail merchant untuk mendapatkan staff_id kasir
    const detailRes = await fetch(
      `${server.url}/api/v1/merchants/${merchantAId}`,
      {
        method: "GET",
        headers: { Cookie: ownerA.cookieHeader },
      },
    );
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as ApiSuccess<{
      staff: { id: string; user_id: string; role: string; active: boolean; version: number }[];
    }>;
    const cashierStaff = detailBody.data.staff.find(
      (s) => s.user_id === cashierUser.userId && s.role === "cashier",
    );
    expect(cashierStaff).toBeDefined();

    // Pemilik mencabut akses kasir
    const revokeRes = await fetch(
      `${server.url}/api/v1/merchants/${merchantAId}/staff/${cashierStaff!.id}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          active: false,
          version: cashierStaff!.version,
        }),
      },
    );
    expect(revokeRes.status).toBe(200);
    const revokeBody = (await revokeRes.json()) as ApiSuccess<{
      active: boolean;
      version: number;
    }>;
    expect(revokeBody.data.active).toBe(false);
    expect(revokeBody.data.version).toBe(cashierStaff!.version + 1);

    // Kasir yang dicabut langsung ditolak 403
    const revokedListRes = await fetch(`${server.url}/api/v1/merchants`, {
      method: "GET",
      headers: { Cookie: cashierUser.cookieHeader },
    });
    expect(revokedListRes.status).toBe(403);
    const revokedListBody = (await revokedListRes.json()) as ApiError;
    expect(revokedListBody.error.code).toBe("FORBIDDEN");
  });
});
