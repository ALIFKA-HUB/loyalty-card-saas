import { requireActor } from "@/features/identity/session";
import {
  updateReward,
  updateRewardSchema,
} from "@/features/merchants/program";
import {
  assertAllowedOrigin,
  getRequestId,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/shared/server/http";
import {
  requireIdempotencyKey,
  requireUuidParam,
} from "@/shared/server/idempotency";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; reward_id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    assertAllowedOrigin(request);
    const { id, reward_id: rawRewardId } = await context.params;
    const programId = requireUuidParam(id, "id");
    const rewardId = requireUuidParam(rawRewardId, "reward_id");
    const actor = await requireActor(request);
    const idempotencyKey = requireIdempotencyKey(request);
    const body = await parseJsonBody(request, updateRewardSchema);
    const supabase = createSupabaseRequestClient(request);

    const result = await updateReward(actor, programId, rewardId, body, {
      supabase,
      idempotencyKey,
      requestId,
    });

    return jsonOk(result.data, { status: result.status, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
