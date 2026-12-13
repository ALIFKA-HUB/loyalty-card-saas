import { requireActor } from "@/features/identity/session";
import {
  recordPayment,
  recordPaymentSchema,
} from "@/features/operations/billing";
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

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    assertAllowedOrigin(request);
    const { id } = await context.params;
    const outletId = requireUuidParam(id, "id");
    const actor = await requireActor(request);
    const idempotencyKey = requireIdempotencyKey(request);
    const body = await parseJsonBody(request, recordPaymentSchema);
    const supabase = createSupabaseRequestClient(request);

    const data = await recordPayment(
      actor,
      { ...body, outlet_id: outletId },
      { supabase, idempotencyKey, requestId },
    );

    return jsonOk(data, { status: 201, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
