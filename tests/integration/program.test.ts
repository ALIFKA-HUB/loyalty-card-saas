import { createServerClient, serialize, type CookieOptions } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/shared/supabase/database.types";
import { loadTestEnv } from "../fixtures/identities";
import { startTestServer, type TestServer } from "../fixtures/server";

const TEST_PORT = 3103;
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

describe("T3.2 program draft, rewards catalog, logo storage, and publish", () => {
  let server: TestServer | undefined;
  let service: SupabaseClient<Database>;

  const runId = crypto.randomUUID().slice(0, 8);
  const createdUserIds: string[] = [];
  const createdMerchantIds: string[] = [];
  const uploadedLogoPaths: string[] = [];

  let ownerA: TestUserSession;
  let ownerB: TestUserSession;
  let merchantAId = "";
  let merchantASlug = "";
  let outletAId = "";
  let merchantBId = "";
  let programAId = "";
  let rewardAId = "";

  beforeAll(async () => {
    loadTestEnv();
    service = createServiceClient();
    server = await startTestServer(TEST_PORT);

    ownerA = await createVerifiedUserSession(
      service,
      `t32-owner-a-${runId}@example.test`,
    );
    ownerB = await createVerifiedUserSession(
      service,
      `t32-owner-b-${runId}@example.test`,
    );
    createdUserIds.push(ownerA.userId, ownerB.userId);

    merchantASlug = `kopi-t32-a-${runId}`;
    const { data: mA, error: mAErr } = await service
      .from("merchants")
      .insert({ name: `Kopi T32 A ${runId}`, slug: merchantASlug, state: "draft" })
      .select("id")
      .single();
    if (mAErr || !mA) throw new Error(mAErr?.message ?? "Gagal buat merchant A");
    merchantAId = mA.id;
    createdMerchantIds.push(merchantAId);

    const { data: mB, error: mBErr } = await service
      .from("merchants")
      .insert({
        name: `Kopi T32 B ${runId}`,
        slug: `kopi-t32-b-${runId}`,
        state: "draft",
      })
      .select("id")
      .single();
    if (mBErr || !mB) throw new Error(mBErr?.message ?? "Gagal buat merchant B");
    merchantBId = mB.id;
    createdMerchantIds.push(merchantBId);

    const { error: staffErr } = await service.from("staff").insert([
      {
        user_id: ownerA.userId,
        merchant_id: merchantAId,
        outlet_id: null,
        role: "owner",
        active: true,
      },
      {
        user_id: ownerB.userId,
        merchant_id: merchantBId,
        outlet_id: null,
        role: "owner",
        active: true,
      },
    ]);
    if (staffErr) throw new Error(staffErr.message);

    // Outlet A awalnya draft untuk menguji blokir publish sebelum outlet aktif
    const { data: oA, error: oAErr } = await service
      .from("outlets")
      .insert({
        merchant_id: merchantAId,
        name: "Cabang Utama",
        timezone: "Asia/Jakarta",
        state: "draft",
      })
      .select("id")
      .single();
    if (oAErr || !oA) throw new Error(oAErr?.message ?? "Gagal buat outlet A");
    outletAId = oA.id;
  }, 90_000);

  afterAll(async () => {
    if (server) {
      await server.stop();
    }

    if (uploadedLogoPaths.length > 0) {
      await service.storage.from("merchant-logos").remove(uploadedLogoPaths);
    }

    if (createdMerchantIds.length > 0) {
      const { data: progs } = await service
        .from("programs")
        .select("id")
        .in("merchant_id", createdMerchantIds);
      const progIds = (progs ?? []).map((row) => row.id);

      await service
        .from("audit_events")
        .delete()
        .in("merchant_id", createdMerchantIds);

      if (progIds.length > 0) {
        await service.from("rewards").delete().in("program_id", progIds);
        await service.from("programs").delete().in("id", progIds);
      }

      await service.from("staff").delete().in("merchant_id", createdMerchantIds);
      await service
        .from("outlets")
        .delete()
        .in("merchant_id", createdMerchantIds);
      await service.from("merchants").delete().in("id", createdMerchantIds);
    }

    if (createdUserIds.length > 0) {
      for (const userId of createdUserIds) {
        await service.auth.admin.deleteUser(userId);
      }
    }
  }, 60_000);

  it("noRewardBlocksPublish & draft persists after reload", async () => {
    if (!server) throw new Error("Server uji belum siap");

    // 1. Pemilik A membuat draf program
    const createRes = await fetch(`${server.url}/api/v1/programs`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: ownerA.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        merchant_id: merchantAId,
        mode: "stamp_item",
        terms: "Satu stamp untuk setiap minuman berukuran reguler atau besar.",
      }),
    });
    expect(createRes.status).toBe(201);
    const createBody = (await createRes.json()) as ApiSuccess<{
      id: string;
      version: number;
      mode: string;
      published_at: string | null;
    }>;
    programAId = createBody.data.id;
    expect(createBody.data.mode).toBe("stamp_item");
    expect(createBody.data.published_at).toBeNull();

    // GET /api/v1/merchants/:id kini mengembalikan program_id yang aktual
    const merchantDetailRes = await fetch(
      `${server.url}/api/v1/merchants/${merchantAId}`,
      {
        method: "GET",
        headers: { Cookie: ownerA.cookieHeader },
      },
    );
    expect(merchantDetailRes.status).toBe(200);
    const merchantDetailBody = (await merchantDetailRes.json()) as ApiSuccess<{
      program_id: string | null;
    }>;
    expect(merchantDetailBody.data.program_id).toBe(programAId);

    // Profil publik sebelum dipublikasikan mengembalikan 404
    const unpubPublicRes = await fetch(
      `${server.url}/api/v1/programs/public/${merchantASlug}`,
      { method: "GET" },
    );
    expect(unpubPublicRes.status).toBe(404);

    // 2. Tanpa hadiah, publish ditolak 409
    const noRewardPubRes = await fetch(
      `${server.url}/api/v1/programs/${programAId}/publish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ version: createBody.data.version }),
      },
    );
    expect(noRewardPubRes.status).toBe(409);

    // 3. Tambah 1 hadiah aktif
    const addRewardRes = await fetch(
      `${server.url}/api/v1/programs/${programAId}/rewards`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          name: "Es kopi susu",
          kind: "product",
          cost: 10,
        }),
      },
    );
    expect(addRewardRes.status).toBe(201);
    const addRewardBody = (await addRewardRes.json()) as ApiSuccess<{
      id: string;
      version: number;
      active: boolean;
    }>;
    rewardAId = addRewardBody.data.id;
    expect(addRewardBody.data.active).toBe(true);

    // 4. Outlet masih draft -> publish ditolak 409 OUTLET_INACTIVE
    const draftOutletPubRes = await fetch(
      `${server.url}/api/v1/programs/${programAId}/publish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ version: createBody.data.version }),
      },
    );
    expect(draftOutletPubRes.status).toBe(409);
    expect(((await draftOutletPubRes.json()) as ApiError).error.code).toBe(
      "OUTLET_INACTIVE",
    );

    // Aktifkan outlet A -> kini publish harus berhasil!
    const { error: actErr } = await service
      .from("outlets")
      .update({ state: "active" })
      .eq("id", outletAId);
    expect(actErr).toBeNull();

    // Reload / GET draf masih mempertahankan aturan & hadiah
    const reloadRes = await fetch(
      `${server.url}/api/v1/programs/${programAId}`,
      {
        method: "GET",
        headers: { Cookie: ownerA.cookieHeader },
      },
    );
    expect(reloadRes.status).toBe(200);
    const reloadBody = (await reloadRes.json()) as ApiSuccess<{
      version: number;
      rewards: { id: string }[];
    }>;
    expect(reloadBody.data.rewards).toHaveLength(1);

    const publishRes = await fetch(
      `${server.url}/api/v1/programs/${programAId}/publish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ version: reloadBody.data.version }),
      },
    );
    expect(publishRes.status).toBe(200);
    const publishBody = (await publishRes.json()) as ApiSuccess<{
      state: string;
      join_url: string;
      published_at: string;
      version: number;
    }>;
    expect(publishBody.data.state).toBe("active");
    expect(publishBody.data.join_url).toContain(`/join/${merchantASlug}`);

    // Profil publik kini tersedia tanpa data staf/PII
    const publicRes = await fetch(
      `${server.url}/api/v1/programs/public/${merchantASlug}`,
      { method: "GET" },
    );
    expect(publicRes.status).toBe(200);
    const publicText = await publicRes.text();
    expect(publicText).not.toContain(ownerA.email);
    expect(publicText).not.toContain(ownerA.userId);
    const publicBody = JSON.parse(publicText) as ApiSuccess<{
      merchant_name: string;
      slug: string;
      state: string;
      rewards: { id: string; name: string }[];
    }>;
    expect(publicBody.data.slug).toBe(merchantASlug);
    expect(publicBody.data.state).toBe("active");
    expect(publicBody.data.rewards).toHaveLength(1);

    // Menonaktifkan hadiah aktif terakhir saat program aktif ditolak 409
    const disableLastRes = await fetch(
      `${server.url}/api/v1/programs/${programAId}/rewards/${rewardAId}`,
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
          version: addRewardBody.data.version,
        }),
      },
    );
    expect(disableLastRes.status).toBe(409);
  });

  it("staleVersion & programLocked", async () => {
    if (!server) throw new Error("Server uji belum siap");
    expect(programAId).toBeTruthy();

    const getRes = await fetch(`${server.url}/api/v1/programs/${programAId}`, {
      method: "GET",
      headers: { Cookie: ownerA.cookieHeader },
    });
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as ApiSuccess<{ version: number }>;

    const patchOk = await fetch(`${server.url}/api/v1/programs/${programAId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: TEST_ORIGIN,
        Cookie: ownerA.cookieHeader,
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        version: getBody.data.version,
        brand: {
          logo_path: null,
          card_color: "#1B4332",
          foil: "fine_lines",
          stamp_icon: "bean",
        },
      }),
    });
    expect(patchOk.status).toBe(200);

    // Kirim version lama -> 409 STALE_VERSION
    const patchStale = await fetch(
      `${server.url}/api/v1/programs/${programAId}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          version: getBody.data.version,
          terms: "Versi usang",
        }),
      },
    );
    expect(patchStale.status).toBe(409);
    expect(((await patchStale.json()) as ApiError).error.code).toBe(
      "STALE_VERSION",
    );

    // Kunci program (simulasi transaksi pertama) -> ubah mode ditolak 409 PROGRAM_LOCKED, ubah terms tetap boleh
    const patchOkBody = (await patchOk.json()) as ApiSuccess<{ version: number }>;
    const { error: lockErr } = await service
      .from("programs")
      .update({ locked_at: new Date().toISOString() })
      .eq("id", programAId);
    expect(lockErr).toBeNull();

    const lockedModePatch = await fetch(
      `${server.url}/api/v1/programs/${programAId}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          version: patchOkBody.data.version,
          mode: "points",
          step_idr: 5000,
        }),
      },
    );
    expect(lockedModePatch.status).toBe(409);
    expect(((await lockedModePatch.json()) as ApiError).error.code).toBe(
      "PROGRAM_LOCKED",
    );

    const lockedTermsPatch = await fetch(
      `${server.url}/api/v1/programs/${programAId}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          version: patchOkBody.data.version,
          terms: "Syarat diperbarui setelah terkunci.",
        }),
      },
    );
    expect(lockedTermsPatch.status).toBe(200);
  });

  it("crossMerchantLogoDenied & metadata stripped upload", async () => {
    if (!server) throw new Error("Server uji belum siap");
    expect(programAId).toBeTruthy();

    // Buat PNG valid dengan metadata tEXt untuk menguji sanitasi
    const pngWithText = await sharp({
      create: {
        width: 64,
        height: 64,
        channels: 4,
        background: { r: 255, g: 203, b: 80, alpha: 1 },
      },
    })
      .png()
      .withMetadata({ exif: { IFD0: { ImageDescription: "SECRET_META" } } })
      .toBuffer();

    // Pemilik B ditolak mengunggah logo ke Merchant A
    const crossUploadForm = new FormData();
    crossUploadForm.append(
      "file",
      new Blob([new Uint8Array(pngWithText)], { type: "image/png" }),
      "logo.png",
    );
    const crossUploadRes = await fetch(
      `${server.url}/api/v1/merchants/${merchantAId}/logo`,
      {
        method: "POST",
        headers: {
          Origin: TEST_ORIGIN,
          Cookie: ownerB.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: crossUploadForm,
      },
    );
    expect(crossUploadRes.status).toBe(403);
    expect(((await crossUploadRes.json()) as ApiError).error.code).toBe(
      "FORBIDDEN",
    );

    // Pemilik B mengunggah logo ke Merchant B sendiri
    const ownUploadBForm = new FormData();
    ownUploadBForm.append(
      "file",
      new Blob([new Uint8Array(pngWithText)], { type: "image/png" }),
      "logo-b.png",
    );
    const ownUploadBRes = await fetch(
      `${server.url}/api/v1/merchants/${merchantBId}/logo`,
      {
        method: "POST",
        headers: {
          Origin: TEST_ORIGIN,
          Cookie: ownerB.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: ownUploadBForm,
      },
    );
    expect(ownUploadBRes.status).toBe(200);
    const ownUploadBBody = (await ownUploadBRes.json()) as ApiSuccess<{
      logo_path: string;
      logo_url: string;
    }>;
    uploadedLogoPaths.push(ownUploadBBody.data.logo_path);
    expect(ownUploadBBody.data.logo_path.startsWith(`${merchantBId}/`)).toBe(
      true,
    );

    // Pastikan objek tersimpan tanpa metadata SECRET_META
    const { data: downloadedBlob, error: dlErr } = await service.storage
      .from("merchant-logos")
      .download(ownUploadBBody.data.logo_path);
    expect(dlErr).toBeNull();
    const downloadedBuf = Buffer.from(await downloadedBlob!.arrayBuffer());
    expect(downloadedBuf.toString("latin1")).not.toContain("SECRET_META");

    // Pemilik A ditolak menempelkan logo_path milik Merchant B ke Program A
    const progARes = await fetch(`${server.url}/api/v1/programs/${programAId}`, {
      method: "GET",
      headers: { Cookie: ownerA.cookieHeader },
    });
    const progABody = (await progARes.json()) as ApiSuccess<{ version: number }>;

    const crossLogoPatchRes = await fetch(
      `${server.url}/api/v1/programs/${programAId}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          version: progABody.data.version,
          brand: {
            logo_path: ownUploadBBody.data.logo_path,
            card_color: "#1B4332",
            foil: "sweep",
            stamp_icon: "cup",
          },
        }),
      },
    );
    expect(crossLogoPatchRes.status).toBe(403);
    expect(((await crossLogoPatchRes.json()) as ApiError).error.code).toBe(
      "FORBIDDEN",
    );

    // File bukan PNG/WebP ditolak 400 INVALID_INPUT
    const fakeForm = new FormData();
    fakeForm.append(
      "file",
      new Blob([Buffer.from("<svg><script>alert(1)</script></svg>")], {
        type: "image/png",
      }),
      "fake.png",
    );
    const fakeRes = await fetch(
      `${server.url}/api/v1/merchants/${merchantAId}/logo`,
      {
        method: "POST",
        headers: {
          Origin: TEST_ORIGIN,
          Cookie: ownerA.cookieHeader,
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: fakeForm,
      },
    );
    expect(fakeRes.status).toBe(400);
    expect(((await fakeRes.json()) as ApiError).error.code).toBe(
      "INVALID_INPUT",
    );
  });
});
