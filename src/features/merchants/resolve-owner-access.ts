import "server-only";
import type { OwnerAccessStatus } from "@/features/merchants/outlets-view";
import { createSupabaseServerClient } from "@/shared/supabase/server";

export async function resolveOwnerAccess(): Promise<{
  accessStatus: OwnerAccessStatus;
  userEmail: string | null;
}> {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  const user = data.user;

  const isVerified = Boolean(
    user && !user.is_anonymous && user.email_confirmed_at,
  );
  const userEmail = isVerified ? (user?.email ?? null) : null;

  if (!isVerified || !user) {
    return { accessStatus: "unauthenticated", userEmail: null };
  }

  const { data: ownerRows } = await supabase
    .from("staff")
    .select("id")
    .eq("user_id", user.id)
    .eq("active", true)
    .eq("role", "owner")
    .limit(1);

  return {
    accessStatus: (ownerRows?.length ?? 0) > 0 ? "authorized" : "forbidden",
    userEmail,
  };
}
