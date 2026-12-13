import { requireActor } from "@/features/identity/session";
import { listMerchantTransactions } from "@/features/operations/corrections";
import { getRequestId, jsonError, jsonList } from "@/shared/server/http";
import { requireUuidParam } from "@/shared/server/idempotency";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { id } = await context.params;
    const merchantId = requireUuidParam(id, "id");
    const actor = await requireActor(request);
    const { searchParams } = new URL(request.url);
    const supabase = createSupabaseRequestClient(request);

    const { items, nextCursor } = await listMerchantTransactions(
      actor,
      merchantId,
      {
        outletId: searchParams.get("outlet_id")?.trim() || null,
        receipt: searchParams.get("receipt")?.trim() || null,
        from: searchParams.get("from")?.trim() || null,
        to: searchParams.get("to")?.trim() || null,
        cursor: searchParams.get("cursor")?.trim() || null,
        limit: searchParams.get("limit")?.trim() || null,
      },
      { supabase },
    );

    return jsonList(items, nextCursor, { requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
