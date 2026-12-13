import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Actor } from "@/features/identity/session";
import { requirePlatformAdmin } from "@/features/operations/billing";
import { AppHttpError } from "@/shared/server/http";
import { parseRpcError } from "@/shared/server/idempotency";
import type { Database } from "@/shared/supabase/database.types";
import { createSupabaseServerClient } from "@/shared/supabase/server";

export type DiscrepancyKind =
  | "balance_mismatch"
  | "duplicate_scan_transaction"
  | "unbalanced_merge";

export interface Discrepancy {
  kind: DiscrepancyKind;
  membership_id: string | null;
  merchant_id: string | null;
  reference_id: string;
  expected: number;
  actual: number;
  difference: number;
  detail: string;
}

function assertSafeInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value)) {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      `Nilai ${label} berada di luar batas bilangan bulat aman.`,
    );
  }
  return value;
}

export async function reconcileBalances(
  actor?: Actor,
  context: { supabase?: SupabaseClient<Database> } = {},
): Promise<Discrepancy[]> {
  if (actor) {
    requirePlatformAdmin(actor);
  }
  const supabase = context.supabase ?? (await createSupabaseServerClient());

  const { data, error } = await supabase.rpc("rpc_reconcile_balances");
  if (error) {
    throw parseRpcError(error);
  }

  return (data ?? []).map((row) => ({
    kind: row.kind as DiscrepancyKind,
    membership_id: row.membership_id,
    merchant_id: row.merchant_id,
    reference_id: row.reference_id,
    expected: assertSafeInteger(row.expected, "expected"),
    actual: assertSafeInteger(row.actual, "actual"),
    difference: assertSafeInteger(row.difference, "difference"),
    detail: row.detail,
  }));
}
