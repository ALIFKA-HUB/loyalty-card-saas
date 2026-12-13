import { MergeView } from "@/features/identity/merge-view";

export const dynamic = "force-dynamic";

interface MergePageProps {
  searchParams: Promise<{
    intent?: string | string[];
  }>;
}

function readSingleParam(
  value: string | string[] | undefined,
): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (Array.isArray(value) && typeof value[0] === "string") {
    const trimmed = value[0].trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

export default async function AccountMergePage({
  searchParams,
}: MergePageProps) {
  const resolved = await searchParams;
  const intentId = readSingleParam(resolved.intent);

  return <MergeView intentId={intentId} />;
}
