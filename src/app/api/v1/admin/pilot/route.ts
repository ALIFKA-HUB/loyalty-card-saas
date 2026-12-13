import { requireActor } from "@/features/identity/session";
import { pilotCohort } from "@/features/reports/cohorts";
import { AppHttpError, getRequestId, jsonError, jsonOk } from "@/shared/server/http";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export async function GET(request: Request) {
  const requestId = getRequestId(request);
  try {
    const actor = await requireActor(request);
    const { searchParams } = new URL(request.url);
    const rawCohort = searchParams.get("cohort")?.trim() || "1";
    const parsedCohort = Number(rawCohort);
    if (!Number.isInteger(parsedCohort) || parsedCohort < 1) {
      throw new AppHttpError(400, "INVALID_INPUT", "Nomor kelompok harus mulai dari 1.", {
        fields: { cohort: "Gunakan bilangan bulat mulai 1." },
      });
    }

    const supabase = createSupabaseRequestClient(request);
    const report = await pilotCohort(actor, parsedCohort, { supabase });

    return jsonOk(report, { status: 200, requestId });
  } catch (error) {
    return jsonError(error, requestId);
  }
}
