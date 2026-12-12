import { AccountPanel } from "@/features/identity/account-panel";
import { sanitizeRedirectPath } from "@/shared/server/http";
import { createSupabaseServerClient } from "@/shared/supabase/server";

export const dynamic = "force-dynamic";

interface AccountPageProps {
  searchParams: Promise<{
    error?: string | string[];
    next?: string | string[];
  }>;
}

function readSingleParam(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value[0];
  }
  return undefined;
}

export default async function AccountPage({ searchParams }: AccountPageProps) {
  const resolvedParams = await searchParams;
  const errorParam = readSingleParam(resolvedParams.error);
  const nextParam = readSingleParam(resolvedParams.next);
  const safeNext = sanitizeRedirectPath(nextParam, "/account");

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  const user = data.user;

  const isAuthenticated = Boolean(user);
  const isGuest = Boolean(user?.is_anonymous);
  const isVerified = Boolean(user && !user.is_anonymous && user.email_confirmed_at);
  const email = isVerified ? (user?.email ?? null) : null;
  const callbackError = errorParam === "auth_callback_failed";

  const panelKey = `${isVerified ? "verified" : isGuest ? "guest" : "anon"}:${email ?? ""}:${callbackError ? "err" : "ok"}`;

  return (
    <AccountPanel
      key={panelKey}
      initialAuthenticated={isAuthenticated}
      initialGuest={isGuest}
      initialVerified={isVerified}
      initialEmail={email}
      safeNext={safeNext}
      callbackError={callbackError}
    />
  );
}
