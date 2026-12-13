import { requireActor } from "@/features/identity/session";
import {
  getProgramDetail,
  updateProgram,
  updateProgramSchema,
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

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { id } = await context.params;
    const programId = requireUuidParam(id, "id");
    const actor = await requireActor(request);
    const supabase = createSupabaseRequestClient(request);

    const data = await getProgramDetail(actor, programId, { supabase });
    return jsonOk(data, { status: 200, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    assertAllowedOrigin(request);
    const { id } = await context.params;
    const programId = requireUuidParam(id, "id");
    const actor = await requireActor(request);
    const idempotencyKey = requireIdempotencyKey(request);
    const body = await parseJsonBody(request, updateProgramSchema);
    const supabase = createSupabaseRequestClient(request);

    const result = await updateProgram(actor, programId, body, {
      supabase,
      idempotencyKey,
      requestId,
    });

    return jsonOk(result.data, { status: result.status, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
