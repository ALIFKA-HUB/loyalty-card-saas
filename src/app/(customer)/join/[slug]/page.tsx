import Link from "next/link";
import type { Actor } from "@/features/identity/session";
import { getPublicProgramBySlug } from "@/features/merchants/program";
import { getWallet } from "@/features/wallet/cards";
import { JoinCardView } from "@/features/wallet/join-card-view";
import type { PublicProgramProfile } from "@/shared/client/wallet-types";
import { AppHttpError } from "@/shared/server/http";
import { createSupabaseServerClient } from "@/shared/supabase/server";
import { Action } from "@/shared/ui/action";

export const dynamic = "force-dynamic";

interface JoinPageProps {
  params: Promise<{ slug: string }>;
}

export default async function JoinPage({ params }: JoinPageProps) {
  const { slug } = await params;
  const supabase = await createSupabaseServerClient();

  let program: PublicProgramProfile | null = null;
  try {
    program = await getPublicProgramBySlug(slug, { supabase });
  } catch (error) {
    if (!(error instanceof AppHttpError && error.status === 404)) {
      throw error;
    }
  }

  if (!program) {
    return (
      <div className="min-h-dvh bg-[var(--canvas)] text-[var(--text)]">
        <main className="mx-auto flex w-full max-w-[480px] flex-col gap-6 px-4 pt-10 pb-10 sm:px-6">
          <section className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6">
            <h1 tabIndex={-1} className="type-screen-title text-[var(--text)]">
              Program tidak ditemukan
            </h1>
            <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
              Tautan pendaftaran ini tidak aktif atau sudah kedaluwarsa. Periksa
              kembali QR pendaftaran di kedai.
            </p>
            <Action asChild fullWidth>
              <Link href="/wallet" prefetch={false}>
                Buka dompet
              </Link>
            </Action>
          </section>
        </main>
      </div>
    );
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  let existingCardId: string | null = null;
  let mergedWallet = false;

  if (user) {
    const actor: Actor = {
      user_id: user.id,
      role: "customer",
      is_guest: Boolean(user.is_anonymous),
      is_verified: !user.is_anonymous && Boolean(user.email_confirmed_at),
      email: user.email ?? null,
      is_admin: false,
      staff: [],
    };

    try {
      const wallet = await getWallet(actor, { supabase });
      const existing = [...wallet.cards, ...wallet.archived].find(
        (card) => card.merchant_id === program.merchant_id,
      );
      existingCardId = existing?.id ?? null;
    } catch (error) {
      if (error instanceof AppHttpError && error.status === 403) {
        mergedWallet = true;
      } else {
        throw error;
      }
    }
  }

  return (
    <JoinCardView
      program={program}
      hasSession={Boolean(user)}
      existingCardId={existingCardId}
      mergedWallet={mergedWallet}
    />
  );
}
