import { ProgramSettingsView } from "@/features/merchants/program-settings-view";
import { resolveOwnerAccess } from "@/features/merchants/resolve-owner-access";

export const dynamic = "force-dynamic";

export default async function OwnerProgramPage() {
  const { accessStatus, userEmail } = await resolveOwnerAccess();

  return (
    <ProgramSettingsView accessStatus={accessStatus} userEmail={userEmail} />
  );
}
