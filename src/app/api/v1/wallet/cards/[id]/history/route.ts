import { requireActor } from "@/features/identity/session";
import { listCardHistory } from "@/features/wallet/history";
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
    const membershipId = requireUuidParam(id, "id");
    const actor = await requireActor(request);
    const supabase = createSupabaseRequestClient(request);

    const url = new URL(request.url);
    const cursor = url.searchParams.get("cursor");
    const limit = url.searchParams.get("limit");

    const page = await listCardHistory(
      actor,
      membershipId,
      { cursor, limit },
      { supabase },
    );
    return jsonList(page.items, page.nextCursor, { requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
