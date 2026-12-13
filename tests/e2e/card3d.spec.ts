import crypto from "node:crypto";
import { expect, test, type Browser } from "@playwright/test";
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

async function createAuthedPage(
  browser: Browser,
  session: VerifiedOtpCookieSession,
  appUrl: string,
  options: { reducedMotion?: "reduce" | "no-preference" } = {},
) {
  const context = await browser.newContext({
    reducedMotion: options.reducedMotion ?? "no-preference",
  });
  await context.addCookies(
    parseCookieHeaderForPlaywright(session.cookieHeader, appUrl),
  );
  const page = await context.newPage();
  return { context, page };
}

test.describe("T7.1 3D foil card experience, reduced motion, and fallback resilience", () => {
  test.setTimeout(150_000);

  const runId = crypto.randomUUID().slice(0, 8);
  const service = createTypedServiceClient();
  const untyped = createUntypedServiceClient();

  const createdMerchantIds: string[] = [];
  const createdProgramIds: string[] = [];
  const trackedUserIds: string[] = [];
  const sessions: VerifiedOtpCookieSession[] = [];

  let customer!: VerifiedOtpCookieSession;
  let cashier!: VerifiedOtpCookieSession;
  let cardId = "";
  let scanId = "";

  test.beforeAll(async () => {
    customer = await createVerifiedOtpCookieSession(`e2e-t71-cust-${runId}`);
    cashier = await createVerifiedOtpCookieSession(`e2e-t71-cash-${runId}`);
    sessions.push(customer, cashier);
    trackedUserIds.push(customer.userId, cashier.userId);

    const { data: merchant, error: mErr } = await service
      .from("merchants")
      .insert({
        name: `Kopi 3D ${runId}`,
        slug: `kopi-t71-${runId}`,
        state: "active",
      })
      .select("id")
      .single();
    if (mErr || !merchant) throw new Error(mErr?.message ?? "Gagal merchant");
    createdMerchantIds.push(merchant.id);

    const { data: outlet, error: oErr } = await service
      .from("outlets")
      .insert({
        merchant_id: merchant.id,
        name: "Kemang 3D",
        timezone: "Asia/Jakarta",
        state: "active",
      })
      .select("id")
      .single();
    if (oErr || !outlet) throw new Error(oErr?.message ?? "Gagal outlet");

    const { error: sErr } = await service.from("staff").insert({
      user_id: cashier.userId,
      merchant_id: merchant.id,
      outlet_id: outlet.id,
      role: "cashier",
      active: true,
    });
    if (sErr) throw new Error(sErr.message);

    const { data: program, error: pErr } = await service
      .from("programs")
      .insert({
        merchant_id: merchant.id,
        mode: "stamp_item",
        step_idr: null,
        terms: "1 stamp per minuman.",
        brand: {
          logo_path: null,
          card_color: "#263A2E",
          foil: "sweep",
          stamp_icon: "cup",
        },
        published_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (pErr || !program) throw new Error(pErr?.message ?? "Gagal program");
    createdProgramIds.push(program.id);

    const { data: wallet, error: wErr } = await service
      .from("wallets")
      .insert({ user_id: customer.userId, state: "active" })
      .select("id")
      .single();
    if (wErr || !wallet) throw new Error(wErr?.message ?? "Gagal wallet");

    const { data: membership, error: mbErr } = await service
      .from("memberships")
      .insert({
        wallet_id: wallet.id,
        merchant_id: merchant.id,
        program_id: program.id,
        balance: 12,
      })
      .select("id")
      .single();
    if (mbErr || !membership) throw new Error(mbErr?.message ?? "Gagal card");
    cardId = membership.id;

    scanId = crypto.randomUUID();
    const { error: ssErr } = await untyped.from("scan_sessions").insert({
      id: scanId,
      merchant_id: merchant.id,
      membership_id: cardId,
      purpose: "earn",
      token_hash: `\\x${crypto.createHash("sha256").update(`t71-tok-${runId}`).digest("hex")}`,
      code_hash: `\\x${crypto.createHash("sha256").update(`t71-code-${runId}`).digest("hex")}`,
      state: "committed",
      expires_at: new Date(Date.now() + 90_000).toISOString(),
      claimed_by: cashier.userId,
      outlet_id: outlet.id,
      claim_until: new Date(Date.now() + 120_000).toISOString(),
    });
    if (ssErr) throw new Error(ssErr.message);

    const { error: txErr } = await untyped.from("transactions").insert({
      merchant_id: merchant.id,
      outlet_id: outlet.id,
      membership_id: cardId,
      actor_id: cashier.userId,
      kind: "sale",
      scan_id: scanId,
      receipt: "T71-001",
      business_date: new Date().toISOString().slice(0, 10),
      paid: true,
      eligible_items: 3,
      earned: 3,
      spent: 0,
      snapshot: {
        balance_before: 9,
        balance_after: 12,
      },
    });
    if (txErr) throw new Error(txErr.message);
  });

  test.afterAll(async () => {
    try {
      if (cardId) {
        await untyped.from("ledger_entries").delete().eq("membership_id", cardId);
        await untyped.from("transactions").delete().eq("membership_id", cardId);
        await untyped.from("scan_sessions").delete().eq("membership_id", cardId);
        await untyped.from("memberships").delete().eq("id", cardId);
      }
      if (createdMerchantIds.length > 0) {
        await service.from("staff").delete().in("merchant_id", createdMerchantIds);
        await service.from("outlets").delete().in("merchant_id", createdMerchantIds);
      }
      if (createdProgramIds.length > 0) {
        await service.from("rewards").delete().in("program_id", createdProgramIds);
        await service.from("programs").delete().in("id", createdProgramIds);
      }
      if (createdMerchantIds.length > 0) {
        await service.from("merchants").delete().in("id", createdMerchantIds);
      }
      for (const s of sessions) {
        await s.cleanup();
      }
      for (const uid of trackedUserIds) {
        await service.auth.admin.deleteUser(uid).catch(() => {});
      }
    } catch {
      // Cleanup best-effort agar hasil tes tetap jelas.
    }
  });

  test("motion <= 760ms and webglcontextlost keeps balance & action controls intact", async ({
    browser,
    baseURL,
  }) => {
    const appUrl = baseURL ?? "http://127.0.0.1:3100";
    const { context, page } = await createAuthedPage(browser, customer, appUrl);

    try {
      await page.goto(`/wallet/${cardId}/result/${scanId}`);

      const resultCard = page.getByTestId("result-card");
      await expect(resultCard).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(/12 stamp/i).first()).toBeVisible();

      const durationAttr = await resultCard.getAttribute("data-duration-ms");
      if (durationAttr !== null) {
        expect(Number(durationAttr)).toBeLessThanOrEqual(760);
      }

      // Simulasikan webglcontextlost jika Canvas WebGL berhasil dimuat, pastikan fallback & tombol aksi tetap aktif
      const canvasCount = await page.locator("canvas").count();
      if (canvasCount > 0) {
        await page.evaluate(() => {
          const canvas = document.querySelector("canvas");
          if (canvas) {
            canvas.dispatchEvent(
              new Event("webglcontextlost", { cancelable: true }),
            );
          }
        });
        await expect(resultCard).toHaveAttribute("data-renderer", "fallback", {
          timeout: 5_000,
        });
      }

      await expect(page.getByText(/12 stamp/i).first()).toBeVisible();
      await expect(page.getByRole("link", { name: "Selesai" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Riwayat" })).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("reducedMotion renders static card with zero canvas and noCanvasOnCashier", async ({
    browser,
    baseURL,
  }) => {
    const appUrl = baseURL ?? "http://127.0.0.1:3100";
    const { context, page } = await createAuthedPage(browser, customer, appUrl, {
      reducedMotion: "reduce",
    });

    try {
      await page.goto(`/wallet/${cardId}/result/${scanId}`);

      const resultCard = page.getByTestId("result-card");
      await expect(resultCard).toBeVisible({ timeout: 15_000 });
      await expect(resultCard).toHaveAttribute("data-renderer", "fallback");
      await expect(resultCard).toHaveAttribute("data-duration-ms", "0");
      await expect(page.locator("canvas")).toHaveCount(0);
      await expect(page.getByText(/12 stamp/i).first()).toBeVisible();
      await expect(page.getByRole("link", { name: "Selesai" })).toBeVisible();
    } finally {
      await context.close();
    }

    const cashierCtx = await createAuthedPage(browser, cashier, appUrl);
    try {
      await cashierCtx.page.goto("/cashier");
      await expect(
        cashierCtx.page.getByRole("heading", { level: 1 }),
      ).toBeVisible({ timeout: 15_000 });
      await expect(cashierCtx.page.locator("canvas")).toHaveCount(0);
    } finally {
      await cashierCtx.context.close();
    }
  });
});
