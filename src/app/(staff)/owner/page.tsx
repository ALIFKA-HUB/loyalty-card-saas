import { resolveOwnerAccess } from "@/features/merchants/resolve-owner-access";
import { OwnerDashboardView } from "@/features/reports/owner-dashboard-view";

export const dynamic = "force-dynamic";

export default async function OwnerDashboardPage({
  searchParams,
}: {
  searchParams?: Promise<{ month?: string; outlet_id?: string }>;
}) {
  const { accessStatus, userEmail } = await resolveOwnerAccess();
  const params = searchParams ? await searchParams : {};

  return (
    <OwnerDashboardView
      accessStatus={accessStatus}
      userEmail={userEmail}
      initialMonth={typeof params.month === "string" ? params.month : undefined}
      initialOutletId={
        typeof params.outlet_id === "string" ? params.outlet_id : undefined
      }
    />
  );
}
