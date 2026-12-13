import { requireActor } from "@/features/identity/session";
import { joinCardSchema, joinCardWithStatus } from "@/features/wallet/cards";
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
    const body = await parseJsonBody(request, joinCardSchema);
    const supabase = createSupabaseRequestClient(request);

    const result = await joinCardWithStatus(actor, body.slug, {
      supabase,
      idempotencyKey,
      requestId,
    });

    return jsonOk(result.card, { status: result.status, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
