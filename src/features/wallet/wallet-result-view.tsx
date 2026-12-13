"use client";

import {
  ArrowClockwiseIcon,
  CheckCircleIcon,
  ClockCounterClockwiseIcon,
  GiftIcon,
  ShieldCheckIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { CardPreview } from "@/features/merchants/card-preview";
import { requestJson } from "@/shared/client/api";
import type { ScanStatus } from "@/shared/client/checkout-types";
import { formatDateTimeId } from "@/shared/client/format";
import { unitLabelForMode } from "@/shared/client/program-types";
import type { CardDetailResponse } from "@/shared/client/wallet-types";
import { Action } from "@/shared/ui/action";
import { StatusBanner } from "@/shared/ui/status-banner";

export interface WalletResultViewProps {
  detail: CardDetailResponse;
  initialScanStatus: ScanStatus;
  isGuest: boolean;
}

export function WalletResultView({
  detail,
  initialScanStatus,
  isGuest,
}: WalletResultViewProps): ReactElement {
  const router = useRouter();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [recheckedStatus, setRecheckedStatus] = useState<ScanStatus | null>(
    null,
  );
  const scanStatus =
    recheckedStatus &&
    recheckedStatus.id === initialScanStatus.id &&
    initialScanStatus.state !== "committed"
      ? recheckedStatus
      : initialScanStatus;
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, [scanStatus.state]);

  async function handleRecheck(): Promise<void> {
    if (checking) {
      return;
    }
    setChecking(true);
    setCheckError(null);

    const res = await requestJson<ScanStatus>(
      `/api/v1/scan-sessions/${encodeURIComponent(scanStatus.id)}`,
    );
    setChecking(false);

    if (!res.ok) {
      setCheckError(res.message);
      return;
    }
    setRecheckedStatus(res.data);
    if (res.data.state === "committed") {
      router.refresh();
    }
  }

  const { card, rewards } = detail;
  const unitLabel = unitLabelForMode(card.mode);
  const result = scanStatus.result;

  if (scanStatus.state !== "committed" || !result) {
    const isWaiting =
      scanStatus.state === "open" || scanStatus.state === "claimed";

    return (
      <div className="min-h-dvh bg-[var(--canvas)] text-[var(--text)]">
        <main className="safe-area-bottom mx-auto flex w-full max-w-[480px] flex-col gap-6 px-4 pt-8 pb-12 sm:px-6">
          <header className="flex flex-col gap-1.5">
            <p className="type-caption font-semibold text-[var(--secondary)]">
              {card.merchant_name}
            </p>
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="type-screen-title text-[var(--text)]"
            >
              {isWaiting
                ? "Sedang memeriksa transaksi"
                : "Sesi scan belum selesai"}
            </h1>
            <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
              {isWaiting
                ? "Transaksi belum dikonfirmasi oleh kasir. Periksa status setelah kasir menyelesaikan struk."
                : "Sesi QR ini kedaluwarsa atau dibatalkan sebelum transaksi tercatat."}
            </p>
          </header>

          {checkError ? (
            <StatusBanner tone="error" message={checkError} />
          ) : null}

          <div className="flex flex-col gap-3">
            {isWaiting ? (
              <Action
                variant="primary"
                fullWidth
                pending={checking}
                pendingLabel="Memeriksa…"
                onClick={() => void handleRecheck()}
              >
                <ArrowClockwiseIcon
                  size={20}
                  weight="regular"
                  aria-hidden="true"
                />
                <span>Cek status</span>
              </Action>
            ) : (
              <Action asChild variant="primary" fullWidth>
                <Link href={`/wallet/${card.id}/qr`} prefetch={false}>
                  <span>Buat QR baru</span>
                </Link>
              </Action>
            )}

            <Action asChild variant="secondary" fullWidth>
              <Link href="/wallet" prefetch={false}>
                <span>Kembali ke dompet</span>
              </Link>
            </Action>
          </div>
        </main>
      </div>
    );
  }

  const nextReward = card.next_reward;
  const rewardReady = Boolean(
    nextReward && result.balance_after >= nextReward.cost,
  );

  const isCombined = result.spent > 0 && result.earned > 0;
  const isRedeemOnly = result.spent > 0 && result.earned === 0;
  const rewardLabel = result.reward_name ?? "hadiah";

  return (
    <div className="min-h-dvh bg-[var(--canvas)] text-[var(--text)]">
      <main className="safe-area-bottom mx-auto flex w-full max-w-[480px] flex-col gap-6 px-4 pt-8 pb-12 sm:px-6">
        <div
          aria-live="polite"
          className="flex flex-col items-center gap-2 text-center"
        >
          <p className="text-[16px] leading-[24px] font-bold text-[var(--secondary)]">
            {card.merchant_name}
          </p>

          {isCombined ? (
            <>
              <h1
                ref={headingRef}
                tabIndex={-1}
                className="type-screen-title text-[var(--text)]"
              >
                Penukaran & pembelian selesai
              </h1>
              <div className="flex flex-col gap-1 tabular-nums">
                <p className="text-[24px] leading-[32px] font-extrabold text-[var(--danger)]">
                  −{result.spent} untuk {rewardLabel}
                </p>
                <p className="text-[24px] leading-[32px] font-extrabold text-[var(--primary)]">
                  +{result.earned} dari pembelian
                </p>
              </div>
            </>
          ) : isRedeemOnly ? (
            <>
              <h1
                ref={headingRef}
                tabIndex={-1}
                className="type-balance text-[var(--text)]"
              >
                −{result.spent} {unitLabel}
              </h1>
              <p className="tabular-nums text-[16px] leading-[24px] font-bold text-[var(--primary)]">
                −{result.spent} untuk {rewardLabel}
              </p>
            </>
          ) : (
            <>
              <h1
                ref={headingRef}
                tabIndex={-1}
                className="type-balance text-[var(--primary)]"
              >
                {result.earned > 0
                  ? `+${result.earned} ${unitLabel}`
                  : `0 ${unitLabel}`}
              </h1>

              {result.earned === 0 ? (
                <p className="type-caption text-[var(--secondary)]">
                  Belanja ini belum mencapai syarat minimum perolehan{" "}
                  {unitLabel}.
                </p>
              ) : null}
            </>
          )}
        </div>

        <CardPreview
          merchantName={card.merchant_name}
          mode={card.mode}
          brand={card.brand}
          rewards={rewards.map((r) => ({ ...r, program_id: card.merchant_id }))}
          sampleBalance={result.balance_after}
        />

        <section className="flex flex-col gap-2 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 text-center">
          <div className="flex items-center justify-center gap-2 text-[var(--success)]">
            <CheckCircleIcon size={20} weight="regular" aria-hidden="true" />
            <span className="text-[16px] leading-[24px] font-bold text-[var(--text)]">
              {rewardReady && nextReward
                ? `${nextReward.name} bisa ditukar`
                : `Saldo akhir ${result.balance_after} ${unitLabel}`}
            </span>
          </div>
          <p className="type-caption text-[var(--secondary)]">
            {result.outlet_name}, {formatDateTimeId(result.occurred_at)}
          </p>
        </section>

        <div className="flex flex-col gap-3">
          {rewardReady ? (
            <>
              <Action asChild variant="primary" fullWidth>
                <Link href={`/wallet/${card.id}/rewards`} prefetch={false}>
                  <GiftIcon size={20} weight="regular" aria-hidden="true" />
                  <span>Lihat hadiah</span>
                </Link>
              </Action>

              <div className="grid grid-cols-2 gap-3">
                <Action asChild variant="secondary" fullWidth>
                  <Link href="/wallet" prefetch={false}>
                    <span>Selesai</span>
                  </Link>
                </Action>
                <Action asChild variant="secondary" fullWidth>
                  <Link href={`/wallet/${card.id}/history`} prefetch={false}>
                    <ClockCounterClockwiseIcon
                      size={18}
                      weight="regular"
                      aria-hidden="true"
                    />
                    <span>Riwayat</span>
                  </Link>
                </Action>
              </div>
            </>
          ) : (
            <>
              <Action asChild variant="primary" fullWidth>
                <Link href="/wallet" prefetch={false}>
                  <span>Selesai</span>
                </Link>
              </Action>

              <div className="grid grid-cols-2 gap-3">
                <Action asChild variant="secondary" fullWidth>
                  <Link href={`/wallet/${card.id}/rewards`} prefetch={false}>
                    <GiftIcon size={18} weight="regular" aria-hidden="true" />
                    <span>Lihat hadiah</span>
                  </Link>
                </Action>
                <Action asChild variant="secondary" fullWidth>
                  <Link href={`/wallet/${card.id}/history`} prefetch={false}>
                    <ClockCounterClockwiseIcon
                      size={18}
                      weight="regular"
                      aria-hidden="true"
                    />
                    <span>Riwayat</span>
                  </Link>
                </Action>
              </div>
            </>
          )}
        </div>

        {isGuest ? (
          <div className="flex items-center justify-between gap-3 rounded-[16px] border border-[var(--divider)] bg-[var(--surface)] px-4 py-3">
            <div className="flex items-center gap-2.5">
              <ShieldCheckIcon
                size={20}
                weight="regular"
                aria-hidden="true"
                className="shrink-0 text-[var(--primary)]"
              />
              <span className="type-caption text-[var(--secondary)]">
                Simpan kartu ini agar tidak hilang saat browser dibersihkan.
              </span>
            </div>
            <Link
              href={`/account?next=${encodeURIComponent(`/wallet/${card.id}/result/${scanStatus.id}`)}`}
              prefetch={false}
              className="inline-flex min-h-[44px] shrink-0 items-center text-[14px] font-bold text-[var(--primary)] underline"
            >
              Simpan dompet
            </Link>
          </div>
        ) : null}
      </main>
    </div>
  );
}
