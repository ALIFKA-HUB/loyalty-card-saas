import { requireActor } from "@/features/identity/session";
import {
  updateCashierStatus,
  updateStaffStatusSchema,
} from "@/features/merchants/staff";
import {
  assertAllowedOrigin,
  getRequestId,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/shared/server/http";
import {
  requireIdempotencyKey,
  requireUuidParam,
} from "@/shared/server/idempotency";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; staff_id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    assertAllowedOrigin(request);
    const { id, staff_id: rawStaffId } = await context.params;
    const merchantId = requireUuidParam(id, "id");
    const staffId = requireUuidParam(rawStaffId, "staff_id");
    const actor = await requireActor(request);
    const idempotencyKey = requireIdempotencyKey(request);
    const body = await parseJsonBody(request, updateStaffStatusSchema);
    const supabase = createSupabaseRequestClient(request);

    const result = await updateCashierStatus(actor, merchantId, staffId, body, {
      supabase,
      idempotencyKey,
      requestId,
    });

    return jsonOk(result.data, { status: result.status, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
