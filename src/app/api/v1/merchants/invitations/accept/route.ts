import { requireActor } from "@/features/identity/session";
import { acceptInvite, acceptInviteSchema } from "@/features/merchants/staff";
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
    const body = await parseJsonBody(request, acceptInviteSchema);
    const supabase = createSupabaseRequestClient(request);

    const data = await acceptInvite(actor, body.token, {
      supabase,
      idempotencyKey,
      requestId,
    });

    return jsonOk(data, { status: 200, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
