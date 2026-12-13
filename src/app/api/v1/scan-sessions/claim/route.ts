import {
  claimScan,
  claimScanSchema,
} from "@/features/checkout/scan";
import { requireActor } from "@/features/identity/session";
import {
  assertAllowedOrigin,
  getRequestId,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/shared/server/http";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    assertAllowedOrigin(request);
    const actor = await requireActor(request);
    const body = await parseJsonBody(request, claimScanSchema);
    const supabase = createSupabaseRequestClient(request);

    const claimed = await claimScan(actor, body, {
      supabase,
      requestId,
    });

    return jsonOk(claimed, { status: 200, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
