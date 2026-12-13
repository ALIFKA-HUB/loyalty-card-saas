import crypto from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { MERGE_TARGET_COOKIE_NAME } from "@/shared/supabase/browser";
import type { Database } from "@/shared/supabase/database.types";
import {
  createVerifiedPasswordCookieSession,
  loadTestEnv,
  parseCookieHeaderForPlaywright,
  twoScreenFixture,
} from "../fixtures/identities";

function createServiceClient(): SupabaseClient<Database> {
  loadTestEnv();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Tes E2E membutuhkan NEXT_PUBLIC_SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY.",
    );
  }
  return createClient<Database>(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function joinAsGuestAndReadQr(
  page: Page,
  slug: string,
): Promise<{ cardId: string; userId: string | null; backupCode: string }> {
  await page.goto(`/join/${slug}`);
  const joinBtn = page.getByRole("button", { name: "Ambil kartu" });
  const rateLimitAlert = page
    .getByRole("alert")
    .filter({ hasText: /Tidak dapat memulai sesi tamu|Terlalu banyak/i });
  const qrUrlPattern = /\/wallet\/([0-9a-f-]+)\/qr/;

  await expect(joinBtn).toBeVisible({ timeout: 15_000 });
  const retryDelaysMs = [35_000, 55_000];
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    await joinBtn.click();
    const outcome = await Promise.race([
      page.waitForURL(qrUrlPattern, { timeout: 12_000 }).then(() => "ok" as const),
      rateLimitAlert
        .waitFor({ state: "visible", timeout: 12_000 })
        .then(() => "limited" as const),
    ]).catch(() => "timeout" as const);
    if (outcome === "ok") break;
    const delay = retryDelaysMs[attempt];
    if (delay === undefined) break;
    if (outcome === "limited" || (await rateLimitAlert.isVisible().catch(() => false))) {
      await page.waitForTimeout(delay);
    }
  }

  await expect(page).toHaveURL(qrUrlPattern, { timeout: 15_000 });
  const cardId = qrUrlPattern.exec(page.url())?.[1];
  if (!cardId) {
    throw new Error(`URL kartu tidak valid: ${page.url()}`);
  }

  const sessionRes = await page.request.get("/api/v1/session");
  const sessionJson = sessionRes.ok()
    ? ((await sessionRes.json()) as { data: { actor: { user_id: string } } })
    : null;

  const qrImg = page.locator("img[alt*='QR' i]");
  await expect(qrImg).toBeVisible({ timeout: 15_000 });
  const backupCode = await readBackupCodeFromQrPage(page);

  return {
    cardId,
    userId: sessionJson?.data.actor.user_id ?? null,
    backupCode,
  };
}

async function readBackupCodeFromQrPage(page: Page): Promise<string> {
  await expect(page.locator("img[alt*='QR' i]")).toBeVisible({
    timeout: 15_000,
  });
  const mainText = await page.locator("main").innerText();
  const match = /\b(\d{4}\s\d{4})\b/.exec(mainText);
  if (!match?.[1]) {
    throw new Error("Kode cadangan 8 digit tidak ditemukan di layar QR.");
  }
  return match[1];
}

async function claimBackupCodeOnCashier(
  cashierPage: Page,
  backupCode: string,
): Promise<{ status: number; scanId: string | null }> {
  await cashierPage.goto("/cashier");
  const startCameraBtn = cashierPage.getByRole("button", {
    name: /Mulai kamera/i,
  });
  await expect(startCameraBtn).toBeVisible({ timeout: 15_000 });
  await startCameraBtn.click();

  const codeInput = cashierPage.getByLabel(/Kode cadangan/i);
  await expect(codeInput).toBeVisible({ timeout: 10_000 });
  await codeInput.fill(backupCode);

  const claimBtn = cashierPage.getByRole("button", { name: /Klaim kode/i });
  const [claimRes] = await Promise.all([
    cashierPage.waitForResponse(
      (res) =>
        res.url().includes("/api/v1/scan-sessions/claim") &&
        res.request().method() === "POST",
    ),
    claimBtn.click(),
  ]);

  let scanId: string | null = null;
  if (claimRes.status() === 200) {
    await expect(cashierPage).toHaveURL(/\/cashier\/([0-9a-f-]+)/, {
      timeout: 15_000,
    });
    scanId = /\/cashier\/([0-9a-f-]+)/.exec(cashierPage.url())?.[1] ?? null;
  }

  return { status: claimRes.status(), scanId };
}

