import crypto from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/supabase/database.types";
import {
  createVerifiedOtpCookieSession,
  loadTestEnv,
  type VerifiedOtpCookieSession,
} from "../fixtures/identities";

function readE2eConfig(): { url: string; serviceRoleKey: string } {
  loadTestEnv();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error(
      "Tes E2E membutuhkan NEXT_PUBLIC_SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY.",
    );
  }
  return { url, serviceRoleKey };
}

function createTypedServiceClient(): SupabaseClient<Database> {
  const { url, serviceRoleKey } = readE2eConfig();
  return createClient<Database>(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function createUntypedServiceClient() {
  const { url, serviceRoleKey } = readE2eConfig();
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function parseCookieHeaderForPlaywright(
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

async function joinCardAsGuest(page: Page, slug: string): Promise<{ cardId: string; userId: string }> {
  await page.goto(`/join/${slug}`);
  const joinButton = page.getByRole("button", { name: "Ambil kartu" });
  await expect(joinButton).toBeVisible();
  await joinButton.click();

  await expect(page).toHaveURL(/\/wallet\/([0-9a-f-]+)\/qr/, {
    timeout: 15_000,
  });
  const match = /\/wallet\/([0-9a-f-]+)\/qr/.exec(page.url());
  const cardId = match?.[1];
  if (!cardId) {
    throw new Error(`URL kartu tidak valid setelah Ambil kartu: ${page.url()}`);
  }

  const sessionRes = await page.request.get("/api/v1/session");
  const sessionBody = (await sessionRes.json()) as {
    data: { actor: { user_id: string } };
  };
  return { cardId, userId: sessionBody.data.actor.user_id };
}

async function createVerifiedBrowserPage(
  browser: Browser,
  session: VerifiedOtpCookieSession,
  appUrl: string,
) {
  const context = await browser.newContext();
  await context.addCookies(
    parseCookieHeaderForPlaywright(session.cookieHeader, appUrl),
  );
  const page = await context.newPage();
  return { context, page };
}

test.describe("T6.1 reward catalog C5 and redemption consent C6", () => {
  test.setTimeout(150_000);

  const runId = crypto.randomUUID().slice(0, 8);
  const service = createTypedServiceClient();
  const untypedService = createUntypedServiceClient();

  const createdMerchantIds: string[] = [];
  const createdProgramIds: string[] = [];
  const createdMembershipIds: string[] = [];
  const trackedUserIds = new Set<string>();
  const verifiedSessions: VerifiedOtpCookieSession[] = [];

  let merchantSlug = "";
  let reward5Id = "";
  let reward10Id = "";
  let reward15Id = "";

  test.beforeAll(async () => {
    merchantSlug = `kopi-t61-${runId}`;
    const { data: merchant, error: mErr } = await service
      .from("merchants")
      .insert({
        name: `Kopi T61 ${runId}`,
        slug: merchantSlug,
        state: "active",
      })
      .select("id")
      .single();
    if (mErr || !merchant) {
      throw new Error(`Gagal membuat merchant T6.1: ${mErr?.message}`);
    }
    createdMerchantIds.push(merchant.id);

    const { error: oErr } = await service.from("outlets").insert({
      merchant_id: merchant.id,
      name: "Kemang T61",
      timezone: "Asia/Jakarta",
      state: "active",
    });
    if (oErr) {
      throw new Error(`Gagal membuat outlet T6.1: ${oErr.message}`);
    }

    const { data: program, error: pErr } = await service
      .from("programs")
      .insert({
        merchant_id: merchant.id,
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
    if (pErr || !program) {
      throw new Error(`Gagal membuat program T6.1: ${pErr?.message}`);
    }
    createdProgramIds.push(program.id);

    const { data: rewards, error: rErr } = await service
      .from("rewards")
      .insert([
        {
          program_id: program.id,
          name: "Tambah Espresso",
          kind: "upgrade",
          cost: 5,
          discount_idr: null,
          active: true,
        },
        {
          program_id: program.id,
          name: "Es Kopi Susu",
          kind: "product",
          cost: 10,
          discount_idr: null,
          active: true,
        },
        {
          program_id: program.id,
          name: "Kopi dan Roti",
          kind: "product",
          cost: 15,
          discount_idr: null,
          active: true,
        },
      ])
      .select("id, cost");
    if (rErr || !rewards || rewards.length !== 3) {
      throw new Error(`Gagal membuat hadiah T6.1: ${rErr?.message}`);
    }
    for (const r of rewards) {
      if (r.cost === 5) reward5Id = r.id;
      if (r.cost === 10) reward10Id = r.id;
      if (r.cost === 15) reward15Id = r.id;
    }
  });

  test.afterAll(async () => {
    try {
      if (createdMerchantIds.length > 0) {
        const { data: membershipRows } = await untypedService
          .from("memberships")
          .select("id, wallet_id")
          .in("merchant_id", createdMerchantIds);

        for (const row of membershipRows ?? []) {
          if (typeof row.id === "string") {
            createdMembershipIds.push(row.id);
          }
        }

        if (createdMembershipIds.length > 0) {
          await untypedService
            .from("scan_sessions")
            .delete()
            .in("membership_id", createdMembershipIds);
          await untypedService
            .from("memberships")
            .delete()
            .in("id", createdMembershipIds);
        }
      }

      if (createdProgramIds.length > 0) {
        await service.from("rewards").delete().in("program_id", createdProgramIds);
        await service.from("programs").delete().in("id", createdProgramIds);
      }

      if (createdMerchantIds.length > 0) {
        await service.from("outlets").delete().in("merchant_id", createdMerchantIds);
        await service.from("merchants").delete().in("id", createdMerchantIds);
      }

      for (const s of verifiedSessions) {
        await s.cleanup();
      }
      for (const uid of trackedUserIds) {
        await service.auth.admin.deleteUser(uid).catch(() => {});
      }
    } catch {
      // Cleanup best-effort agar hasil tes tetap jelas.
    }
  });

  test("availableFirst, cancelKeepsBalance, and staleCostNeedsConsent", async ({
    browser,
    baseURL,
  }) => {
    const appUrl = baseURL ?? "http://127.0.0.1:3100";
    const customer = await createVerifiedOtpCookieSession(`e2e-t61-ver-${runId}`);
    verifiedSessions.push(customer);
    trackedUserIds.add(customer.userId);

    const { context, page } = await createVerifiedBrowserPage(
      browser,
      customer,
      appUrl,
    );

    try {
      const joinRes = await page.request.post("/api/v1/wallet/cards", {
        headers: {
          "Content-Type": "application/json",
          Origin: appUrl,
          "Idempotency-Key": crypto.randomUUID(),
        },
        data: { slug: merchantSlug },
      });
      expect([200, 201]).toContain(joinRes.status());
      const joinJson = (await joinRes.json()) as { data: { id: string } };
      const cardId = joinJson.data.id;
      createdMembershipIds.push(cardId);

      // Setel saldo kartu ke 12
      const { error: balErr } = await service
        .from("memberships")
        .update({ balance: 12 })
        .eq("id", cardId);
      expect(balErr).toBeNull();

      // 1. availableFirst pada C5 (/wallet/[id]/rewards)
      await page.goto(`/wallet/${cardId}/rewards`);
      await expect(page.getByText(/12 stamp/i)).toBeVisible();
      await expect(page.getByText("Bisa ditukar")).toBeVisible();
      await expect(page.getByText("Kumpulkan lagi")).toBeVisible();
      await expect(page.getByText("Tambah Espresso")).toBeVisible();
      await expect(page.getByText("Es Kopi Susu")).toBeVisible();
      await expect(page.getByText("Kopi dan Roti")).toBeVisible();
      await expect(page.getByText(/Kurang 3 stamp/i)).toBeVisible();

      // Verifikasi urutan menaik: Tambah Espresso (5) sebelum Es Kopi Susu (10)
      const bodyText = await page.locator("main").innerText();
      expect(bodyText.indexOf("Tambah Espresso")).toBeLessThan(
        bodyText.indexOf("Es Kopi Susu"),
      );
      expect(bodyText.indexOf("Es Kopi Susu")).toBeLessThan(
        bodyText.indexOf("Kopi dan Roti"),
      );

      // 2. Buka C6 untuk Es Kopi Susu (10 stamp) -> Buat QR -> Batalkan di C3 -> saldo tetap 12
      await page
        .locator(`a[href="/wallet/${cardId}/rewards/${reward10Id}"]`)
        .first()
        .click();
      await expect(page).toHaveURL(
        new RegExp(`/wallet/${cardId}/rewards/${reward10Id}`),
      );
      await expect(page.getByText(/Tukar Es Kopi Susu/i)).toBeVisible();
      await expect(
        page.getByText(/Saldo dipotong saat kasir mengonfirmasi penukaran/i),
      ).toBeVisible();

      await page.getByRole("button", { name: "Buat QR penukaran" }).click();
      await expect(page).toHaveURL(
        new RegExp(`/wallet/${cardId}/qr.*purpose=redeem`),
        { timeout: 15_000 },
      );
      await expect(page.getByText(/Tukar Es Kopi Susu/i)).toBeVisible();

      // Batalkan QR penukaran -> saldo harus tetap 12
      await page.getByRole("button", { name: "Batalkan" }).click();
      await expect(page.getByText(/dibatalkan/i)).toBeVisible({
        timeout: 10_000,
      });

      const { data: balAfterCancel } = await service
        .from("memberships")
        .select("balance")
        .eq("id", cardId)
        .single();
      expect(balAfterCancel?.balance).toBe(12);

      // 3. staleCostNeedsConsent: buka C6 saat biaya 5 (v1), ubah biaya di DB jadi 7 (v2) sebelum klik Buat QR penukaran
      await page.goto(`/wallet/${cardId}/rewards/${reward5Id}`);
      await expect(page.getByText(/Tukar Tambah Espresso/i)).toBeVisible();
      await expect(page.getByText(/5 stamp/i)).toBeVisible();

      const { error: updateErr } = await service
        .from("rewards")
        .update({ cost: 7, version: 2 })
        .eq("id", reward5Id);
      expect(updateErr).toBeNull();

      await page.getByRole("button", { name: "Buat QR penukaran" }).click();

      // Harus menolak versi lama (409 REWARD_CHANGED), menampilkan harga terbaru 7 stamp, dan meminta persetujuan ulang
      await expect(page.getByText(/7 stamp/i)).toBeVisible({ timeout: 10_000 });
      await expect(page).toHaveURL(
        new RegExp(`/wallet/${cardId}/rewards/${reward5Id}`),
      );

      // Persetujuan ulang berhasil membuat QR penukaran dengan biaya snapshotted 7
      await page.getByRole("button", { name: "Buat QR penukaran" }).click();
      await expect(page).toHaveURL(
        new RegExp(`/wallet/${cardId}/qr.*purpose=redeem`),
        { timeout: 15_000 },
      );
    } finally {
      await context.close();
    }
  });

  test("guestMustVerify: guest tapping reward is sent to /account?next=... and cannot mint redeem QR", async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      const { cardId, userId } = await joinCardAsGuest(page, merchantSlug);
      createdMembershipIds.push(cardId);
      trackedUserIds.add(userId);

      // Setel saldo tamu 12 agar hadiah tampak terjangkau
      const { error: balErr } = await service
        .from("memberships")
        .update({ balance: 12 })
        .eq("id", cardId);
      expect(balErr).toBeNull();

      // Tamu dilarang membuat QR redeem lewat API langsung
      const apiRes = await page.request.post("/api/v1/scan-sessions", {
        headers: {
          "Content-Type": "application/json",
          Origin: new URL(page.url()).origin,
          "Idempotency-Key": crypto.randomUUID(),
        },
        data: {
          membership_id: cardId,
          purpose: "redeem",
          reward_id: reward10Id,
          reward_version: 1,
        },
      });
      expect(apiRes.status()).toBe(403);
      const apiJson = (await apiRes.json()) as { error: { code: string } };
      expect(apiJson.error.code).toBe("VERIFICATION_REQUIRED");

      // Di C5, tamu yang mengetuk hadiah diarahkan ke /account?next=/wallet/<id>/rewards/<reward>
      await page.goto(`/wallet/${cardId}/rewards`);
      await expect(page.getByText("Es Kopi Susu")).toBeVisible();
      await page.getByText("Es Kopi Susu").first().click();

      await expect(page).toHaveURL(
        new RegExp(`/account\\?next=.*wallet.*${cardId}.*rewards.*${reward10Id}`),
        { timeout: 10_000 },
      );
    } finally {
      await context.close();
    }
  });
});
