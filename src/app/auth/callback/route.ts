import { NextResponse } from "next/server";
import { z } from "zod";
import { NO_STORE_HEADERS, sanitizeRedirectPath } from "@/shared/server/http";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

const emailOtpTypeSchema = z.enum([
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
]);

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  const tokenHash = requestUrl.searchParams.get("token_hash");
  const typeParam = requestUrl.searchParams.get("type");
  const safeNext = sanitizeRedirectPath(
    requestUrl.searchParams.get("next"),
    "/wallet",
  );

  const failureUrl = new URL(
    "/account?error=auth_callback_failed",
    requestUrl.origin,
  );
  const successUrl = new URL(safeNext, requestUrl.origin);

  if (code) {
    const response = NextResponse.redirect(successUrl, {
      headers: NO_STORE_HEADERS,
    });
    const supabase = createSupabaseRequestClient(request, response.headers);
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (error) {
      return NextResponse.redirect(failureUrl, { headers: NO_STORE_HEADERS });
    }
    return response;
  }

  if (tokenHash && typeParam) {
    const parsedType = emailOtpTypeSchema.safeParse(typeParam);
    if (!parsedType.success) {
      return NextResponse.redirect(failureUrl, { headers: NO_STORE_HEADERS });
    }

    const response = NextResponse.redirect(successUrl, {
      headers: NO_STORE_HEADERS,
    });
    const supabase = createSupabaseRequestClient(request, response.headers);
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: parsedType.data,
    });

    if (error) {
      return NextResponse.redirect(failureUrl, { headers: NO_STORE_HEADERS });
    }
    return response;
  }

  return NextResponse.redirect(failureUrl, { headers: NO_STORE_HEADERS });
}
