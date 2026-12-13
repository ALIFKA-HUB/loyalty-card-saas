import { notFound } from "next/navigation";
import { resolveOwnerAccess } from "@/features/merchants/resolve-owner-access";
import { normalizeSetupStep } from "@/features/merchants/setup-step";
import { SetupWizardView } from "@/features/merchants/setup-wizard-view";

export const dynamic = "force-dynamic";

interface SetupStepPageProps {
  params: Promise<{ step: string }>;
}

export default async function OwnerSetupStepPage({
  params,
}: SetupStepPageProps) {
  const { step: rawStep } = await params;
  const step = normalizeSetupStep(rawStep);
  if (!step) {
    notFound();
  }

  const { accessStatus, userEmail } = await resolveOwnerAccess();

  return (
    <SetupWizardView
      step={step}
      accessStatus={accessStatus}
      userEmail={userEmail}
    />
  );
}
