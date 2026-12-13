import {
  AdminBillingView,
} from "@/features/operations/admin-billing-view";
import type { AdminAccessStatus } from "@/features/operations/admin-merchants-view";
import { createSupabaseServerClient } from "@/shared/supabase/server";

export const dynamic = "force-dynamic";

export default async function AdminBillingPage() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  const user = data.user;

  const isVerified = Boolean(
    user && !user.is_anonymous && user.email_confirmed_at,
  );
  const userEmail = isVerified ? (user?.email ?? null) : null;

  let accessStatus: AdminAccessStatus = "unauthenticated";
  if (isVerified && user) {
    const { data: adminRows } = await supabase
      .from("platform_admins")
      .select("id")
      .eq("user_id", user.id)
      .eq("active", true)
      .limit(1);

    accessStatus =
      (adminRows?.length ?? 0) > 0 ? "authorized" : "forbidden";
  }

  return (
    <AdminBillingView accessStatus={accessStatus} userEmail={userEmail} />
  );
}
