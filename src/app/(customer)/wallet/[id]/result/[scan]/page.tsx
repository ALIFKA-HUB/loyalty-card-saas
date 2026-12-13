import Link from "next/link";
import { redirect } from "next/navigation";
import { readScan } from "@/features/checkout/scan";
import type { Actor } from "@/features/identity/session";
import { getCardDetail } from "@/features/wallet/cards";
import { WalletResultView } from "@/features/wallet/wallet-result-view";
import type { ScanStatus } from "@/shared/client/checkout-types";
import type { CardDetailResponse } from "@/shared/client/wallet-types";
import { AppHttpError } from "@/shared/server/http";
import { createSupabaseServerClient } from "@/shared/supabase/server";
import { Action } from "@/shared/ui/action";

export const dynamic = "force-dynamic";

interface WalletResultPageProps {
  params: Promise<{ id: string; scan: string }>;
}

export default async function WalletResultPage({
  params,
}: WalletResultPageProps) {
  const { id, scan } = await params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(
      `/account?next=${encodeURIComponent(`/wallet/${id}/result/${scan}`)}`,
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
  let scanStatus: ScanStatus | null = null;

  try {
    detail = await getCardDetail(actor, id, { supabase });
    scanStatus = await readScan(actor, scan, { supabase });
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

  if (!detail || !scanStatus) {
    return (
      <div className="min-h-dvh bg-[var(--canvas)] text-[var(--text)]">
        <main className="mx-auto flex w-full max-w-[480px] flex-col gap-6 px-4 pt-10 pb-10 sm:px-6">
          <section className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6">
            <h1 tabIndex={-1} className="type-screen-title text-[var(--text)]">
              Hasil transaksi tidak ditemukan
            </h1>
            <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
              Kartu atau sesi scan ini tidak tersedia pada dompet Anda.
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
    <WalletResultView
      detail={detail}
      initialScanStatus={scanStatus}
      isGuest={actor.is_guest}
    />
  );
}
