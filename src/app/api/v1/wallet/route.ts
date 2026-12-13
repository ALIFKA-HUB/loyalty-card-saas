import { requireActor } from "@/features/identity/session";
import { getWallet } from "@/features/wallet/cards";
import { getRequestId, jsonError, jsonOk } from "@/shared/server/http";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const actor = await requireActor(request);
    const supabase = createSupabaseRequestClient(request);
    const wallet = await getWallet(actor, { supabase });

    return jsonOk(wallet, { status: 200, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
