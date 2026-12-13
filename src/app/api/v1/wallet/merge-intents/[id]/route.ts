import {
  clearMergeProofCookie,
  previewMerge,
  readMergeProofCookie,
  resolveMergeTargetSession,
} from "@/features/identity/merge";
import {
  AppHttpError,
  getRequestId,
  jsonError,
  jsonOk,
} from "@/shared/server/http";
import { requireUuidParam } from "@/shared/server/idempotency";
import {
  clearMergeTargetCookies,
  hasMergeTargetCookies,
} from "@/shared/supabase/server";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { id } = await context.params;
    const intentId = requireUuidParam(id, "id");
    const { rawProof } = readMergeProofCookie(request, intentId);
    const { actor, supabase } = await resolveMergeTargetSession(request);

    const preview = await previewMerge(actor, intentId, {
      supabase,
      rawProof,
    });

    return jsonOk(preview, { status: 200, requestId });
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
