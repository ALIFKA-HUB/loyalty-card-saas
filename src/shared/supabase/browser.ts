import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

export const MERGE_TARGET_COOKIE_NAME = "sb-lc-merge-target-auth-token";

function readBrowserSupabaseConfig(): {
  supabaseUrl: string;
  publishableKey: string;
} {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();

  if (!supabaseUrl || !publishableKey) {
    throw new Error(
      "Konfigurasi Supabase di browser belum lengkap. Periksa NEXT_PUBLIC_SUPABASE_URL dan NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
    );
  }

  return { supabaseUrl, publishableKey };
}

export function createSupabaseBrowserClient(): SupabaseClient<Database> {
  const { supabaseUrl, publishableKey } = readBrowserSupabaseConfig();
  return createBrowserClient<Database>(supabaseUrl, publishableKey);
}

/**
 * Klien Auth kedua terisolasi untuk login akun tujuan selama proses penggabungan dompet,
 * agar cookie sesi tamu utama tetap utuh sampai konfirmasi disetujui.
 */
export function createSupabaseMergeTargetBrowserClient(): SupabaseClient<Database> {
  const { supabaseUrl, publishableKey } = readBrowserSupabaseConfig();
  return createBrowserClient<Database>(supabaseUrl, publishableKey, {
    isSingleton: false,
    cookieOptions: {
      name: MERGE_TARGET_COOKIE_NAME,
      sameSite: "lax",
      path: "/",
    },
  });
}
