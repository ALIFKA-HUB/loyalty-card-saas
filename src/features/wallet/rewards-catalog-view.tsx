"use client";

import {
  ArrowLeftIcon,
  CaretRightIcon,
  ClockCounterClockwiseIcon,
  GiftIcon,
  QrCodeIcon,
  ShieldCheckIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useRef, type ReactElement } from "react";
import { groupRewards } from "@/features/wallet/catalog";
import { formatRupiah } from "@/shared/client/format";
import {
  describeRewardKind,
  unitLabelForMode,
} from "@/shared/client/program-types";
import type { CardDetailResponse } from "@/shared/client/wallet-types";
import { Action } from "@/shared/ui/action";
import { AsyncRegion } from "@/shared/ui/async-region";
import { StatusBanner } from "@/shared/ui/status-banner";

export interface RewardsCatalogViewProps {
  detail: CardDetailResponse;
  isGuest: boolean;
}

export function RewardsCatalogView({
  detail,
  isGuest,
}: RewardsCatalogViewProps): ReactElement {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { card, rewards } = detail;
  const unitLabel = unitLabelForMode(card.mode);
  const { available, upcoming } = groupRewards(card.balance, rewards);
  const isEmpty = available.length === 0 && upcoming.length === 0;
  const isArchived = card.state === "archived";

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  function targetHrefForReward(rewardId: string): string {
    const rewardPath = `/wallet/${card.id}/rewards/${rewardId}`;
    if (isGuest) {
      return `/account?next=${encodeURIComponent(rewardPath)}`;
    }
    return rewardPath;
  }

  return (
    <div className="min-h-dvh bg-[var(--canvas)] text-[var(--text)]">
      <main className="safe-area-bottom mx-auto flex w-full max-w-[480px] flex-col gap-6 px-4 pt-6 pb-12 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/wallet"
            prefetch={false}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] pr-2 text-[15px] font-semibold text-[var(--secondary)] hover:text-[var(--text)]"
          >
            <ArrowLeftIcon size={20} weight="regular" aria-hidden="true" />
            <span>Dompet</span>
          </Link>

          {!isArchived ? (
            <Link
              href={`/wallet/${card.id}/qr`}
              prefetch={false}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] px-2 text-[15px] font-semibold text-[var(--primary)] hover:underline"
            >
              <QrCodeIcon size={18} weight="regular" aria-hidden="true" />
              <span>Tampilkan QR</span>
            </Link>
          ) : null}
        </div>

        <header className="flex items-baseline justify-between gap-3">
          <div className="min-w-0">
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="type-screen-title break-words text-[var(--text)]"
            >
              {card.merchant_name}
            </h1>
            <p className="type-caption text-[var(--secondary)]">
              Katalog hadiah
            </p>
          </div>

          <p className="shrink-0 tabular-nums text-[20px] leading-[28px] font-extrabold text-[var(--primary)]">
            {card.balance} {unitLabel}
          </p>
        </header>

        {isGuest && !isEmpty ? (
          <StatusBanner
            tone="warning"
            message="Masuk dengan akun tetap untuk menukar hadiah di kasir. Ketuk hadiah untuk masuk lalu kembali ke halaman penukaran."
            action={
              <Action asChild variant="primary" size="compact">
                <Link
                  href={`/account?next=${encodeURIComponent(`/wallet/${card.id}/rewards`)}`}
                  prefetch={false}
                >
                  <ShieldCheckIcon
                    size={18}
                    weight="regular"
                    aria-hidden="true"
                  />
                  <span>Masuk akun</span>
                </Link>
              </Action>
            }
          />
        ) : null}

        {isEmpty ? (
          <AsyncRegion
            status="empty"
            emptyTitle="Hadiah belum tersedia"
            emptyDescription="Kedai ini belum memiliki hadiah aktif di katalog untuk ditukar saat ini."
            emptyAction={
              <div className="flex flex-wrap gap-3">
                <Action asChild variant="secondary" size="compact">
                  <Link href={`/wallet/${card.id}/history`} prefetch={false}>
                    <ClockCounterClockwiseIcon
                      size={18}
                      weight="regular"
                      aria-hidden="true"
                    />
                    <span>Riwayat</span>
                  </Link>
                </Action>
                <Action asChild variant="primary" size="compact">
                  <Link href="/wallet" prefetch={false}>
                    <span>Kembali ke dompet</span>
                  </Link>
                </Action>
              </div>
            }
          />
        ) : (
          <div className="flex flex-col gap-6">
            <section aria-labelledby="rewards-available-heading" className="flex flex-col gap-3">
              <h2
                id="rewards-available-heading"
                className="type-section-title text-[var(--text)]"
              >
                Bisa ditukar
              </h2>

              {available.length === 0 ? (
                <p className="type-caption rounded-[16px] border border-[var(--divider)] bg-[var(--surface)] p-4 text-[var(--secondary)]">
                  Saldo Anda belum mencukupi untuk hadiah yang tersedia.
                </p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {available.map((reward) => (
                    <li key={reward.id}>
                      {isArchived ? (
                        <div className="flex items-center justify-between gap-3 rounded-[16px] border border-[var(--divider)] bg-[var(--surface)] p-4">
                          <div className="min-w-0 flex-1">
                            <p className="break-words text-[16px] leading-[22px] font-bold text-[var(--text)]">
                              {reward.name}
                            </p>
                            <p className="type-caption text-[var(--secondary)]">
                              {describeRewardKind(reward.kind)}
                              {reward.kind === "discount" && reward.discount_idr
                                ? ` · Potongan ${formatRupiah(reward.discount_idr)}`
                                : ""}
                            </p>
                          </div>
                          <span className="shrink-0 tabular-nums text-[15px] font-extrabold text-[var(--secondary)]">
                            {reward.cost} {unitLabel}
                          </span>
                        </div>
                      ) : (
                        <Link
                          href={targetHrefForReward(reward.id)}
                          prefetch={false}
                          className="saffron-press flex min-h-[64px] items-center justify-between gap-3 rounded-[16px] border border-[var(--divider)] bg-[var(--surface)] p-4 text-[var(--text)] hover:border-[var(--primary)]"
                        >
                          <div className="flex min-w-0 flex-1 items-start gap-3">
                            <span
                              aria-hidden="true"
                              className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[var(--canvas)] text-[var(--primary)]"
                            >
                              <GiftIcon size={20} weight="regular" />
                            </span>
                            <div className="min-w-0">
                              <p className="break-words text-[16px] leading-[22px] font-bold text-[var(--text)]">
                                {reward.name}
                              </p>
                              <p className="type-caption text-[var(--secondary)]">
                                {describeRewardKind(reward.kind)}
                                {reward.kind === "discount" &&
                                reward.discount_idr
                                  ? ` · Potongan ${formatRupiah(reward.discount_idr)}`
                                  : ""}
                              </p>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <span className="tabular-nums text-[15px] font-extrabold text-[var(--primary)]">
                              {reward.cost} {unitLabel}
                            </span>
                            <CaretRightIcon
                              size={18}
                              weight="regular"
                              aria-hidden="true"
                              className="text-[var(--secondary)]"
                            />
                          </div>
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {upcoming.length > 0 ? (
              <section aria-labelledby="rewards-upcoming-heading" className="flex flex-col gap-3">
                <h2
                  id="rewards-upcoming-heading"
                  className="type-section-title text-[var(--text)]"
                >
                  Kumpulkan lagi
                </h2>

                <ul className="flex flex-col gap-3">
                  {upcoming.map((reward) => (
                    <li
                      key={reward.id}
                      className="flex items-center justify-between gap-3 rounded-[16px] border border-[var(--divider)] bg-[var(--surface)]/75 p-4"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-[16px] leading-[22px] font-bold text-[var(--text)]">
                          {reward.name}
                        </p>
                        <p className="type-caption tabular-nums text-[var(--secondary)]">
                          Kurang {reward.shortfall} {unitLabel}
                          {reward.kind === "discount" && reward.discount_idr
                            ? ` · Potongan ${formatRupiah(reward.discount_idr)}`
                            : ""}
                        </p>
                      </div>
                      <span className="shrink-0 tabular-nums text-[15px] font-bold text-[var(--secondary)]">
                        {reward.cost} {unitLabel}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <div className="pt-1">
              <Action asChild variant="secondary" fullWidth>
                <Link href={`/wallet/${card.id}/history`} prefetch={false}>
                  <ClockCounterClockwiseIcon
                    size={20}
                    weight="regular"
                    aria-hidden="true"
                  />
                  <span>Riwayat</span>
                </Link>
              </Action>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
