import Link from "next/link";
import { getClaimedScanForCashier } from "@/features/checkout/scan";
import type { Actor, StaffAssignment } from "@/features/identity/session";
import type { CashierClaimedScanDetail } from "@/shared/client/checkout-types";
import { formatDateTimeId } from "@/shared/client/format";
import {
  formatRuleSummary,
  unitLabelForMode,
} from "@/shared/client/program-types";
import { AppHttpError } from "@/shared/server/http";
import { createSupabaseServerClient } from "@/shared/supabase/server";
import { Action } from "@/shared/ui/action";
import { StatusBanner } from "@/shared/ui/status-banner";

export const dynamic = "force-dynamic";

interface CashierScanPageProps {
  params: Promise<{ scan: string }>;
}

export default async function CashierClaimedScanPage({
  params,
}: CashierScanPageProps) {
  const { scan } = await params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isVerified = Boolean(
    user && !user.is_anonymous && user.email_confirmed_at,
  );

  if (!isVerified || !user) {
    return (
      <div className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
        <section className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6">
          <h1 tabIndex={-1} className="type-screen-title text-[var(--text)]">
            Masuk sebagai kasir
          </h1>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            Masuk dengan akun terverifikasi Anda untuk membuka sesi transaksi
            kasir.
          </p>
          <Action asChild fullWidth>
            <Link
              href={`/account?next=${encodeURIComponent(`/cashier/${scan}`)}`}
              prefetch={false}
            >
              Masuk ke akun
            </Link>
          </Action>
        </section>
      </div>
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

  const actor: Actor = {
    user_id: user.id,
    role: staff.some((item) => item.role === "owner") ? "owner" : "cashier",
    is_guest: false,
    is_verified: true,
    email: user.email ?? null,
    is_admin: false,
    staff,
  };

  let claimed: CashierClaimedScanDetail | null = null;
  let errorMessage: string | null = null;

  try {
    claimed = await getClaimedScanForCashier(actor, scan, { supabase });
  } catch (error) {
    if (error instanceof AppHttpError) {
      errorMessage = error.message;
    } else {
      throw error;
    }
  }

  if (!claimed) {
    return (
      <div className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
        <StatusBanner
          tone="error"
          message={
            errorMessage ??
            "Sesi scan tidak ditemukan atau sudah tidak berlaku."
          }
        />
        <Action asChild variant="primary" fullWidth>
          <Link href="/cashier" prefetch={false}>
            Kembali ke pemindai
          </Link>
        </Action>
      </div>
    );
  }

  const unitLabel = unitLabelForMode(claimed.mode);

  return (
    <div className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <p className="type-caption text-[var(--secondary)]">
          {claimed.outlet_name}
        </p>
        <h1 tabIndex={-1} className="type-screen-title text-[var(--text)]">
          {claimed.merchant_name}
        </h1>
      </header>

      <section className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-[16px] leading-[24px] font-semibold text-[var(--text)]">
            {claimed.purpose === "redeem" && claimed.reward
              ? `Tukar ${claimed.reward.name}`
              : claimed.mode === "points"
                ? "Catat perolehan poin"
                : "Catat perolehan stamp"}
          </span>
          <span className="type-caption rounded-full border border-[var(--divider)] bg-[var(--canvas)] px-3 py-1 font-semibold text-[var(--text)]">
            {claimed.state === "committed" ? "Selesai" : "Sesi diklaim"}
          </span>
        </div>

        <dl className="grid grid-cols-1 gap-3 border-t border-[var(--divider)] pt-4 sm:grid-cols-2">
          <div>
            <dt className="type-caption text-[var(--secondary)]">
              Saldo pelanggan saat ini
            </dt>
            <dd className="text-[20px] leading-[28px] font-bold tabular-nums text-[var(--text)]">
              {claimed.balance} {unitLabel}
            </dd>
          </div>
          <div>
            <dt className="type-caption text-[var(--secondary)]">
              Aturan program
            </dt>
            <dd className="text-[15px] leading-[22px] font-semibold text-[var(--text)]">
              {formatRuleSummary(claimed.mode, claimed.step_idr)}
            </dd>
          </div>
          {claimed.reward ? (
            <div>
              <dt className="type-caption text-[var(--secondary)]">
                Biaya hadiah
              </dt>
              <dd className="text-[15px] leading-[22px] font-semibold tabular-nums text-[var(--text)]">
                {claimed.reward.cost} {unitLabel}
              </dd>
            </div>
          ) : null}
          <div>
            <dt className="type-caption text-[var(--secondary)]">
              Batas waktu klaim
            </dt>
            <dd className="text-[15px] leading-[22px] font-semibold tabular-nums text-[var(--text)]">
              {formatDateTimeId(claimed.claim_until)}
            </dd>
          </div>
        </dl>

        <p className="type-caption text-[var(--secondary)]">
          QR pelanggan telah dikunci untuk kasir ini. Pencatatan struk transaksi
          tersedia pada tahap berikutnya.
        </p>

        <Action asChild variant="secondary" fullWidth>
          <Link
            href={`/cashier?outlet=${encodeURIComponent(claimed.outlet_id)}`}
            prefetch={false}
          >
            Kembali ke pemindai
          </Link>
        </Action>
      </section>
    </div>
  );
}
