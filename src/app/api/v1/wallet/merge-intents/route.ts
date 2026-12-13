import { requireActor } from "@/features/identity/session";
import {
  createMergeIntent,
  createMergeIntentSchema,
  setMergeProofCookie,
} from "@/features/identity/merge";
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
    const actor = await requireActor(request);
    const idempotencyKey = requireIdempotencyKey(request);
    await parseJsonBody(request, createMergeIntentSchema);

    const supabase = createSupabaseRequestClient(request);
    const created = await createMergeIntent(actor, {
      supabase,
      idempotencyKey,
      requestId,
    });

    const responseHeaders = new Headers();
    if (created.rawProof) {
      setMergeProofCookie(request, responseHeaders, created.id, created.rawProof);
    }

    return jsonOk(
      {
        id: created.id,
        expires_at: created.expires_at,
      },
      { status: 201, requestId, headers: responseHeaders },
    );
  } catch (error) {
    return jsonError(error, requestId);
  }
}
