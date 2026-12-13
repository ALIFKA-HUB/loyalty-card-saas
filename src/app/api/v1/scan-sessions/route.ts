import {
  issueScan,
  issueScanSchema,
  requestRedemption,
} from "@/features/checkout/scan";
import { requireActor } from "@/features/identity/session";
import {
  assertAllowedOrigin,
  getRequestId,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/shared/server/http";
import { requireIdempotencyKey } from "@/shared/server/idempotency";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    assertAllowedOrigin(request);
    const actor = await requireActor(request);
    const idempotencyKey = requireIdempotencyKey(request);
    const body = await parseJsonBody(request, issueScanSchema);
    const supabase = createSupabaseRequestClient(request);

    const issued =
      body.purpose === "redeem" &&
      body.reward_id !== undefined &&
      body.reward_version !== undefined
        ? await requestRedemption(
            actor,
            {
              membership_id: body.membership_id,
              reward_id: body.reward_id,
              reward_version: body.reward_version,
            },
            {
              supabase,
              idempotencyKey,
              requestId,
            },
          )
        : await issueScan(actor, body, {
            supabase,
            idempotencyKey,
            requestId,
          });

    return jsonOk(issued, { status: 201, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
