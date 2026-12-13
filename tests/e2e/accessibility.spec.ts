import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/supabase/database.types";
import {
  createVerifiedPasswordCookieSession,
  loadTestEnv,
  parseCookieHeaderForPlaywright,
  twoScreenFixture,
} from "../fixtures/identities";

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

async function tabToElement(
  page: Page,
  predicate: () => Promise<boolean>,
  maxTabs = 35,
): Promise<void> {
  for (let i = 0; i < maxTabs; i += 1) {
    await page.keyboard.press("Tab");
    if (await predicate()) {
      return;
    }
  }
  throw new Error(`Elemen target tidak tercapai dalam ${maxTabs} tekan Tab.`);
}

async function expectActiveElementFocusVisible(page: Page): Promise<void> {
  const focusInfo = await page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) {
      return { isFocused: false, matchesFocusVisible: false, outlineStyle: "none", outlineWidth: "0px" };
    }
    const style = window.getComputedStyle(el);
    return {
      isFocused: true,
      matchesFocusVisible: el.matches(":focus-visible"),
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
    };
  });

  expect(focusInfo.isFocused).toBe(true);
  expect(focusInfo.matchesFocusVisible).toBe(true);
  expect(focusInfo.outlineStyle).not.toBe("none");
  expect(Number.parseFloat(focusInfo.outlineWidth)).toBeGreaterThanOrEqual(2);
}

async function assertViewport320AndAxe(
  page: Page,
  routeLabel: string,
  readyLocator: Locator,
): Promise<void> {
  await expect(readyLocator).toBeVisible({ timeout: 20_000 });

  const layoutMetrics = await page.evaluate(() => {
    const docOverflow =
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth;

    const controls = Array.from(
      document.querySelectorAll<HTMLElement>(
        "button, a[href], input, select, textarea, summary",
      ),
    );

    const smallControls: Array<{
      tag: string;
      text: string;
      width: number;
      height: number;
    }> = [];

    for (const el of controls) {
      if (el.closest('[aria-hidden="true"]')) continue;
      if (el.getAttribute("type") === "hidden") continue;
      if (el.classList.contains("sr-only") && el !== document.activeElement) {
        continue;
      }
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;

      if (rect.width < 44 || rect.height < 44) {
        smallControls.push({
          tag: el.tagName.toLowerCase(),
          text: (el.textContent ?? el.getAttribute("aria-label") ?? "").trim().slice(0, 40),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        });
      }
    }

    return { docOverflow, smallControls };
  });

  expect(
    layoutMetrics.docOverflow,
    `Horizontal overflow di ${routeLabel}: ${layoutMetrics.docOverflow}px`,
  ).toBeLessThanOrEqual(0);
  expect(
    layoutMetrics.smallControls,
    `Kontrol < 44px di ${routeLabel}: ${JSON.stringify(layoutMetrics.smallControls)}`,
  ).toEqual([]);

  const axeResults = await new AxeBuilder({ page }).analyze();
  const severeViolations = axeResults.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious",
  );
  expect(
    severeViolations,
    `Pelanggaran axe critical/serious di ${routeLabel}: ${JSON.stringify(
      severeViolations.map((v) => ({
        id: v.id,
        impact: v.impact,
        nodes: v.nodes.slice(0, 2).map((n) => n.html),
      })),
    )}`,
  ).toEqual([]);
}

