import crypto from "node:crypto";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/supabase/database.types";
import {
  createVerifiedOtpCookieSession,
  loadTestEnv,
} from "../fixtures/identities";

interface TestBrandFixture {
  readonly merchantId: string;
  readonly outletId: string;
  readonly programId: string;
  readonly rewardId: string;
  readonly name: string;
  readonly slug: string;
  readonly mode: "stamp_item" | "stamp_receipt" | "points";
  readonly stepIdr: number | null;
  readonly terms: string;
  readonly rewardName: string;
  readonly rewardCost: number;
  readonly cardColor: string;
}

interface SessionActorResponse {
  data: {
    actor: {
      user_id: string;
      is_guest: boolean;
      email: string | null;
      is_verified: boolean;
    };
  };
}

interface WalletCardResponse {
  data: {
    id: string;
    merchant_id: string;
    merchant_name: string;
    balance: number;
    state: string;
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

async function captureGuestUserId(page: Page): Promise<string | null> {
  const res = await page.request.get("/api/v1/session");
  if (!res.ok()) {
    return null;
  }
  const json = (await res.json()) as SessionActorResponse;
  return json.data.actor.user_id;
}

type GuestStorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;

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
      page.waitForURL(qrUrlPattern, { timeout: 12_000 }).then(() => "navigated" as const),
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

    if (outcome === "rate_limited" || (await rateLimitAlert.isVisible().catch(() => false))) {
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

async function joinBrandViaUi(
  page: Page,
  slug: string,
): Promise<{ cardId: string; userId: string | null }> {
  await page.goto(`/join/${slug}`);
  const cardId = await clickJoinAndWaitForQr(page);
  const userId = await captureGuestUserId(page);
  return { cardId, userId };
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
    .filter((entry): entry is { name: string; value: string; url: string } => entry !== null);
}

async function createAnonymousContext(
  browser: Browser,
  storageState?: GuestStorageState,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = storageState
    ? await browser.newContext({ storageState })
    : await browser.newContext();
  const page = await context.newPage();
  return { context, page };
}

test.describe("T4.1 guest cards and wallet search", () => {
  test.setTimeout(150_000);

  const runId = crypto.randomUUID().slice(0, 8);
  const service = createTypedServiceClient();
  const untypedService = createUntypedServiceClient();

  const createdMerchantIds: string[] = [];
  const createdProgramIds: string[] = [];
  const trackedUserIds = new Set<string>();
  const brands: TestBrandFixture[] = [];

  let kopiSela!: TestBrandFixture;
  let tehRona!: TestBrandFixture;
  let guestAStorageState: GuestStorageState | undefined;
  let guestAKopiSelaCardId: string | undefined;

  test.beforeAll(async () => {
    const specs: ReadonlyArray<{
      prefix: string;
      slugPrefix: string;
      mode: "stamp_item" | "stamp_receipt" | "points";
      stepIdr: number | null;
      terms: string;
      rewardName: string;
      rewardCost: number;
      cardColor: string;
    }> = [
      {
        prefix: "Kopi Sela",
        slugPrefix: "kopi-sela",
        mode: "stamp_item",
        stepIdr: null,
        terms: "Kumpulkan 10 stamp untuk gratis es kopi susu.",
        rewardName: "Es Kopi Susu",
        rewardCost: 10,
        cardColor: "#211F1B",
      },
      {
        prefix: "Teh Rona",
        slugPrefix: "teh-rona",
        mode: "stamp_receipt",
        stepIdr: null,
        terms: "1 stamp per struk untuk teh racik pilihan.",
        rewardName: "Teh Melati Dingin",
        rewardCost: 5,
        cardColor: "#1B3B2B",
      },
      {
        prefix: "Roti Senja",
        slugPrefix: "roti-senja",
        mode: "stamp_receipt",
        stepIdr: null,
        terms: "1 stamp tiap belanja roti hangat.",
        rewardName: "Croissant Mentega",
        rewardCost: 6,
        cardColor: "#4A2C1D",
      },
      {
        prefix: "Matcha Loka",
        slugPrefix: "matcha-loka",
        mode: "points",
        stepIdr: 10_000,
        terms: "Setiap Rp10.000 bernilai 1 poin matcha.",
        rewardName: "Matcha Latte",
        rewardCost: 12,
        cardColor: "#233D29",
      },
      {
        prefix: "Sari Kaya",
        slugPrefix: "sari-kaya",
        mode: "stamp_item",
        stepIdr: null,
        terms: "1 stamp setiap pembelian roti panggang.",
        rewardName: "Roti Kaya Klasik",
        rewardCost: 8,
        cardColor: "#3D2B1F",
      },
      {
        prefix: "Kue Bulan",
        slugPrefix: "kue-bulan",
        mode: "points",
        stepIdr: 5_000,
        terms: "Setiap Rp5.000 menghasilkan 1 poin kue.",
        rewardName: "Kue Nanas Spesial",
        rewardCost: 20,
        cardColor: "#3A2238",
      },
      {
        prefix: "Jus Tropis",
        slugPrefix: "jus-tropis",
        mode: "stamp_receipt",
        stepIdr: null,
        terms: "Kumpulkan stamp dari setiap transaksi jus segar.",
        rewardName: "Jus Mangga Segar",
        rewardCost: 7,
        cardColor: "#1F364D",
      },
      {
        prefix: "Boba Nirmala",
        slugPrefix: "boba-nirmala",
        mode: "stamp_item",
        stepIdr: null,
        terms: "1 stamp untuk tiap minuman boba ukuran reguler.",
        rewardName: "Brown Sugar Boba",
        rewardCost: 9,
        cardColor: "#2E233A",
      },
    ];

    for (const spec of specs) {
      const name = `${spec.prefix} ${runId}`;
      const slug = `${spec.slugPrefix}-${runId}`;

      const { data: merchant, error: mErr } = await service
        .from("merchants")
        .insert({ name, slug, state: "active" })
        .select("id")
        .single();
      if (mErr || !merchant) {
        throw new Error(`Gagal membuat merchant uji ${slug}: ${mErr?.message}`);
      }
      createdMerchantIds.push(merchant.id);

      const { data: outlet, error: oErr } = await service
        .from("outlets")
        .insert({
          merchant_id: merchant.id,
          name: `Cabang ${spec.prefix}`,
          timezone: "Asia/Jakarta",
          state: "active",
        })
        .select("id")
        .single();
      if (oErr || !outlet) {
        throw new Error(`Gagal membuat outlet uji ${slug}: ${oErr?.message}`);
      }

      const { data: program, error: pErr } = await service
        .from("programs")
        .insert({
          merchant_id: merchant.id,
          mode: spec.mode,
          step_idr: spec.stepIdr,
          terms: spec.terms,
          brand: {
            logo_path: null,
            card_color: spec.cardColor,
            foil: "sweep",
            stamp_icon: "cup",
          },
          published_at: new Date().toISOString(),
        })
        .select("id")
        .single();
      if (pErr || !program) {
        throw new Error(`Gagal membuat program uji ${slug}: ${pErr?.message}`);
      }
      createdProgramIds.push(program.id);

      const { data: reward, error: rErr } = await service
        .from("rewards")
        .insert({
          program_id: program.id,
          name: spec.rewardName,
          kind: "product",
          cost: spec.rewardCost,
          discount_idr: null,
          active: true,
        })
        .select("id")
        .single();
      if (rErr || !reward) {
        throw new Error(`Gagal membuat hadiah uji ${slug}: ${rErr?.message}`);
      }

      brands.push({
        merchantId: merchant.id,
        outletId: outlet.id,
        programId: program.id,
        rewardId: reward.id,
        name,
        slug,
        mode: spec.mode,
        stepIdr: spec.stepIdr,
        terms: spec.terms,
        rewardName: spec.rewardName,
        rewardCost: spec.rewardCost,
        cardColor: spec.cardColor,
      });
    }

    const first = brands[0];
    const second = brands[1];
    if (!first || !second || brands.length !== 8) {
      throw new Error("Fixture 8 merek uji tidak lengkap.");
    }
    kopiSela = first;
    tehRona = second;
  });

  test.afterAll(async () => {
    try {
      if (createdMerchantIds.length > 0) {
        const { data: membershipRows } = await untypedService
          .from("memberships")
          .select("wallet_id")
          .in("merchant_id", createdMerchantIds);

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

      if (createdMerchantIds.length > 0) {
        await untypedService
          .from("scan_sessions")
          .delete()
          .in("merchant_id", createdMerchantIds);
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
      }

      if (userIds.length > 0) {
        await service.from("wallets").delete().in("user_id", userIds);
      }

      if (createdProgramIds.length > 0) {
        await service.from("rewards").delete().in("program_id", createdProgramIds);
        await service.from("programs").delete().in("id", createdProgramIds);
      }

      if (createdMerchantIds.length > 0) {
        await service
          .from("outlets")
          .delete()
          .in("merchant_id", createdMerchantIds);
        await service.from("merchants").delete().in("id", createdMerchantIds);
      }

      for (const userId of userIds) {
        await service.auth.admin.deleteUser(userId);
      }
    } catch {
      // Cleanup best-effort agar tidak menutupi assertion tes.
    }
  });

  test("joinTwiceOneCard", async ({ browser, baseURL }) => {
    const { context, page } = await createAnonymousContext(browser);
    try {
      await page.goto(`/join/${kopiSela.slug}`);

      // Aturan & katalog hadiah terlihat sebelum membuat sesi anonim
      await expect(page.getByRole("heading", { name: kopiSela.name })).toBeVisible();
      await expect(page.getByText(kopiSela.terms)).toBeVisible();
      await expect(
        page.getByRole("region", { name: "Hadiah tersedia" }).getByText(kopiSela.rewardName),
      ).toBeVisible();

      const preJoinSession = await page.request.get("/api/v1/session");
      expect(preJoinSession.status()).toBe(401);

      const cardId = await clickJoinAndWaitForQr(page);

      const guestUserId = await captureGuestUserId(page);
      expect(guestUserId).toBeTruthy();
      if (guestUserId) {
        trackedUserIds.add(guestUserId);
      }

      // C3 menampilkan QR nyata dan kode cadangan 8 digit (4+4)
      await expect(page.getByRole("heading", { name: kopiSela.name })).toBeVisible();
      const qrImg = page.locator("img[alt*='QR' i]");
      await expect(qrImg).toBeVisible({ timeout: 15_000 });
      const qrLoaded = await qrImg.evaluate(
        (el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0,
      );
      expect(qrLoaded).toBe(true);
      const mainText = (await page.locator("main").innerText()).trim();
      expect(mainText).toMatch(/\b\d{4}\s\d{4}\b/);

      // Kembali ke /join/[slug]: sekarang menampilkan Buka kartu, bukan Ambil kartu
      await page.goto(`/join/${kopiSela.slug}`);
      await expect(page.getByRole("button", { name: "Ambil kartu" })).toHaveCount(0);
      const openCardLink = page.getByRole("link", { name: "Buka kartu" });
      await expect(openCardLink).toBeVisible();
      await expect(openCardLink).toHaveAttribute("href", `/wallet/${cardId}/qr`);

      // Memanggil POST /api/v1/wallet/cards lagi untuk merek yang sama mengembalikan kartu yang sama (200)
      const secondJoinRes = await page.request.post("/api/v1/wallet/cards", {
        headers: {
          "Idempotency-Key": crypto.randomUUID(),
          Origin: baseURL ?? "http://127.0.0.1:3100",
        },
        data: { slug: kopiSela.slug },
      });
      expect(secondJoinRes.status()).toBe(200);
      const secondJoinJson = (await secondJoinRes.json()) as WalletCardResponse;
      expect(secondJoinJson.data.id).toBe(cardId);

      // Buka /wallet dan pastikan hanya ada 1 kartu untuk merek tersebut
      await page.goto("/wallet");
      const walletHeading = page.getByRole("heading", { name: "Dompet saya" });
      await expect(walletHeading).toBeVisible();
      await expect(walletHeading).toBeFocused();
      const kopiSelaLinks = page.getByRole("link", {
        name: `Tampilkan QR ${kopiSela.name}`,
      });
      await expect(kopiSelaLinks).toHaveCount(1);

      guestAStorageState = await context.storageState();
      guestAKopiSelaCardId = cardId;
    } finally {
      await context.close();
    }
  });

  test("findEighthBrand", async ({ browser, baseURL }) => {
    const { context, page } = await createAnonymousContext(browser, guestAStorageState);
    try {
      const origin = baseURL ?? "http://127.0.0.1:3100";
      let kopiSelaCardId = guestAKopiSelaCardId;
      if (!guestAStorageState || !kopiSelaCardId) {
        const firstJoin = await joinBrandViaUi(page, kopiSela.slug);
        if (firstJoin.userId) {
          trackedUserIds.add(firstJoin.userId);
        }
        kopiSelaCardId = firstJoin.cardId;
        guestAStorageState = await context.storageState();
        guestAKopiSelaCardId = kopiSelaCardId;
      }

      const cardIdBySlug = new Map<string, string>();
      cardIdBySlug.set(kopiSela.slug, kopiSelaCardId);

      for (const brand of brands.slice(1)) {
        const res = await page.request.post("/api/v1/wallet/cards", {
          headers: {
            "Idempotency-Key": crypto.randomUUID(),
            Origin: origin,
          },
          data: { slug: brand.slug },
        });
        expect([200, 201]).toContain(res.status());
        const body = (await res.json()) as WalletCardResponse;
        cardIdBySlug.set(brand.slug, body.data.id);
      }

      const tehRonaCardId = cardIdBySlug.get(tehRona.slug);
      expect(tehRonaCardId).toBeTruthy();

      // Susun last_activity_at sehingga kopiSela paling baru (atas) dan tehRona paling lama (kartu ke-8 di bawah)
      const nowMs = Date.now();
      const orderedSlugs = [
        kopiSela.slug,
        ...brands.slice(2).map((b) => b.slug),
        tehRona.slug,
      ];
      for (const [idx, slug] of orderedSlugs.entries()) {
        const cardId = cardIdBySlug.get(slug);
        if (!cardId) continue;
        const ts = new Date(nowMs - idx * 3_600_000).toISOString();
        const { error: updErr } = await untypedService
          .from("memberships")
          .update({ last_activity_at: ts })
          .eq("id", cardId);
        if (updErr) {
          throw new Error(`Gagal mengatur last_activity_at: ${updErr.message}`);
        }
      }

      await page.goto("/wallet");
      const walletHeading = page.getByRole("heading", { name: "Dompet saya" });
      await expect(walletHeading).toBeVisible();
      await expect(walletHeading).toBeFocused();

      const allCardLinks = page.locator('a[aria-label^="Tampilkan QR "]');
      await expect(allCardLinks).toHaveCount(8);
      await expect(allCardLinks.first()).toHaveAttribute(
        "aria-label",
        `Tampilkan QR ${kopiSela.name}`,
      );
      await expect(allCardLinks.last()).toHaveAttribute(
        "aria-label",
        `Tampilkan QR ${tehRona.name}`,
      );

      // Pastikan tepi kartu terpapar minimal 56 px pada tumpukan
      const tehRonaLink = page.getByRole("link", {
        name: `Tampilkan QR ${tehRona.name}`,
      });
      const tehRonaBox = await tehRonaLink.boundingBox();
      expect(tehRonaBox).not.toBeNull();
      expect(tehRonaBox?.height ?? 0).toBeGreaterThanOrEqual(56);

      // Pencarian tidak peka huruf besar/kecil
      const searchInput = page.getByLabel("Cari nama kedai");
      await expect(searchInput).toBeVisible();
      await searchInput.fill("teh rona");
      await expect(allCardLinks).toHaveCount(1);
      await expect(tehRonaLink).toBeVisible();

      // Kueri kosong menampilkan tombol Hapus pencarian dan mengembalikan 8 kartu saat diklik
      await searchInput.fill("merek-tidak-ada-xyz");
      await expect(allCardLinks).toHaveCount(0);
      const clearButton = page.getByRole("button", { name: "Hapus pencarian" });
      await expect(clearButton).toBeVisible();
      await clearButton.click();
      await expect(searchInput).toHaveValue("");
      await expect(searchInput).toBeFocused();
      await expect(allCardLinks).toHaveCount(8);

      // Navigasi keyboard (Tab + Enter) menuju kartu ke-8
      for (let step = 0; step < 20; step += 1) {
        const focusedLabel = await page.evaluate(() =>
          document.activeElement?.getAttribute("aria-label"),
        );
        if (focusedLabel === `Tampilkan QR ${tehRona.name}`) {
          break;
        }
        await page.keyboard.press("Tab");
      }
      const focusedNow = await page.evaluate(() =>
        document.activeElement?.getAttribute("aria-label"),
      );
      expect(focusedNow).toBe(`Tampilkan QR ${tehRona.name}`);
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp(`/wallet/${tehRonaCardId}/qr$`));

      // Kembali ke /wallet dan sentuh/klik langsung tepi kartu ke-8 tanpa pencarian
      await page.goto("/wallet");
      await expect(allCardLinks).toHaveCount(8);
      await tehRonaLink.click();
      await expect(page).toHaveURL(new RegExp(`/wallet/${tehRonaCardId}/qr$`));
      await expect(page.getByRole("heading", { name: tehRona.name })).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("guestWarning", async ({ browser }) => {
    const { context, page } = await createAnonymousContext(browser, guestAStorageState);
    try {
      if (!guestAStorageState) {
        const joined = await joinBrandViaUi(page, kopiSela.slug);
        if (joined.userId) {
          trackedUserIds.add(joined.userId);
        }
        guestAStorageState = await context.storageState();
        guestAKopiSelaCardId = joined.cardId;
      }

      await page.goto("/wallet");
      const walletHeading = page.getByRole("heading", { name: "Dompet saya" });
      await expect(walletHeading).toBeVisible();
      await expect(walletHeading).toBeFocused();

      const saveWalletLink = page.getByRole("link", { name: "Simpan dompet" });
      await expect(saveWalletLink).toBeVisible();
      await expect(saveWalletLink).toHaveAttribute("href", /\/account/);

      await expect(
        page.getByText(/data browser|hapus|simpan/i).first(),
      ).toBeVisible();

      await saveWalletLink.click();
      await expect(page).toHaveURL(/\/account/);
    } finally {
      await context.close();
    }
  });

  test("noOtherWallet", async ({ browser, baseURL }) => {
    const appUrl = baseURL ?? "http://127.0.0.1:3100";
    const userB = await createVerifiedOtpCookieSession("e2e-other-wallet");
    trackedUserIds.add(userB.userId);

    const otherCtx = await browser.newContext();
    await otherCtx.addCookies(
      parseCookieHeaderForPlaywright(userB.cookieHeader, appUrl),
    );
    const otherPage = await otherCtx.newPage();
    let guestACtx: { context: BrowserContext; page: Page } | undefined;

    try {
      let cardAId = guestAKopiSelaCardId;
      if (!cardAId) {
        guestACtx = await createAnonymousContext(browser);
        const joinedA = await joinBrandViaUi(guestACtx.page, kopiSela.slug);
        if (joinedA.userId) {
          trackedUserIds.add(joinedA.userId);
        }
        cardAId = joinedA.cardId;
        guestAStorageState = await guestACtx.context.storageState();
        guestAKopiSelaCardId = cardAId;
      }

      // userB sudah masuk via cookie sesi terisolasi, klik Ambil kartu -> POST /api/v1/wallet/cards
      await joinBrandViaUi(otherPage, tehRona.slug);

      // userB di /wallet hanya melihat kartunya sendiri (0 kartu milik guestA)
      await otherPage.goto("/wallet");
      await expect(
        otherPage.getByRole("link", { name: `Tampilkan QR ${tehRona.name}` }),
      ).toHaveCount(1);
      await expect(
        otherPage.getByRole("link", { name: `Tampilkan QR ${kopiSela.name}` }),
      ).toHaveCount(0);

      // userB membuka /wallet/${cardAId}/qr mendapat tampilan netral tidak ditemukan
      await otherPage.goto(`/wallet/${cardAId}/qr`);
      await expect(otherPage.getByText(kopiSela.name)).toHaveCount(0);
      await expect(
        otherPage.getByRole("link", { name: /Kembali ke dompet/i }),
      ).toBeVisible();

      // userB memanggil API kartu milik guestA -> 404 tanpa membocorkan data kartu A
      const apiRes = await otherPage.request.get(
        `/api/v1/wallet/cards/${cardAId}`,
      );
      expect(apiRes.status()).toBe(404);
      const bodyText = await apiRes.text();
      expect(bodyText).not.toContain(cardAId);
      expect(bodyText).not.toContain(kopiSela.name);
    } finally {
      if (guestACtx) {
        await guestACtx.context.close();
      }
      await otherCtx.close();
      await userB.cleanup();
    }
  });
});
