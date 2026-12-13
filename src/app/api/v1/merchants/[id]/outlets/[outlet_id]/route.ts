import { requireActor } from "@/features/identity/session";
import {
  updateOutletName,
  updateOutletSchema,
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
  context: { params: Promise<{ id: string; outlet_id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    assertAllowedOrigin(request);
    const { id, outlet_id: rawOutletId } = await context.params;
    const merchantId = requireUuidParam(id, "id");
    const outletId = requireUuidParam(rawOutletId, "outlet_id");
    const actor = await requireActor(request);
    const idempotencyKey = requireIdempotencyKey(request);
    const body = await parseJsonBody(request, updateOutletSchema);
    const supabase = createSupabaseRequestClient(request);

    const result = await updateOutletName(actor, merchantId, outletId, body, {
      supabase,
      idempotencyKey,
      requestId,
    });

    return jsonOk(result.data, { status: result.status, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
