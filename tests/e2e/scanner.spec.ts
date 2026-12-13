import crypto from "node:crypto";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/supabase/database.types";
import {
  createVerifiedOtpCookieSession,
  loadTestEnv,
  type VerifiedOtpCookieSession,
} from "../fixtures/identities";

interface SessionActorResponse {
  data: {
    actor: {
      user_id: string;
    };
  };
}

function readE2eSupabaseConfig(): { url: string; serviceRoleKey: string } {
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
  const { url, serviceRoleKey } = readE2eSupabaseConfig();
  return createClient<Database>(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function createUntypedServiceClient() {
  const { url, serviceRoleKey } = readE2eSupabaseConfig();
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function sha256ByteaHex(value: string): string {
  const digest = crypto.createHash("sha256").update(value, "utf8").digest("hex");
  return `\\x${digest}`;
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

async function captureUserId(page: Page): Promise<string | null> {
  const res = await page.request.get("/api/v1/session");
  if (!res.ok()) {
    return null;
  }
  const json = (await res.json()) as SessionActorResponse;
  return json.data.actor.user_id;
}

async function clickJoinAndWaitForQr(page: Page): Promise<string> {
  const joinButton = page.getByRole("button", { name: "Ambil kartu" });
  const rateLimitAlert = page
    .getByRole("alert")
    .filter({ hasText: /Tidak dapat memulai sesi tamu|Terlalu banyak/i });
  const qrUrlPattern = /\/wallet\/([0-9a-f-]+)\/qr/;

  await expect(joinButton).toBeVisible();
  const retryDelaysMs = [35_000, 55_000];

  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    await joinButton.click();

    const outcome = await Promise.race([
      page
        .waitForURL(qrUrlPattern, { timeout: 12_000 })
        .then(() => "navigated" as const),
      rateLimitAlert
        .waitFor({ state: "visible", timeout: 12_000 })
        .then(() => "rate_limited" as const),
    ]).catch(() => "timeout" as const);

    if (outcome === "navigated") {
      break;
    }

    const delayMs = retryDelaysMs[attempt];
    if (delayMs === undefined) {
      break;
    }

    if (
      outcome === "rate_limited" ||
      (await rateLimitAlert.isVisible().catch(() => false))
    ) {
      await page.waitForTimeout(delayMs);
    }
  }

  await expect(page).toHaveURL(qrUrlPattern, { timeout: 15_000 });
  const match = qrUrlPattern.exec(page.url());
  const cardId = match?.[1];
  if (!cardId) {
    throw new Error(`URL kartu tidak valid setelah Ambil kartu: ${page.url()}`);
  }
  return cardId;
}

async function createDeniedCameraCashierContext(
  browser: Browser,
  session: VerifiedOtpCookieSession,
  appUrl: string,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  await context.addCookies(
    parseCookieHeaderForPlaywright(session.cookieHeader, appUrl),
  );
  const page = await context.newPage();

  // Simulasikan penolakan izin kamera pada getUserMedia & Permissions API (lintas Chromium/WebKit)
  await page.addInitScript(() => {
    const mediaDevicesMock = {
      getUserMedia: async () => {
        throw new DOMException("Permission denied", "NotAllowedError");
      },
      enumerateDevices: async () => [],
    };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: mediaDevicesMock,
    });
    if (navigator.permissions && typeof navigator.permissions.query === "function") {
      const originalQuery = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = async (desc: PermissionDescriptor) => {
        if (desc.name === ("camera" as PermissionName)) {
          return {
            state: "denied",
            name: "camera",
            onchange: null,
            addEventListener: () => {},
            removeEventListener: () => {},
            dispatchEvent: () => false,
          } as unknown as PermissionStatus;
        }
        return originalQuery(desc);
      };
    }
  });

  return { context, page };
}

test.describe("T5.1 dual-context customer QR and cashier camera/fallback scanner", () => {
  test.setTimeout(150_000);

  const runId = crypto.randomUUID().slice(0, 8);
  const service = createTypedServiceClient();
  const untypedService = createUntypedServiceClient();

  const createdMerchantIds: string[] = [];
  const createdOutletIds: string[] = [];
  const createdProgramIds: string[] = [];
  const createdMembershipIds: string[] = [];
  const trackedUserIds = new Set<string>();
  const cashierSessions: VerifiedOtpCookieSession[] = [];

  let merchantName = "";
  let merchantSlug = "";
  let outletKemangId = "";
  let outletCipeteId = "";
  let cashierA!: VerifiedOtpCookieSession;
  let cashierB!: VerifiedOtpCookieSession;

  test.beforeAll(async () => {
    merchantName = `Kopi Sela QR ${runId}`;
    merchantSlug = `kopi-qr-e2e-${runId}`;

    const { data: merchant, error: mErr } = await service
      .from("merchants")
      .insert({
        name: merchantName,
        slug: merchantSlug,
        state: "active",
      })
      .select("id")
      .single();
    if (mErr || !merchant) {
      throw new Error(`Gagal membuat merchant E2E: ${mErr?.message}`);
    }
    createdMerchantIds.push(merchant.id);

    const { data: outlets, error: oErr } = await service
      .from("outlets")
      .insert([
        {
          merchant_id: merchant.id,
          name: "Kemang",
          timezone: "Asia/Jakarta",
          state: "active",
        },
        {
          merchant_id: merchant.id,
          name: "Cipete",
          timezone: "Asia/Jakarta",
          state: "active",
        },
      ])
      .select("id, name");
    if (oErr || !outlets || outlets.length !== 2) {
      throw new Error(`Gagal membuat outlet E2E: ${oErr?.message}`);
    }
    for (const o of outlets) {
      createdOutletIds.push(o.id);
      if (o.name === "Kemang") outletKemangId = o.id;
      if (o.name === "Cipete") outletCipeteId = o.id;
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
      throw new Error(`Gagal membuat program E2E: ${pErr?.message}`);
    }
    createdProgramIds.push(program.id);

    const { error: rErr } = await service.from("rewards").insert({
      program_id: program.id,
      name: "Es Kopi Susu",
      kind: "product",
      cost: 10,
      discount_idr: null,
      active: true,
    });
    if (rErr) {
      throw new Error(`Gagal membuat hadiah E2E: ${rErr.message}`);
    }

    cashierA = await createVerifiedOtpCookieSession(`e2e-kasir-a-${runId}`);
    cashierB = await createVerifiedOtpCookieSession(`e2e-kasir-b-${runId}`);
    cashierSessions.push(cashierA, cashierB);
    trackedUserIds.add(cashierA.userId);
    trackedUserIds.add(cashierB.userId);

    const { error: sErr } = await service.from("staff").insert([
      {
        user_id: cashierA.userId,
        merchant_id: merchant.id,
        outlet_id: outletKemangId,
        role: "cashier",
        active: true,
      },
      {
        user_id: cashierB.userId,
        merchant_id: merchant.id,
        outlet_id: outletCipeteId,
        role: "cashier",
        active: true,
      },
    ]);
    if (sErr) {
      throw new Error(`Gagal membuat staf kasir E2E: ${sErr.message}`);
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

        const walletIds = Array.from(
          new Set(
            (membershipRows ?? [])
              .map((row: { wallet_id?: string }) => row.wallet_id)
              .filter((id): id is string => typeof id === "string"),
          ),
        );

        if (walletIds.length > 0) {
          const { data: walletRows } = await service
            .from("wallets")
            .select("user_id")
            .in("id", walletIds);

          for (const row of walletRows ?? []) {
            trackedUserIds.add(row.user_id);
          }
        }
      }

      const userIds = Array.from(trackedUserIds);

      // Hapus scan_sessions sebelum memberships
      if (createdMerchantIds.length > 0) {
        await untypedService
          .from("scan_sessions")
          .delete()
          .in("merchant_id", createdMerchantIds);
      }

      const scopeHashes = [
        ...createdMembershipIds.map((id) => sha256ByteaHex(`card:${id}`)),
        ...userIds.map((id) => sha256ByteaHex(`cashier:${id}`)),
        ...createdOutletIds.map((id) => sha256ByteaHex(`outlet:${id}`)),
      ];
      if (scopeHashes.length > 0) {
        await untypedService
          .from("rate_buckets")
          .delete()
          .in("scope_hash", scopeHashes);
      }

      if (createdMerchantIds.length > 0) {
        await service
          .from("audit_events")
          .delete()
          .in("merchant_id", createdMerchantIds);
      }
      if (userIds.length > 0) {
        await service.from("audit_events").delete().in("actor_id", userIds);
        await service.from("idempotency_keys").delete().in("actor_id", userIds);
      }

      if (createdMerchantIds.length > 0) {
        await untypedService
          .from("memberships")
          .delete()
          .in("merchant_id", createdMerchantIds);
        await service
          .from("staff")
          .delete()
          .in("merchant_id", createdMerchantIds);
      }

      if (userIds.length > 0) {
        await service.from("wallets").delete().in("user_id", userIds);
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

      for (const s of cashierSessions) {
        await s.cleanup();
      }
      for (const userId of userIds) {
        await service.auth.admin.deleteUser(userId);
      }
    } catch {
      // Cleanup best-effort agar hasil tes tidak tertutup.
    }
  });

  test("customer C3 QR + cashier K1 denied camera fallback + live claimed status + second cashier rejected", async ({
    browser,
    baseURL,
  }) => {
    const appUrl = baseURL ?? "http://127.0.0.1:3100";

    // Konteks 1: Pelanggan tamu mengambil kartu dan membuka C3 (/wallet/[id]/qr)
    const customerContext = await browser.newContext();
    const customerPage = await customerContext.newPage();

    // Konteks 2 & 3: Kasir A & Kasir B dengan kamera ditolak
    const { context: cashierAContext, page: cashierAPage } =
      await createDeniedCameraCashierContext(browser, cashierA, appUrl);
    const { context: cashierBContext, page: cashierBPage } =
      await createDeniedCameraCashierContext(browser, cashierB, appUrl);

    try {
      await customerPage.goto(`/join/${merchantSlug}`);
      await expect(
        customerPage.getByRole("heading", { name: merchantName }),
      ).toBeVisible();

      const cardId = await clickJoinAndWaitForQr(customerPage);
      createdMembershipIds.push(cardId);

      const guestUserId = await captureUserId(customerPage);
      if (guestUserId) {
        trackedUserIds.add(guestUserId);
      }

      // C3 menampilkan gambar QR nyata dan kode cadangan 8 digit (4+4)
      const qrImg = customerPage.locator("img[alt*='QR' i]");
      await expect(qrImg).toBeVisible({ timeout: 15_000 });
      const qrLoaded = await qrImg.evaluate(
        (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0,
      );
      expect(qrLoaded).toBe(true);

      const mainText = await customerPage.locator("main").innerText();
      const codeMatch = /\b(\d{4}\s\d{4})\b/.exec(mainText);
      expect(codeMatch).not.toBeNull();
      const backupCode = codeMatch?.[1] ?? "";
      expect(backupCode).toMatch(/^\d{4}\s\d{4}$/);

      // Kasir A membuka /cashier (K1) dengan izin kamera ditolak
      await cashierAPage.goto("/cashier");
      const startCameraBtn = cashierAPage.getByRole("button", {
        name: /Mulai kamera/i,
      });
      await expect(startCameraBtn).toBeVisible();
      await startCameraBtn.click();

      // Petunjuk izin kamera tampil dan input kode cadangan 8 digit siap diakses
      await expect(
        cashierAPage.getByText(/izin|kamera|pengaturan situs/i).first(),
      ).toBeVisible({ timeout: 10_000 });

      const codeInput = cashierAPage.getByLabel(/Kode cadangan/i);
      await expect(codeInput).toBeVisible();
      await codeInput.fill(backupCode);

      const claimBtn = cashierAPage.getByRole("button", { name: /Klaim kode/i });
      await expect(claimBtn).toBeVisible();

      const [claimRes] = await Promise.all([
        cashierAPage.waitForResponse(
          (res) =>
            res.url().includes("/api/v1/scan-sessions/claim") &&
            res.request().method() === "POST",
        ),
        claimBtn.click(),
      ]);
      expect(claimRes.status()).toBe(200);

      // Kasir A diarahkan ke /cashier/[scan]
      await expect(cashierAPage).toHaveURL(/\/cashier\/[0-9a-f-]+/, {
        timeout: 15_000,
      });

      // Secara bersamaan, C3 pelanggan menyembunyikan QR & kode lalu menampilkan status diklaim
      await expect(
        customerPage.getByText(/Kasir sedang memeriksa struk/i),
      ).toBeVisible({ timeout: 15_000 });
      await expect(customerPage.locator("img[alt*='QR' i]")).toHaveCount(0);
      const claimedMainText = await customerPage.locator("main").innerText();
      expect(claimedMainText).not.toContain(backupCode);

      // Saldo kartu tetap tidak berubah (0) setelah klaim
      const { data: membershipRow, error: mbErr } = await service
        .from("memberships")
        .select("balance")
        .eq("id", cardId)
        .single();
      expect(mbErr).toBeNull();
      expect(membershipRow?.balance).toBe(0);

      // Kasir B mencoba mengklaim kode cadangan yang sama -> ditolak 409 SCAN_USED dan tetap di /cashier
      await cashierBPage.goto("/cashier");
      const startCamB = cashierBPage.getByRole("button", {
        name: /Mulai kamera/i,
      });
      await expect(startCamB).toBeVisible();
      await startCamB.click();

      const codeInputB = cashierBPage.getByLabel(/Kode cadangan/i);
      await expect(codeInputB).toBeVisible();
      await codeInputB.fill(backupCode);

      const claimBtnB = cashierBPage.getByRole("button", {
        name: /Klaim kode/i,
      });
      const [secondClaimRes] = await Promise.all([
        cashierBPage.waitForResponse(
          (res) =>
            res.url().includes("/api/v1/scan-sessions/claim") &&
            res.request().method() === "POST",
        ),
        claimBtnB.click(),
      ]);
      expect(secondClaimRes.status()).toBe(409);
      const secondClaimBody = (await secondClaimRes.json()) as {
        error?: { code?: string };
      };
      expect(secondClaimBody.error?.code).toBe("SCAN_USED");
      await expect(cashierBPage).toHaveURL(/\/cashier(?:\?.*)?$/);
      await expect(cashierBPage.locator("main").getByRole("alert")).toBeVisible();
    } finally {
      await customerContext.close();
      await cashierAContext.close();
      await cashierBContext.close();
    }
  });
});
