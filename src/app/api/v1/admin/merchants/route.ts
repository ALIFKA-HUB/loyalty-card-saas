import { requireActor } from "@/features/identity/session";
import {
  adminMerchantStateSchema,
  createMerchantSchema,
  createMerchantWithInvite,
  listAdminMerchants,
} from "@/features/operations/billing";
import {
  AppHttpError,
  assertAllowedOrigin,
  getRequestId,
  jsonError,
  jsonList,
  jsonOk,
  parseJsonBody,
} from "@/shared/server/http";
import {
  decodeCursor,
  parsePageLimit,
  requireIdempotencyKey,
} from "@/shared/server/idempotency";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const actor = await requireActor(request);
    const { searchParams } = new URL(request.url);
    const rawState = searchParams.get("state")?.trim() || null;

    let state: "draft" | "active" | "closing" | "archived" | null = null;
    if (rawState) {
      const parsedState = adminMerchantStateSchema.safeParse(rawState);
      if (!parsedState.success) {
        throw new AppHttpError(400, "INVALID_INPUT", "Status merek tidak valid.", {
          fields: { state: "Status harus draft, active, closing, atau archived." },
        });
      }
      state = parsedState.data;
    }

    const cursor = decodeCursor(searchParams.get("cursor")?.trim() || null);
    const limit = parsePageLimit(searchParams.get("limit")?.trim() || null);
    const supabase = createSupabaseRequestClient(request);

    const { items, nextCursor } = await listAdminMerchants(
      actor,
      { state, cursor, limit },
      { supabase },
    );

    return jsonList(items, nextCursor, { requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = getRequestId(request);
  try {
    assertAllowedOrigin(request);
    const actor = await requireActor(request);
    const idempotencyKey = requireIdempotencyKey(request);
    const body = await parseJsonBody(request, createMerchantSchema);
    const supabase = createSupabaseRequestClient(request);

    const result = await createMerchantWithInvite(actor, body, {
      supabase,
      idempotencyKey,
      requestId,
    });

    return jsonOk(result.data, { status: result.status, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
