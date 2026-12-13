import { NextResponse } from "next/server";
import { z } from "zod";
import {
  bindMergeIntentWithProof,
  clearMergeProofCookie,
  readMergeProofCookie,
} from "@/features/identity/merge";
import {
  AppHttpError,
  NO_STORE_HEADERS,
  sanitizeRedirectPath,
} from "@/shared/server/http";
import {
  clearMergeTargetCookies,
  createSupabaseMergeTargetRequestClient,
  createSupabaseRequestClient,
} from "@/shared/supabase/server";

const emailOtpTypeSchema = z.enum([
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
]);

const uuidSchema = z.string().uuid();

function buildErrorRedirect(
  request: Request,
  origin: string,
  clearTarget: boolean,
  clearProof: boolean,
  errorCode = "auth_callback_failed",
): NextResponse {
  const failureUrl = new URL(
    `/account?error=${encodeURIComponent(errorCode)}`,
    origin,
  );
  const response = NextResponse.redirect(failureUrl, {
    headers: NO_STORE_HEADERS,
  });
  if (clearTarget) {
    clearMergeTargetCookies(request, response.headers);
  }
  if (clearProof) {
    clearMergeProofCookie(request, response.headers);
  }
  return response;
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  const tokenHash = requestUrl.searchParams.get("token_hash");
  const typeParam = requestUrl.searchParams.get("type");
  const rawMergeIntent = requestUrl.searchParams.get("merge_intent")?.trim();
  const safeNext = sanitizeRedirectPath(
    requestUrl.searchParams.get("next"),
    rawMergeIntent ? `/account/merge?intent=${rawMergeIntent}` : "/wallet",
  );

  const isMergeFlow = Boolean(rawMergeIntent);
  if (isMergeFlow && !uuidSchema.safeParse(rawMergeIntent).success) {
    return buildErrorRedirect(request, requestUrl.origin, true, false);
  }

  const successUrl = new URL(safeNext, requestUrl.origin);

  const response = NextResponse.redirect(successUrl, {
    headers: NO_STORE_HEADERS,
  });

  const supabase = isMergeFlow
    ? createSupabaseMergeTargetRequestClient(request, response.headers)
    : createSupabaseRequestClient(request, response.headers);

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      return buildErrorRedirect(
        request,
        requestUrl.origin,
        isMergeFlow,
        false,
      );
    }
  } else if (tokenHash && typeParam) {
    const parsedType = emailOtpTypeSchema.safeParse(typeParam);
    if (!parsedType.success) {
      return buildErrorRedirect(
        request,
        requestUrl.origin,
        isMergeFlow,
        false,
      );
    }

    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: parsedType.data,
    });
    if (error) {
      return buildErrorRedirect(
        request,
        requestUrl.origin,
        isMergeFlow,
        false,
      );
    }
  } else {
    return buildErrorRedirect(request, requestUrl.origin, isMergeFlow, false);
  }

  if (isMergeFlow && rawMergeIntent) {
    try {
      const { rawProof } = readMergeProofCookie(request, rawMergeIntent);
      await bindMergeIntentWithProof(supabase, rawMergeIntent, rawProof);
    } catch (error) {
      const expired =
        error instanceof AppHttpError && error.status === 410;
      return buildErrorRedirect(
        request,
        requestUrl.origin,
        true,
        expired,
        expired ? "merge_expired" : "auth_callback_failed",
      );
    }
  }

  return response;
}
