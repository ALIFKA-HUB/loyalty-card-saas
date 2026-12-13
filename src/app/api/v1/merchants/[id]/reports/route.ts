import { requireActor } from "@/features/identity/session";
import { merchantReport } from "@/features/reports/cohorts";
import { getRequestId, jsonError, jsonOk } from "@/shared/server/http";
import { requireUuidParam } from "@/shared/server/idempotency";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { id } = await context.params;
    const merchantId = requireUuidParam(id, "id");
    const actor = await requireActor(request);
    const { searchParams } = new URL(request.url);
    const supabase = createSupabaseRequestClient(request);

    const report = await merchantReport(
      actor,
      {
        merchantId,
        month: searchParams.get("month")?.trim() || null,
        outletId: searchParams.get("outlet_id")?.trim() || null,
      },
      { supabase },
    );

    return jsonOk(report, { status: 200, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
