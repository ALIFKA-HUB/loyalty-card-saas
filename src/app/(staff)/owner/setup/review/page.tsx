import { resolveOwnerAccess } from "@/features/merchants/resolve-owner-access";
import { SetupReviewView } from "@/features/merchants/setup-review-view";

export const dynamic = "force-dynamic";

export default async function OwnerSetupReviewPage() {
  const { accessStatus, userEmail } = await resolveOwnerAccess();

  return (
    <SetupReviewView accessStatus={accessStatus} userEmail={userEmail} />
  );
}
