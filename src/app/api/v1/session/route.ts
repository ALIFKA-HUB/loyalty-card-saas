import { z } from "zod";
import { requireActor, requireVerified } from "@/features/identity/session";
import {
  assertAllowedOrigin,
  getRequestId,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/shared/server/http";

const postSessionSchema = z
  .object({
    check_verified: z.boolean().optional(),
  })
  .strict();

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const actor = await requireActor(request);
    return jsonOk({ actor }, { requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    assertAllowedOrigin(request);
    const actor = await requireActor(request);
    const body = await parseJsonBody(request, postSessionSchema);

    if (body.check_verified === true) {
      requireVerified(actor);
    }

    return jsonOk({ actor }, { requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
