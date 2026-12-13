import { requireActor } from "@/features/identity/session";
import {
  reverseSale,
  reverseTransactionSchema,
} from "@/features/operations/corrections";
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
    const idempotencyKey = requireIdempotencyKey(request);
    const { id } = await context.params;
    const transactionId = requireUuidParam(id, "id");
    const actor = await requireActor(request);
    const body = await parseJsonBody(request, reverseTransactionSchema);
    const supabase = createSupabaseRequestClient(request);

    const outcome = await reverseSale(
      actor,
      transactionId,
      body.reason,
      idempotencyKey,
      { supabase, requestId },
    );
    return jsonOk(outcome.data, { status: outcome.status, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
