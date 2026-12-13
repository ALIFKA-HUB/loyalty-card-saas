import { requireActor } from "@/features/identity/session";
import {
  resolveCaseSchema,
  resolveReviewCase,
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
    const caseId = requireUuidParam(id, "id");
    const actor = await requireActor(request);
    const body = await parseJsonBody(request, resolveCaseSchema);
    const supabase = createSupabaseRequestClient(request);

    const resolved = await resolveReviewCase(actor, caseId, body, idempotencyKey, {
      supabase,
      requestId,
    });
    return jsonOk(resolved, { status: 200, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
