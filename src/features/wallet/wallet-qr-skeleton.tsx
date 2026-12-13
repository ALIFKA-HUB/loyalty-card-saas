"use client";

import {
  ArrowLeftIcon,
  ClockCounterClockwiseIcon,
  GiftIcon,
  QrCodeIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useRef, type ReactElement } from "react";
import { formatDateId, formatRupiah } from "@/shared/client/format";
import {
  formatRuleSummary,
  unitLabelForMode,
} from "@/shared/client/program-types";
import type { CardDetailResponse } from "@/shared/client/wallet-types";
import { Action } from "@/shared/ui/action";
import { StatusBanner } from "@/shared/ui/status-banner";

export interface WalletQrSkeletonProps {
  detail: CardDetailResponse;
}

export function WalletQrSkeleton({
  detail,
}: WalletQrSkeletonProps): ReactElement {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { card, rewards, terms, closing_outlet: closingOutlet, redeem_until: redeemUntil } =
    detail;

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const unitLabel = unitLabelForMode(card.mode);
  const nextReward = card.next_reward;
  const remaining = nextReward ? Math.max(0, nextReward.cost - card.balance) : 0;

  return (
    <div className="min-h-dvh bg-[var(--canvas)] text-[var(--text)]">
      <main className="mx-auto flex w-full max-w-[480px] flex-col gap-6 px-4 pt-6 pb-12 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/wallet"
            prefetch={false}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] pr-2 text-[15px] font-semibold text-[var(--secondary)] hover:text-[var(--text)]"
          >
            <ArrowLeftIcon size={20} weight="regular" aria-hidden="true" />
            <span>Dompet</span>
          </Link>
        </div>

        <header className="flex flex-col gap-2">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title break-words text-[var(--text)]"
          >
            {card.merchant_name}
          </h1>

          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="type-balance tabular-nums text-[var(--text)]">
              {card.balance} {unitLabel}
            </p>
            <p className="type-caption text-[var(--secondary)]">
              {nextReward
                ? `${remaining} ${unitLabel} lagi untuk ${nextReward.name}`
                : rewards.length > 0
                  ? "Semua hadiah tersedia"
                  : formatRuleSummary(card.mode, null)}
            </p>
          </div>
        </header>

        {card.state === "closing" || card.state === "archived" ? (
          <StatusBanner
            tone="warning"
            message={
              card.state === "archived"
                ? `Program ${card.merchant_name} sudah diarsipkan dan penukaran telah berakhir.${
                    redeemUntil ? ` Batas penukaran: ${formatDateId(redeemUntil)}.` : ""
                  }`
                : `Program ${card.merchant_name} sedang dalam masa penutupan.${
                    redeemUntil
                      ? ` Tukar sisa saldo sebelum ${formatDateId(redeemUntil)}.`
                      : ""
                  }${
                    closingOutlet
                      ? ` Lokasi penukaran: ${closingOutlet.name}.`
                      : ""
                  }`
            }
          />
        ) : null}

        <section
          aria-labelledby="qr-placeholder-heading"
          className="flex flex-col items-center gap-3 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6 text-center"
        >
          <div className="flex h-14 w-14 items-center justify-center rounded-[16px] bg-[var(--canvas)] text-[var(--primary)]">
            <QrCodeIcon size={28} weight="regular" aria-hidden="true" />
          </div>
          <h2
            id="qr-placeholder-heading"
            className="type-section-title text-[var(--text)]"
          >
            QR kasir belum aktif
          </h2>
          <p className="text-[15px] leading-[22px] text-[var(--secondary)]">
            QR sekali pakai dan kode cadangan untuk pemindaian kasir akan
            tersedia pada tahap berikutnya. Kartu Anda sudah tersimpan aman di
            dompet.
          </p>
        </section>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Action
            variant="secondary"
            fullWidth
            disabled
            disabledReason="Katalog hadiah tersedia pada tahap penukaran."
          >
            <GiftIcon size={20} weight="regular" aria-hidden="true" />
            <span>Lihat hadiah</span>
          </Action>

          <Action
            variant="secondary"
            fullWidth
            disabled
            disabledReason="Riwayat transaksi tersedia pada tahap berikutnya."
          >
            <ClockCounterClockwiseIcon
              size={20}
              weight="regular"
              aria-hidden="true"
            />
            <span>Riwayat</span>
          </Action>
        </div>

        <section
          aria-labelledby="card-detail-rewards-heading"
          className="flex flex-col gap-3 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5"
        >
          <h2
            id="card-detail-rewards-heading"
            className="type-section-title text-[var(--text)]"
          >
            Daftar hadiah
          </h2>

          {rewards.length === 0 ? (
            <p className="type-caption text-[var(--secondary)]">
              Belum ada hadiah aktif pada program ini.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-[var(--divider)]">
              {rewards.map((reward) => (
                <li
                  key={reward.id}
                  className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                >
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-[15px] leading-[22px] font-semibold text-[var(--text)]">
                      {reward.name}
                    </p>
                    {reward.kind === "discount" && reward.discount_idr ? (
                      <p className="type-caption text-[var(--secondary)]">
                        Potongan {formatRupiah(reward.discount_idr)}
                      </p>
                    ) : null}
                  </div>
                  <span className="shrink-0 tabular-nums text-[15px] leading-[22px] font-bold text-[var(--primary)]">
                    {reward.cost} {unitLabel}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <div className="border-t border-[var(--divider)] pt-3">
            <p className="type-caption whitespace-pre-line text-[var(--secondary)]">
              {terms}
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