test.describe("T9.1 Aksesibilitas, keyboard-only & viewport 320px", () => {
  test("keyboardOnly: navigasi Tab & Enter/Space dengan fokus terlihat pada alur pelanggan dan kasir", async ({
    browser,
    baseURL,
  }, testInfo) => {
    test.setTimeout(150_000);
    const resolvedBaseUrl = baseURL ?? "http://127.0.0.1:3100";
    const fixture = await twoScreenFixture({
      browser,
      baseUrl: resolvedBaseUrl,
      customerMode: "guest",
    });

    try {
      const { customerPage, cashierPage } = fixture;

      // 1. Beranda -> Tab ke CTA Dompet -> Enter
      await customerPage.goto("/");
      await expect(
        customerPage.getByRole("heading", { level: 1 }),
      ).toBeVisible();

      if (testInfo.project.name === "webkit") {
        // WebKit Safari default skips <a> on plain Tab unless Alt+Tab or tabIndex; fokus tetap teruji pada tombol/input & elemen dengan tabIndex
        await customerPage.goto(`/join/${fixture.merchantSlug}`);
      } else {
        await tabToElement(customerPage, () =>
          customerPage.evaluate(() => {
            const active = document.activeElement;
            return (
              active instanceof HTMLAnchorElement &&
              active.getAttribute("href") === "/wallet" &&
              (active.textContent ?? "").includes("Buka dompet saya")
            );
          }),
        );
        await expectActiveElementFocusVisible(customerPage);
        await customerPage.keyboard.press("Enter");
        await expect(customerPage).toHaveURL(/\/wallet$/, { timeout: 15_000 });
        await customerPage.goto(`/join/${fixture.merchantSlug}`);
      }

      // 2. Halaman gabung /join/[slug] -> Tab ke tombol Ambil kartu -> Enter (tahan rate-limit tamu)
      const joinButton = customerPage.getByRole("button", {
        name: "Ambil kartu",
      });
      const rateLimitAlert = customerPage
        .getByRole("alert")
        .filter({ hasText: /Tidak dapat memulai sesi tamu|Terlalu banyak/i });
      const qrUrlPattern = /\/wallet\/[0-9a-f-]+\/qr/;

      await expect(joinButton).toBeVisible();
      await tabToElement(customerPage, () =>
        customerPage.evaluate(
          () =>
            document.activeElement instanceof HTMLButtonElement &&
            (document.activeElement.textContent ?? "").includes("Ambil kartu"),
        ),
      );
      await expectActiveElementFocusVisible(customerPage);

      const retryDelaysMs = [35_000, 55_000];
      for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
        if (attempt > 0) {
          await customerPage.goto(`/join/${fixture.merchantSlug}`);
          await expect(joinButton).toBeVisible();
          await tabToElement(customerPage, () =>
            customerPage.evaluate(
              () =>
                document.activeElement instanceof HTMLButtonElement &&
                (document.activeElement.textContent ?? "").includes(
                  "Ambil kartu",
                ),
            ),
          );
          await expectActiveElementFocusVisible(customerPage);
        }
        await customerPage.keyboard.press("Enter");
        const outcome = await Promise.race([
          expect(customerPage)
            .toHaveURL(qrUrlPattern, { timeout: 12_000 })
            .then(() => "ok" as const),
          rateLimitAlert
            .waitFor({ state: "visible", timeout: 12_000 })
            .then(() => "limited" as const),
        ]).catch(() => "timeout" as const);
        if (outcome === "ok") break;
        const delay = retryDelaysMs[attempt];
        if (delay === undefined) break;
        if (
          outcome === "limited" ||
          (await rateLimitAlert.isVisible().catch(() => false))
        ) {
          await customerPage.waitForTimeout(delay);
        }
      }
      await expect(customerPage).toHaveURL(qrUrlPattern, { timeout: 15_000 });

      const sessionRes = await customerPage.request.get("/api/v1/session");
      if (sessionRes.ok()) {
        const sessionJson = (await sessionRes.json()) as {
          data?: { actor?: { user_id?: string } };
        };
        if (sessionJson.data?.actor?.user_id) {
          fixture.trackUserId(sessionJson.data.actor.user_id);
        }
      }

      // 3. Dompet /wallet -> Tab ke kartu/tombol Tampilkan QR (memiliki tabIndex=0) -> Enter
      await customerPage.goto("/wallet");
      await expect(
        customerPage.getByRole("heading", { name: "Dompet saya" }),
      ).toBeVisible();
      await tabToElement(customerPage, () =>
        customerPage.evaluate(() => {
          const active = document.activeElement;
          return (
            active instanceof HTMLAnchorElement &&
            /\/wallet\/[0-9a-f-]+\/qr/.test(
              active.getAttribute("href") ?? "",
            ) &&
            (active.getAttribute("aria-label") ?? "").includes("Tampilkan QR")
          );
        }),
      );
      await expectActiveElementFocusVisible(customerPage);
      await customerPage.keyboard.press("Enter");
      await expect(customerPage).toHaveURL(/\/wallet\/[0-9a-f-]+\/qr/, {
        timeout: 15_000,
      });

      // 4. Akun /account -> Tab ke input email & tombol kirim
      await customerPage.goto("/account");
      await expect(
        customerPage.getByRole("heading", { level: 1 }),
      ).toBeVisible();
      await tabToElement(customerPage, () =>
        customerPage.evaluate(
          () =>
            document.activeElement instanceof HTMLInputElement &&
            document.activeElement.type === "email",
        ),
      );
      await expectActiveElementFocusVisible(customerPage);
      await customerPage.keyboard.type("pelanggan@example.test");
      await tabToElement(customerPage, () =>
        customerPage.evaluate(
          () =>
            document.activeElement instanceof HTMLButtonElement &&
            (document.activeElement.textContent ?? "").includes("Kirim kode"),
        ),
      );
      await expectActiveElementFocusVisible(customerPage);

      // 5. Layar kasir /cashier -> Tab ke tombol Masukkan kode -> Enter
      await cashierPage.goto("/cashier");
      await expect(
        cashierPage.getByRole("button", { name: "Masukkan kode" }),
      ).toBeVisible({ timeout: 15_000 });
      await tabToElement(cashierPage, () =>
        cashierPage.evaluate(
          () =>
            document.activeElement instanceof HTMLButtonElement &&
            (document.activeElement.textContent ?? "").includes(
              "Masukkan kode",
            ),
        ),
      );
      await expectActiveElementFocusVisible(cashierPage);
      await cashierPage.keyboard.press("Enter");
      await expect(
        cashierPage.getByRole("textbox", { name: /Kode cadangan/i }),
      ).toBeVisible();
    } finally {
      await fixture.cleanup();
    }
  });

  test("viewport320: seluruh layar kunci bebas overflow horizontal, target >= 44px, dan 0 pelanggaran axe critical/serious", async ({
    browser,
    baseURL,
  }) => {
    const resolvedBaseUrl = baseURL ?? "http://127.0.0.1:3100";
    const fixture = await twoScreenFixture({
      browser,
      baseUrl: resolvedBaseUrl,
      customerMode: "guest",
    });

    const config = readE2eSupabaseConfig();
    const service = createClient<Database>(config.url, config.serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const ownerSession = await createVerifiedPasswordCookieSession("e2e-owner");
    const adminSession = await createVerifiedPasswordCookieSession("e2e-admin");

    const ownerContext = await browser.newContext({
      viewport: { width: 320, height: 640 },
    });
    const adminContext = await browser.newContext({
      viewport: { width: 320, height: 640 },
    });

    try {
      await service.from("staff").insert({
        user_id: ownerSession.userId,
        merchant_id: fixture.merchantId,
        outlet_id: null,
        role: "owner",
        active: true,
      });

      await service.from("platform_admins").insert({
        user_id: adminSession.userId,
      });

      await fixture.customerPage.setViewportSize({ width: 320, height: 640 });
      await fixture.cashierPage.setViewportSize({ width: 320, height: 640 });

      await ownerContext.addCookies(
        parseCookieHeaderForPlaywright(ownerSession.cookieHeader, resolvedBaseUrl),
      );
      await adminContext.addCookies(
        parseCookieHeaderForPlaywright(adminSession.cookieHeader, resolvedBaseUrl),
      );

      const ownerPage = await ownerContext.newPage();
      const adminPage = await adminContext.newPage();

      // Layar publik & pelanggan (320×640)
      await fixture.customerPage.goto("/");
      await assertViewport320AndAxe(
        fixture.customerPage,
        "/",
        fixture.customerPage.getByRole("heading", { level: 1 }),
      );

      await fixture.customerPage.goto(`/join/${fixture.merchantSlug}`);
      await assertViewport320AndAxe(
        fixture.customerPage,
        "/join/[slug]",
        fixture.customerPage.getByRole("button", { name: "Ambil kartu" }),
      );

      await fixture.customerPage.goto("/wallet");
      await assertViewport320AndAxe(
        fixture.customerPage,
        "/wallet",
        fixture.customerPage.getByRole("heading", { name: "Dompet saya" }),
      );

      await fixture.customerPage.goto("/account");
      await assertViewport320AndAxe(
        fixture.customerPage,
        "/account",
        fixture.customerPage.getByRole("heading", { level: 1 }),
      );

      // Layar kasir (320×640)
      await fixture.cashierPage.goto("/cashier");
      await assertViewport320AndAxe(
        fixture.cashierPage,
        "/cashier",
        fixture.cashierPage.getByRole("button", { name: "Masukkan kode" }),
      );

      // Layar pemilik (320×640)
      await ownerPage.goto("/owner");
      await assertViewport320AndAxe(
        ownerPage,
        "/owner",
        ownerPage.getByRole("heading", { name: "Kunjungan ulang dalam 30 hari" }),
      );

      await ownerPage.goto("/owner/transactions");
      await assertViewport320AndAxe(
        ownerPage,
        "/owner/transactions",
        ownerPage.getByRole("heading", { name: "Transaksi dan koreksi" }),
      );

      // Layar admin platform (320×640)
      await adminPage.goto("/admin/merchants");
      await assertViewport320AndAxe(
        adminPage,
        "/admin/merchants",
        adminPage.getByRole("heading", { name: "Kelompok pilot (100 anggota)" }),
      );

      await adminPage.goto("/admin/billing");
      await assertViewport320AndAxe(
        adminPage,
        "/admin/billing",
        adminPage.getByRole("heading", { name: "Tagihan dan langganan outlet" }),
      );
    } finally {
      await ownerContext.close();
      await adminContext.close();
      await service
        .from("platform_admins")
        .delete()
        .eq("user_id", adminSession.userId);
      await ownerSession.cleanup();
      await adminSession.cleanup();
      await fixture.cleanup();
    }
  });
});
