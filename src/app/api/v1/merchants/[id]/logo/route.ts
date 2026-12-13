import { requireActor } from "@/features/identity/session";
import { uploadMerchantLogo } from "@/features/merchants/brand";
import {
  AppHttpError,
  assertAllowedOrigin,
  getRequestId,
  jsonError,
  jsonOk,
} from "@/shared/server/http";
import {
  requireIdempotencyKey,
  requireUuidParam,
} from "@/shared/server/idempotency";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const requestId = getRequestId(request);
  try {
    assertAllowedOrigin(request);
    const { id } = await context.params;
    const merchantId = requireUuidParam(id, "id");
    const actor = await requireActor(request);
    requireIdempotencyKey(request);

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      throw new AppHttpError(
        400,
        "INVALID_INPUT",
        "Format unggahan multipart tidak valid.",
        { fields: { file: "Gunakan multipart/form-data dengan kolom file." } },
      );
    }

    const fileEntry = formData.get("file");
    if (!(fileEntry instanceof File)) {
      throw new AppHttpError(
        400,
        "INVALID_INPUT",
        "Berkas logo wajib disertakan.",
        { fields: { file: "Pilih berkas PNG atau WebP untuk diunggah." } },
      );
    }

    const supabase = createSupabaseRequestClient(request);
    const data = await uploadMerchantLogo(actor, merchantId, fileEntry, {
      supabase,
    });

    return jsonOk(data, { status: 200, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
