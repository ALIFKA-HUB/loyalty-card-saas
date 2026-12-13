import { requireActor } from "@/features/identity/session";
import {
  createLateClaim,
  createLateClaimSchema,
} from "@/features/operations/corrections";
import {
  assertAllowedOrigin,
  getRequestId,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/shared/server/http";
import { requireIdempotencyKey } from "@/shared/server/idempotency";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    assertAllowedOrigin(request);
    const idempotencyKey = requireIdempotencyKey(request);
    const actor = await requireActor(request);
    const body = await parseJsonBody(request, createLateClaimSchema);
    const supabase = createSupabaseRequestClient(request);

    const result = await createLateClaim(actor, body, idempotencyKey, {
      supabase,
      requestId,
    });
    return jsonOk(result, { status: 201, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
