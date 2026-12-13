import {
  cancelMergeIntent,
  cancelMergeIntentSchema,
  clearMergeProofCookie,
  readMergeProofCookie,
  resolveMergeProofHolderSession,
} from "@/features/identity/merge";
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
import { clearMergeTargetCookies } from "@/shared/supabase/server";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    assertAllowedOrigin(request);
    const { id } = await context.params;
    const intentId = requireUuidParam(id, "id");
    const idempotencyKey = requireIdempotencyKey(request);
    await parseJsonBody(request, cancelMergeIntentSchema);
    const { rawProof } = readMergeProofCookie(request, intentId);
    const { actor, supabase } = await resolveMergeProofHolderSession(request);

    const result = await cancelMergeIntent(actor, intentId, {
      supabase,
      idempotencyKey,
      requestId,
      rawProof,
    });

    const responseHeaders = new Headers();
    clearMergeTargetCookies(request, responseHeaders);
    clearMergeProofCookie(request, responseHeaders);

    return jsonOk(result, { status: 200, requestId, headers: responseHeaders });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
