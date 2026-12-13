import "server-only";
import { z } from "zod";
import { requireVerified, type Actor } from "@/features/identity/session";
import type { RpcExecutionContext } from "@/features/merchants/staff";
import { AppHttpError } from "@/shared/server/http";
import { parseRpcError } from "@/shared/server/idempotency";
import { createSupabaseServerClient } from "@/shared/supabase/server";

const uuidSchema = z.string().uuid("ID tidak valid.");
const monthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Format bulan harus YYYY-MM.");

export interface ReportFilter {
  merchantId: string;
  month?: string | null;
  outletId?: string | null;
}

export interface OutletCohortSummary {
  outlet_id: string;
  outlet_name: string;
  new_members: number;
  eligible: number;
  returned: number;
  pending: number;
  return_rate: number | null;
  paid_sales: number;
  redemptions: number;
}

export interface MerchantReport {
  new_members: number;
  paid_sales: number;
  redemptions: number;
  eligible: number;
  returned: number;
  pending: number;
  return_rate: number | null;
  ready_at: string | null;
  as_of: string;
  by_origin_outlet: OutletCohortSummary[];
}

export interface PilotReport {
  cohort: number;
  size: number;
  matured: number;
  returned: number;
  return_rate: number | null;
  ready_at: string | null;
  as_of: string;
}

function safeInt(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new AppHttpError(500, "INTERNAL_ERROR", `Nilai ${label} tidak aman.`);
  }
  return value;
}

function safeRate(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new AppHttpError(500, "INTERNAL_ERROR", "Persentase laporan tidak valid.");
  }
  return value;
}

export async function merchantReport(
  actor: Actor,
  filter: ReportFilter,
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<MerchantReport> {
  requireVerified(actor);
  const parsedMerchant = uuidSchema.safeParse(filter.merchantId);
  if (!parsedMerchant.success) {
    throw new AppHttpError(404, "NOT_FOUND", "Merek tidak ditemukan.");
  }

  let parsedMonth: string | undefined;
  if (filter.month) {
    const check = monthSchema.safeParse(filter.month);
    if (!check.success) {
      throw new AppHttpError(400, "INVALID_INPUT", "Format bulan harus YYYY-MM.", {
        fields: { month: "Gunakan format YYYY-MM." },
      });
    }
    parsedMonth = check.data;
  }

  let parsedOutlet: string | undefined;
  if (filter.outletId) {
    const check = uuidSchema.safeParse(filter.outletId);
    if (!check.success) {
      throw new AppHttpError(400, "INVALID_INPUT", "ID outlet tidak valid.", {
        fields: { outlet_id: "Harus berupa UUID outlet yang valid." },
      });
    }
    parsedOutlet = check.data;
  }

  const supabase = context.supabase ?? (await createSupabaseServerClient());
  const { data, error } = await supabase.rpc("rpc_owner_merchant_report", {
    p_merchant_id: parsedMerchant.data,
    p_month: parsedMonth,
    p_outlet_id: parsedOutlet,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const row = data as Record<string, unknown>;
  const rawOutlets = Array.isArray(row.by_origin_outlet) ? row.by_origin_outlet : [];

  return {
    new_members: safeInt(row.new_members, "new_members"),
    paid_sales: safeInt(row.paid_sales, "paid_sales"),
    redemptions: safeInt(row.redemptions, "redemptions"),
    eligible: safeInt(row.eligible, "eligible"),
    returned: safeInt(row.returned, "returned"),
    pending: safeInt(row.pending, "pending"),
    return_rate: safeRate(row.return_rate),
    ready_at: typeof row.ready_at === "string" ? row.ready_at : null,
    as_of: String(row.as_of),
    by_origin_outlet: rawOutlets.map((entry) => {
      const o = entry as Record<string, unknown>;
      return {
        outlet_id: String(o.outlet_id),
        outlet_name: String(o.outlet_name),
        new_members: safeInt(o.new_members, "outlet.new_members"),
        eligible: safeInt(o.eligible, "outlet.eligible"),
        returned: safeInt(o.returned, "outlet.returned"),
        pending: safeInt(o.pending, "outlet.pending"),
        return_rate: safeRate(o.return_rate),
        paid_sales: safeInt(o.paid_sales, "outlet.paid_sales"),
        redemptions: safeInt(o.redemptions, "outlet.redemptions"),
      };
    }),
  };
}

export async function pilotCohort(
  actor: Actor,
  cohort = 1,
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<PilotReport> {
  requireVerified(actor);
  if (!actor.is_admin) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Hanya admin platform yang dapat melihat laporan kelompok pilot.",
    );
  }

  if (!Number.isInteger(cohort) || cohort < 1) {
    throw new AppHttpError(400, "INVALID_INPUT", "Nomor kelompok harus mulai dari 1.", {
      fields: { cohort: "Gunakan bilangan bulat mulai 1." },
    });
  }

  const supabase = context.supabase ?? (await createSupabaseServerClient());
  const { data, error } = await supabase.rpc("rpc_admin_pilot_cohort", {
    p_cohort: cohort,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const row = data as Record<string, unknown>;
  return {
    cohort: safeInt(row.cohort, "cohort"),
    size: safeInt(row.size, "size"),
    matured: safeInt(row.matured, "matured"),
    returned: safeInt(row.returned, "returned"),
    return_rate: safeRate(row.return_rate),
    ready_at: typeof row.ready_at === "string" ? row.ready_at : null,
    as_of: String(row.as_of),
  };
}
