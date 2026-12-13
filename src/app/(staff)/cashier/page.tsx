import { listCashierOutlets } from "@/features/checkout/scan";
import { CashierScannerView } from "@/features/checkout/cashier-scanner-view";
import type { Actor, StaffAssignment } from "@/features/identity/session";
import { createSupabaseServerClient } from "@/shared/supabase/server";

export const dynamic = "force-dynamic";

interface CashierPageProps {
  searchParams?: Promise<{ outlet?: string }>;
}

export default async function CashierPage({ searchParams }: CashierPageProps) {
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isVerified = Boolean(
    user && !user.is_anonymous && user.email_confirmed_at,
  );
  const userEmail = isVerified ? (user?.email ?? null) : null;

  if (!isVerified || !user) {
    return (
      <CashierScannerView
        accessStatus="unauthenticated"
        userEmail={null}
        outlets={[]}
      />
    );
  }

  const { data: staffRows } = await supabase
    .from("staff")
    .select("id, merchant_id, outlet_id, role")
    .eq("user_id", user.id)
    .eq("active", true);

  const staff: StaffAssignment[] = (staffRows ?? []).flatMap((row) => {
    if (row.role === "owner" || row.role === "cashier") {
      return [
        {
          staff_id: row.id,
          merchant_id: row.merchant_id,
          outlet_id: row.outlet_id,
          role: row.role,
        },
      ];
    }
    return [];
  });

  if (staff.length === 0) {
    return (
      <CashierScannerView
        accessStatus="empty"
        userEmail={userEmail}
        outlets={[]}
      />
    );
  }

  const actor: Actor = {
    user_id: user.id,
    role: staff.some((item) => item.role === "owner") ? "owner" : "cashier",
    is_guest: false,
    is_verified: true,
    email: userEmail,
    is_admin: false,
    staff,
  };

  const outlets = await listCashierOutlets(actor, { supabase });

  return (
    <CashierScannerView
      accessStatus={outlets.length > 0 ? "authorized" : "empty"}
      userEmail={userEmail}
      outlets={outlets}
      initialOutletId={resolvedSearchParams?.outlet ?? null}
    />
  );
}
