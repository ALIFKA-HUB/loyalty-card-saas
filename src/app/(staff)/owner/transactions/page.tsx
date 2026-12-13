import { resolveOwnerAccess } from "@/features/merchants/resolve-owner-access";
import { OwnerTransactionsView } from "@/features/operations/owner-transactions-view";

export const dynamic = "force-dynamic";

export default async function OwnerTransactionsPage() {
  const { accessStatus, userEmail } = await resolveOwnerAccess();

  return (
    <OwnerTransactionsView accessStatus={accessStatus} userEmail={userEmail} />
  );
}
