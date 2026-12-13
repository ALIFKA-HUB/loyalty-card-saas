import { readScan } from "@/features/checkout/scan";
import { requireActor } from "@/features/identity/session";
import { getRequestId, jsonError, jsonOk } from "@/shared/server/http";
import { requireUuidParam } from "@/shared/server/idempotency";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { id } = await context.params;
    const scanId = requireUuidParam(id, "id");
    const actor = await requireActor(request);
    const supabase = createSupabaseRequestClient(request);

    const status = await readScan(actor, scanId, { supabase });
    return jsonOk(status, { status: 200, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
