import { requireActor } from "@/features/identity/session";
import { listAdminCases } from "@/features/operations/corrections";
import { getRequestId, jsonError, jsonList } from "@/shared/server/http";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const actor = await requireActor(request);
    const { searchParams } = new URL(request.url);
    const supabase = createSupabaseRequestClient(request);

    const { items, nextCursor } = await listAdminCases(
      actor,
      {
        state: searchParams.get("state")?.trim() || null,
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
