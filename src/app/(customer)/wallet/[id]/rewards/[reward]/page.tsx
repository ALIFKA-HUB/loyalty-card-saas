import Link from "next/link";
import { redirect } from "next/navigation";
import type { Actor } from "@/features/identity/session";
import { getCardDetail } from "@/features/wallet/cards";
import { RewardConsentView } from "@/features/wallet/reward-consent-view";
import type { CardDetailResponse } from "@/shared/client/wallet-types";
import { AppHttpError } from "@/shared/server/http";
import { createSupabaseServerClient } from "@/shared/supabase/server";
import { Action } from "@/shared/ui/action";

export const dynamic = "force-dynamic";

interface RewardConsentPageProps {
  params: Promise<{ id: string; reward: string }>;
  searchParams: Promise<{ changed?: string | string[] }>;
}

function isChangedParam(value: string | string[] | undefined): boolean {
  if (typeof value === "string") {
    return value === "1" || value === "true";
  }
  if (Array.isArray(value)) {
    return value[0] === "1" || value[0] === "true";
  }
  return false;
}

export default async function RewardConsentPage({
  params,
  searchParams,
}: RewardConsentPageProps) {
  const { id, reward } = await params;
  const resolvedSearch = await searchParams;
  const initialChangedNotice = isChangedParam(resolvedSearch.changed);

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(
      `/account?next=${encodeURIComponent(`/wallet/${id}/rewards/${reward}`)}`,
    );
  }

  const actor: Actor = {
    user_id: user.id,
    role: "customer",
    is_guest: Boolean(user.is_anonymous),
    is_verified: !user.is_anonymous && Boolean(user.email_confirmed_at),
    email: user.email ?? null,
    is_admin: false,
    staff: [],
  };

  let detail: CardDetailResponse | null = null;
  try {
    detail = await getCardDetail(actor, id, { supabase });
  } catch (error) {
    if (
      !(
        error instanceof AppHttpError &&
        (error.status === 404 || error.status === 403 || error.status === 400)
      )
    ) {
      throw error;
    }
  }

  if (!detail) {
    return (
      <div className="min-h-dvh bg-[var(--canvas)] text-[var(--text)]">
        <main className="mx-auto flex w-full max-w-[480px] flex-col gap-6 px-4 pt-10 pb-10 sm:px-6">
          <section className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6">
            <h1 tabIndex={-1} className="type-screen-title text-[var(--text)]">
              Kartu tidak ditemukan
            </h1>
            <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
              Kartu ini tidak tersedia di dompet Anda.
            </p>
            <Action asChild fullWidth>
              <Link href="/wallet" prefetch={false}>
                Kembali ke dompet
              </Link>
            </Action>
          </section>
        </main>
      </div>
    );
  }

  return (
    <RewardConsentView
      initialDetail={detail}
      rewardId={reward}
      isGuest={actor.is_guest}
      initialChangedNotice={initialChangedNotice}
    />
  );
}
