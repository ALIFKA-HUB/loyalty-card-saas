import { getPublicProgramBySlug } from "@/features/merchants/program";
import { getRequestId, jsonError, jsonOk } from "@/shared/server/http";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const requestId = getRequestId(request);
  try {
    const { slug } = await context.params;
    const supabase = createSupabaseRequestClient(request);
    const data = await getPublicProgramBySlug(slug, { supabase });

    return jsonOk(data, { status: 200, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
