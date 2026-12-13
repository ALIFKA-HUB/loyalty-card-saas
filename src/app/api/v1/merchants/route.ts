import { requireActor } from "@/features/identity/session";
import { listStaffMerchants } from "@/features/merchants/staff";
import {
  getRequestId,
  jsonError,
  jsonList,
} from "@/shared/server/http";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const actor = await requireActor(request);
    const supabase = createSupabaseRequestClient(request);
    const items = await listStaffMerchants(actor, { supabase });

    return jsonList(items, null, { requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
