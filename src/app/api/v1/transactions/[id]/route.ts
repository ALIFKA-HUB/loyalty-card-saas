import { getTransactionDetail } from "@/features/checkout/commit";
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
    const transactionId = requireUuidParam(id, "id");
    const actor = await requireActor(request);
    const supabase = createSupabaseRequestClient(request);

    const detail = await getTransactionDetail(actor, transactionId, {
      supabase,
    });
    return jsonOk(detail, { status: 200, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
