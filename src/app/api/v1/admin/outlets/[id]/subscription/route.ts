import { requireActor } from "@/features/identity/session";
import {
  setOutletSubscription,
  setOutletSubscriptionSchema,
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
    const body = await parseJsonBody(request, setOutletSubscriptionSchema);
    const supabase = createSupabaseRequestClient(request);

    const result = await setOutletSubscription(actor, outletId, body, {
      supabase,
      idempotencyKey,
      requestId,
    });

    return jsonOk(result.data, { status: result.status, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
