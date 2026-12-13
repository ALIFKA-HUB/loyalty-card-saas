import Link from "next/link";
import { redirect } from "next/navigation";
import { CashierDoneView } from "@/features/checkout/cashier-done-view";
import {
  getClaimedScanForCashier,
  readScan,
} from "@/features/checkout/scan";
import type { Actor, StaffAssignment } from "@/features/identity/session";
import type { ScanStatus } from "@/shared/client/checkout-types";
import type { ProgramMode } from "@/shared/client/program-types";
import { AppHttpError } from "@/shared/server/http";
import { createSupabaseServerClient } from "@/shared/supabase/server";
import { Action } from "@/shared/ui/action";
import { StatusBanner } from "@/shared/ui/status-banner";

export const dynamic = "force-dynamic";

interface CashierDonePageProps {
  params: Promise<{ scan: string }>;
  searchParams: Promise<{ outlet?: string | string[] }>;
}

function readSingleParam(value: string | string[] | undefined): string | null {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0];
  }
  return null;
}

export default async function CashierDonePage({
  params,
  searchParams,
}: CashierDonePageProps) {
  const { scan } = await params;
  const resolvedQuery = await searchParams;
  const outletId = readSingleParam(resolvedQuery.outlet);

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
            Masuk dengan akun terverifikasi Anda untuk melihat hasil transaksi.
          </p>
          <Action asChild fullWidth>
            <Link
              href={`/account?next=${encodeURIComponent(`/cashier/${scan}/done`)}`}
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

  let scanStatus: ScanStatus | null = null;
  let errorMessage: string | null = null;
  let mode: ProgramMode = "stamp_item";
  let resolvedOutletId = outletId;

  try {
    scanStatus = await readScan(actor, scan, { supabase });
    if (scanStatus.state === "committed") {
      try {
        const detail = await getClaimedScanForCashier(actor, scan, { supabase });
        mode = detail.mode;
        resolvedOutletId = resolvedOutletId ?? detail.outlet_id;
      } catch {
        // Mode default tetap aman bila detail klaim tidak tersedia.
      }
    }
  } catch (error) {
    if (error instanceof AppHttpError) {
      errorMessage = error.message;
    } else {
      throw error;
    }
  }

  if (!scanStatus) {
    return (
      <div className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
        <StatusBanner
          tone="error"
          message={errorMessage ?? "Hasil transaksi tidak ditemukan."}
        />
        <Action asChild variant="primary" fullWidth>
          <Link href="/cashier" prefetch={false}>
            Kembali ke pemindai
          </Link>
        </Action>
      </div>
    );
  }

  if (scanStatus.state === "claimed") {
    redirect(`/cashier/${encodeURIComponent(scan)}`);
  }

  if (scanStatus.state !== "committed" || !scanStatus.result) {
    return (
      <div className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
        <StatusBanner
          tone="warning"
          message="Transaksi belum tercatat. Kembali ke pemindai untuk memulai sesi baru."
        />
        <Action asChild variant="primary" fullWidth>
          <Link href="/cashier" prefetch={false}>
            Kembali ke pemindai
          </Link>
        </Action>
      </div>
    );
  }

  return (
    <CashierDoneView
      result={scanStatus.result}
      mode={mode}
      outletId={resolvedOutletId}
    />
  );
}
