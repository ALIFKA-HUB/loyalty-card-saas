import {
  OutletsView,
  type OwnerAccessStatus,
} from "@/features/merchants/outlets-view";
import { createSupabaseServerClient } from "@/shared/supabase/server";

export const dynamic = "force-dynamic";

export default async function OwnerOutletsPage() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  const user = data.user;

  const isVerified = Boolean(
    user && !user.is_anonymous && user.email_confirmed_at,
  );
  const userEmail = isVerified ? (user?.email ?? null) : null;

  let accessStatus: OwnerAccessStatus = "unauthenticated";
  if (isVerified && user) {
    const { data: ownerRows } = await supabase
      .from("staff")
      .select("id")
      .eq("user_id", user.id)
      .eq("active", true)
      .eq("role", "owner")
      .limit(1);

    accessStatus =
      (ownerRows?.length ?? 0) > 0 ? "authorized" : "forbidden";
  }

  return <OutletsView accessStatus={accessStatus} userEmail={userEmail} />;
}
