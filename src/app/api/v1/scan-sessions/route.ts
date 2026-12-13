import {
  issueScan,
  issueScanSchema,
} from "@/features/checkout/scan";
import { requireActor } from "@/features/identity/session";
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
    const body = await parseJsonBody(request, issueScanSchema);
    const supabase = createSupabaseRequestClient(request);

    const issued = await issueScan(actor, body, {
      supabase,
      idempotencyKey,
      requestId,
    });

    return jsonOk(issued, { status: 201, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
