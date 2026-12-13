import { cancelScan } from "@/features/checkout/scan";
import { requireActor } from "@/features/identity/session";
import {
  assertAllowedOrigin,
  getRequestId,
  jsonError,
  jsonOk,
} from "@/shared/server/http";
import { requireUuidParam } from "@/shared/server/idempotency";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    assertAllowedOrigin(request);
    const { id } = await context.params;
    const scanId = requireUuidParam(id, "id");
    const actor = await requireActor(request);
    const supabase = createSupabaseRequestClient(request);

    const cancelled = await cancelScan(actor, scanId, {
      supabase,
      requestId,
    });

    return jsonOk(cancelled, { status: 200, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
