import {
  clearMergeProofCookie,
  confirmMergeIntentSchema,
  confirmMergeWithResult,
  readMergeProofCookie,
  resolveMergeTargetSession,
} from "@/features/identity/merge";
import {
  AppHttpError,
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
import {
  clearMergeTargetCookies,
  createSupabaseRequestClient,
  hasMergeTargetCookies,
} from "@/shared/supabase/server";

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
    const body = await parseJsonBody(request, confirmMergeIntentSchema);
    const { rawProof } = readMergeProofCookie(request, intentId);
    const { actor, supabase, usingSeparateCookie } =
      await resolveMergeTargetSession(request);

    const result = await confirmMergeWithResult(actor, intentId, body.version, {
      supabase,
      idempotencyKey,
      requestId,
      rawProof,
    });

    const responseHeaders = new Headers();
    if (usingSeparateCookie) {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      const refreshToken = sessionData.session?.refresh_token;
      if (accessToken && refreshToken) {
        const primaryClient = createSupabaseRequestClient(
          request,
          responseHeaders,
        );
        await primaryClient.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
      }
      clearMergeTargetCookies(request, responseHeaders);
      clearMergeProofCookie(request, responseHeaders);
    }

    return jsonOk(result, { status: 200, requestId, headers: responseHeaders });
  } catch (error) {
    if (error instanceof AppHttpError && error.status === 410) {
      const clearHeaders = new Headers();
      if (hasMergeTargetCookies(request)) {
        clearMergeTargetCookies(request, clearHeaders);
      }
      clearMergeProofCookie(request, clearHeaders);
      return jsonError(error, requestId, clearHeaders);
    }
    return jsonError(error, requestId);
  }
}
