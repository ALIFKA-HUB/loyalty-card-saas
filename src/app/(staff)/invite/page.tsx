import { InviteView } from "@/features/merchants/invite-view";
import { createSupabaseServerClient } from "@/shared/supabase/server";

export const dynamic = "force-dynamic";

export default async function InvitePage() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  const user = data.user;

  const isVerified = Boolean(
    user && !user.is_anonymous && user.email_confirmed_at,
  );
  const userEmail = isVerified ? (user?.email ?? null) : null;

  return <InviteView isVerified={isVerified} userEmail={userEmail} />;
}