async function fillCashierCheckoutAndSubmit(
  cashierPage: Page,
  receipt: string,
  itemsCount?: number,
): Promise<void> {
  const receiptInput = cashierPage.getByLabel("Nomor struk");
  await expect(receiptInput).toBeVisible({ timeout: 15_000 });
  await receiptInput.fill(receipt);
  await expect(receiptInput).toHaveValue(receipt);

  if (itemsCount !== undefined) {
    const itemsInput = cashierPage.getByLabel("Jumlah item berbayar");
    await expect(itemsInput).toBeVisible();
    await itemsInput.fill(String(itemsCount));
    await expect(itemsInput).toHaveValue(String(itemsCount));
  }

  const submitBtn = cashierPage.getByRole("button", {
    name: "Konfirmasi transaksi",
  });
  await submitBtn.click();
  if ((await receiptInput.inputValue()) !== receipt) {
    await receiptInput.fill(receipt);
    await submitBtn.click();
  }
}

test.describe("T9.1 dual-context customer & cashier regression flows", () => {
  test.setTimeout(180_000);
  const service = createServiceClient();

  test("guestToRedemption: tamu gabung, kumpulkan stamp, verifikasi & gabung akun, lalu tukar hadiah", async ({
    browser,
    baseURL,
  }) => {
    const appUrl = baseURL ?? "http://127.0.0.1:3100";
    const fx = await twoScreenFixture({
      browser,
      baseUrl: appUrl,
      rewardCost: 2,
    });
    const suffix = crypto.randomUUID().slice(0, 6).toUpperCase();
    const targetSession = await createVerifiedPasswordCookieSession(
      `e2e-t91-target-${suffix}`,
      MERGE_TARGET_COOKIE_NAME,
    );
    fx.trackUserId(targetSession.userId);

    try {
      // 1. Tamu bergabung via /join/[slug] -> QR C3
      const guestJoin = await joinAsGuestAndReadQr(
        fx.customerPage,
        fx.merchantSlug,
      );
      if (guestJoin.userId) fx.trackUserId(guestJoin.userId);

      // 2. Kasir klaim kode cadangan & catat 2 stamp
      const earnClaim = await claimBackupCodeOnCashier(
        fx.cashierPage,
        guestJoin.backupCode,
      );
      expect(earnClaim.status).toBe(200);
      expect(earnClaim.scanId).toBeTruthy();

      await fillCashierCheckoutAndSubmit(
        fx.cashierPage,
        `T91-E-${suffix}`,
        2,
      );

      await expect(fx.cashierPage).toHaveURL(
        new RegExp(`/cashier/${earnClaim.scanId}/done`),
        { timeout: 15_000 },
      );
      await expect(fx.customerPage).toHaveURL(
        new RegExp(`/wallet/${guestJoin.cardId}/result/${earnClaim.scanId}`),
        { timeout: 15_000 },
      );
      await expect(fx.customerPage.getByText(/2 stamp/i).first()).toBeVisible();

      // 3. Tamu membuka /account, membuat merge intent, lalu menggabungkan kartu ke akun terverifikasi
      await fx.customerPage.goto("/account");
      await expect(
        fx.customerPage.getByRole("heading", { level: 1 }),
      ).toBeVisible();

      const intentRes = await fx.customerPage.request.post(
        "/api/v1/wallet/merge-intents",
        {
          headers: {
            "Content-Type": "application/json",
            Origin: appUrl,
            "Idempotency-Key": crypto.randomUUID(),
          },
          data: {},
        },
      );
      expect(intentRes.status()).toBe(201);
      const intentJson = (await intentRes.json()) as {
        data: { id: string };
      };

      await fx.customerContext.addCookies(
        parseCookieHeaderForPlaywright(targetSession.cookieHeader, appUrl),
      );
      await fx.customerPage.goto(
        `/account/merge?intent=${encodeURIComponent(intentJson.data.id)}`,
      );
      await expect(fx.customerPage.getByText(/2 stamp/i).first()).toBeVisible({
        timeout: 15_000,
      });

      await fx.customerPage
        .getByRole("button", { name: "Gabungkan kartu" })
        .click();
      await expect(fx.customerPage).toHaveURL(/\/wallet$/, {
        timeout: 20_000,
      });

      // 4. Pelanggan terverifikasi membuka kartu gabungannya -> /wallet/[id]/rewards -> tukar hadiah
      const cardLink = fx.customerPage.getByRole("link", {
        name: `Tampilkan QR ${fx.merchantName}`,
      });
      await expect(cardLink).toBeVisible({ timeout: 15_000 });
      const href = (await cardLink.getAttribute("href")) ?? "";
      const mergedCardId = /\/wallet\/([0-9a-f-]+)\/qr/.exec(href)?.[1];
      if (!mergedCardId) {
        throw new Error(`Href kartu gabungan tidak valid: ${href}`);
      }

      await fx.customerPage.goto(`/wallet/${mergedCardId}/rewards`);
      await fx.customerPage
        .locator(`a[href="/wallet/${mergedCardId}/rewards/${fx.rewardId}"]`)
        .first()
        .click();
      await fx.customerPage
        .getByRole("button", { name: "Buat QR penukaran" })
        .click();

      await expect(fx.customerPage).toHaveURL(
        new RegExp(`/wallet/${mergedCardId}/qr.*purpose=redeem`),
        { timeout: 15_000 },
      );
      const redeemCode = await readBackupCodeFromQrPage(fx.customerPage);

      const redeemClaim = await claimBackupCodeOnCashier(
        fx.cashierPage,
        redeemCode,
      );
      expect(redeemClaim.status).toBe(200);
      expect(redeemClaim.scanId).toBeTruthy();

      await fillCashierCheckoutAndSubmit(fx.cashierPage, `T91-R-${suffix}`);

      await expect(fx.cashierPage).toHaveURL(
        new RegExp(`/cashier/${redeemClaim.scanId}/done`),
        { timeout: 15_000 },
      );
      await expect(fx.customerPage).toHaveURL(
        new RegExp(`/wallet/${mergedCardId}/result/${redeemClaim.scanId}`),
        { timeout: 15_000 },
      );
      await expect(fx.customerPage.getByText(/0 stamp/i).first()).toBeVisible();
    } finally {
      await targetSession.cleanup();
      await fx.cleanup();
    }
  });

  test("networkDropAfterCommit: putus respons setelah commit server tetap aman lewat Cek status tanpa saldo ganda", async ({
    browser,
    baseURL,
  }) => {
    const appUrl = baseURL ?? "http://127.0.0.1:3100";
    const fx = await twoScreenFixture({
      browser,
      baseUrl: appUrl,
      customerMode: "verified",
    });
    const suffix = crypto.randomUUID().slice(0, 6).toUpperCase();

    try {
      const guestJoin = await joinAsGuestAndReadQr(
        fx.customerPage,
        fx.merchantSlug,
      );
      if (guestJoin.userId) fx.trackUserId(guestJoin.userId);

      const claim = await claimBackupCodeOnCashier(
        fx.cashierPage,
        guestJoin.backupCode,
      );
      expect(claim.status).toBe(200);

      let postAttempts = 0;
      await fx.cashierPage.route("**/api/v1/transactions", async (route) => {
        if (route.request().method() !== "POST") {
          await route.continue();
          return;
        }
        postAttempts += 1;
        // Jalankan commit nyata ke server lalu putuskan respons agar UI mengalami STATUS_UNKNOWN
        const upstreamRes = await route.fetch();
        expect(upstreamRes.status()).toBe(201);
        await route.abort("failed");
      });

      await fillCashierCheckoutAndSubmit(
        fx.cashierPage,
        `T91-DROP-${suffix}`,
        3,
      );

      const checkStatusBtn = fx.cashierPage.getByRole("button", {
        name: "Cek status",
      });
      await expect(checkStatusBtn).toBeVisible({ timeout: 15_000 });
      await checkStatusBtn.click();

      await expect(fx.cashierPage).toHaveURL(
        new RegExp(`/cashier/${claim.scanId}/done`),
        { timeout: 15_000 },
      );
      expect(postAttempts).toBe(1);

      const { data: membershipRow, error: mbErr } = await service
        .from("memberships")
        .select("balance")
        .eq("id", guestJoin.cardId)
        .single();
      expect(mbErr).toBeNull();
      expect(membershipRow?.balance).toBe(3);
    } finally {
      await fx.cleanup();
    }
  });

  test("realtimeLostPolling: blokir Realtime WebSocket tetap mengarahkan layar pelanggan lewat fallback polling", async ({
    browser,
    baseURL,
  }) => {
    const appUrl = baseURL ?? "http://127.0.0.1:3100";
    const fx = await twoScreenFixture({
      browser,
      baseUrl: appUrl,
      customerMode: "verified",
      blockCustomerRealtime: true,
    });
    const suffix = crypto.randomUUID().slice(0, 6).toUpperCase();

    try {
      const guestJoin = await joinAsGuestAndReadQr(
        fx.customerPage,
        fx.merchantSlug,
      );
      if (guestJoin.userId) fx.trackUserId(guestJoin.userId);

      const claim = await claimBackupCodeOnCashier(
        fx.cashierPage,
        guestJoin.backupCode,
      );
      expect(claim.status).toBe(200);

      // Polling 3 detik di WalletQrView memperbarui status menjadi claimed tanpa WebSocket
      await expect(
        fx.customerPage.getByText(/Kasir sedang memeriksa struk/i),
      ).toBeVisible({ timeout: 15_000 });

      await fillCashierCheckoutAndSubmit(
        fx.cashierPage,
        `T91-POLL-${suffix}`,
        2,
      );

      await expect(fx.customerPage).toHaveURL(
        new RegExp(`/wallet/${guestJoin.cardId}/result/${claim.scanId}`),
        { timeout: 15_000 },
      );
      await expect(fx.customerPage.getByText(/2 stamp/i).first()).toBeVisible();
    } finally {
      await fx.cleanup();
    }
  });

  test("repeatedSignalOnce: muat ulang layar hasil tidak mengulang animasi kartu", async ({
    browser,
    baseURL,
  }) => {
    const appUrl = baseURL ?? "http://127.0.0.1:3100";
    const fx = await twoScreenFixture({
      browser,
      baseUrl: appUrl,
      customerMode: "verified",
    });
    const suffix = crypto.randomUUID().slice(0, 6).toUpperCase();

    try {
      const guestJoin = await joinAsGuestAndReadQr(
        fx.customerPage,
        fx.merchantSlug,
      );
      if (guestJoin.userId) fx.trackUserId(guestJoin.userId);

      const claim = await claimBackupCodeOnCashier(
        fx.cashierPage,
        guestJoin.backupCode,
      );
      expect(claim.status).toBe(200);

      await fillCashierCheckoutAndSubmit(
        fx.cashierPage,
        `T91-ANIM-${suffix}`,
        1,
      );

      await expect(fx.customerPage).toHaveURL(
        new RegExp(`/wallet/${guestJoin.cardId}/result/${claim.scanId}`),
        { timeout: 15_000 },
      );

      const resultCard = fx.customerPage.getByTestId("result-card");
      await expect(resultCard).toBeVisible({ timeout: 15_000 });
      await expect(resultCard).toHaveAttribute("data-animated", "true");

      await fx.customerPage.reload();
      await expect(resultCard).toBeVisible({ timeout: 15_000 });
      await expect(resultCard).toHaveAttribute("data-animated", "false");
      await expect(fx.customerPage.getByText(/1 stamp/i).first()).toBeVisible();
    } finally {
      await fx.cleanup();
    }
  });

  test("anonymousIsolation: konteks anonim terpisah tidak dapat membaca kartu atau menerbitkan scan milik pelanggan pertama", async ({
    browser,
    baseURL,
  }) => {
    const appUrl = baseURL ?? "http://127.0.0.1:3100";
    const fx = await twoScreenFixture({
      browser,
      baseUrl: appUrl,
      customerMode: "verified",
    });
    const secondContext = await browser.newContext();
    const secondPage = await secondContext.newPage();

    try {
      const guestJoin = await joinAsGuestAndReadQr(
        fx.customerPage,
        fx.merchantSlug,
      );
      if (guestJoin.userId) fx.trackUserId(guestJoin.userId);

      // Mulai sesi anonim terpisah pada konteks kedua dengan mengunjungi halaman dompet kosong
      await secondPage.goto(`/wallet/${guestJoin.cardId}/qr`);
      await expect(secondPage.getByText(fx.merchantName)).toHaveCount(0);
      await expect(
        secondPage.getByRole("link", { name: /Kembali ke dompet/i }),
      ).toBeVisible({ timeout: 15_000 });

      const readRes = await secondPage.request.get(
        `/api/v1/wallet/cards/${guestJoin.cardId}`,
      );
      expect([401, 404]).toContain(readRes.status());
      const readBody = await readRes.text();
      expect(readBody).not.toContain(fx.merchantName);

      const issueRes = await secondPage.request.post("/api/v1/scan-sessions", {
        headers: {
          "Content-Type": "application/json",
          Origin: appUrl,
          "Idempotency-Key": crypto.randomUUID(),
        },
        data: {
          membership_id: guestJoin.cardId,
          purpose: "earn",
        },
      });
      expect([401, 403, 404]).toContain(issueRes.status());
    } finally {
      await secondContext.close();
      await fx.cleanup();
    }
  });

  test("closedOutletNoWrite: outlet yang dihentikan tidak dapat mengklaim atau mencatat transaksi baru", async ({
    browser,
    baseURL,
  }) => {
    const appUrl = baseURL ?? "http://127.0.0.1:3100";
    const fx = await twoScreenFixture({
      browser,
      baseUrl: appUrl,
      customerMode: "verified",
    });

    try {
      const guestJoin = await joinAsGuestAndReadQr(
        fx.customerPage,
        fx.merchantSlug,
      );
      if (guestJoin.userId) fx.trackUserId(guestJoin.userId);

      // Kasir membuka /cashier sebelum outlet dihentikan (simulasi tab kasir terbuka saat outlet ditutup)
      await fx.cashierPage.goto("/cashier");
      const startCameraBtn = fx.cashierPage.getByRole("button", {
        name: /Mulai kamera/i,
      });
      await expect(startCameraBtn).toBeVisible({ timeout: 15_000 });
      await startCameraBtn.click();

      const codeInput = fx.cashierPage.getByLabel(/Kode cadangan/i);
      await expect(codeInput).toBeVisible({ timeout: 10_000 });

      const { error: stopErr } = await service
        .from("outlets")
        .update({ state: "stopped" })
        .eq("id", fx.outletId);
      expect(stopErr).toBeNull();

      await codeInput.fill(guestJoin.backupCode);
      const claimBtn = fx.cashierPage.getByRole("button", {
        name: /Klaim kode/i,
      });
      const [claimRes] = await Promise.all([
        fx.cashierPage.waitForResponse(
          (res) =>
            res.url().includes("/api/v1/scan-sessions/claim") &&
            res.request().method() === "POST",
        ),
        claimBtn.click(),
      ]);
      expect(claimRes.status()).toBe(409);
      await expect(fx.cashierPage).toHaveURL(/\/cashier$/);
      await expect(fx.cashierPage.getByRole("alert").first()).toBeVisible();

      // Setelah muat ulang, kasir dengan outlet stopped tidak melihat tombol pemindai aktif
      await fx.cashierPage.reload();
      await expect(
        fx.cashierPage.getByRole("button", { name: /Mulai kamera/i }),
      ).toHaveCount(0);

      const { data: mbRow } = await service
        .from("memberships")
        .select("balance")
        .eq("id", guestJoin.cardId)
        .single();
      expect(mbRow?.balance).toBe(0);

      const { count: txCount } = await service
        .from("transactions")
        .select("id", { count: "exact", head: true })
        .eq("membership_id", guestJoin.cardId);
      expect(txCount).toBe(0);
    } finally {
      await fx.cleanup();
    }
  });
});
