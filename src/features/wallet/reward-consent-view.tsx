"use client";

import { ArrowLeftIcon, QrCodeIcon, UserCheckIcon } from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { requestJson } from "@/shared/client/api";
import { formatRupiah } from "@/shared/client/format";
import {
  describeRewardKind,
  unitLabelForMode,
} from "@/shared/client/program-types";
import type { CardDetailResponse } from "@/shared/client/wallet-types";
import { Action } from "@/shared/ui/action";
import { StatusBanner } from "@/shared/ui/status-banner";

export interface RewardConsentViewProps {
  initialDetail: CardDetailResponse;
  rewardId: string;
  isGuest: boolean;
  initialChangedNotice?: boolean;
}

export function RewardConsentView({
  initialDetail,
  rewardId,
  isGuest,
  initialChangedNotice = false,
}: RewardConsentViewProps): ReactElement {
  const router = useRouter();
  const headingRef = useRef<HTMLHeadingElement>(null);

  const [detail, setDetail] = useState<CardDetailResponse>(initialDetail);
  const [submitting, setSubmitting] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [changedNotice, setChangedNotice] = useState<string | null>(
    initialChangedNotice
      ? "Harga atau detail hadiah baru saja diperbarui. Periksa rincian terbaru sebelum membuat QR penukaran."
      : null,
  );

  useEffect(() => {
    headingRef.current?.focus();
  }, [rewardId]);

  const { card, rewards } = detail;
  const reward = rewards.find((item) => item.id === rewardId && item.active);
  const unitLabel = unitLabelForMode(card.mode);
  const rewardsHref = `/wallet/${card.id}/rewards`;

  if (!reward) {
    return (
      <div className="min-h-dvh bg-[var(--canvas)] text-[var(--text)]">
        <main className="safe-area-bottom mx-auto flex w-full max-w-[480px] flex-col gap-6 px-4 pt-6 pb-12 sm:px-6">
          <Link
            href={rewardsHref}
            prefetch={false}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] pr-2 text-[15px] font-semibold text-[var(--secondary)] hover:text-[var(--text)]"
          >
            <ArrowLeftIcon size={20} weight="regular" aria-hidden="true" />
            <span>Katalog hadiah</span>
          </Link>

          <section className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6">
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="type-screen-title text-[var(--text)]"
            >
              Hadiah tidak tersedia
            </h1>
            <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
              Hadiah ini mungkin sudah dinonaktifkan oleh pemilik kedai. Pilih
              hadiah lain dari katalog.
            </p>
            <Action asChild variant="primary" fullWidth>
              <Link href={rewardsHref} prefetch={false}>
                <span>Kembali ke katalog hadiah</span>
              </Link>
            </Action>
          </section>
        </main>
      </div>
    );
  }

  const remaining = card.balance - reward.cost;
  const insufficient = remaining < 0;
  const isArchived = card.state === "archived";

  async function handleConfirmRedeem(): Promise<void> {
    if (submitting || isGuest || insufficient || isArchived || !reward) {
      return;
    }

    setSubmitting(true);
    setErrorBanner(null);
    setChangedNotice(null);

    // Periksa versi & biaya terbaru sebelum berpindah ke layar QR penukaran.
    const latestRes = await requestJson<CardDetailResponse>(
      `/api/v1/wallet/cards/${encodeURIComponent(card.id)}`,
    );

    if (!latestRes.ok) {
      setSubmitting(false);
      setErrorBanner(latestRes.message);
      return;
    }

    const latestDetail = latestRes.data;
    const latestReward = latestDetail.rewards.find(
      (item) => item.id === reward.id && item.active,
    );

    if (!latestReward) {
      setDetail(latestDetail);
      setSubmitting(false);
      setErrorBanner("Hadiah ini tidak lagi tersedia di katalog.");
      return;
    }

    if (
      latestReward.version !== reward.version ||
      latestReward.cost !== reward.cost
    ) {
      setDetail(latestDetail);
      setSubmitting(false);
      setChangedNotice(
        `Biaya hadiah berubah menjadi ${latestReward.cost} ${unitLabelForMode(latestDetail.card.mode)}. Periksa rincian terbaru lalu tekan Buat QR penukaran untuk menyetujui.`,
      );
      return;
    }

    if (latestDetail.card.balance < latestReward.cost) {
      setDetail(latestDetail);
      setSubmitting(false);
      setErrorBanner(
        `Saldo kartu saat ini (${latestDetail.card.balance} ${unitLabelForMode(latestDetail.card.mode)}) belum mencukupi.`,
      );
      return;
    }

    router.push(
      `/wallet/${card.id}/qr?purpose=redeem&reward_id=${encodeURIComponent(latestReward.id)}&reward_version=${latestReward.version}`,
    );
  }

  return (
    <div className="min-h-dvh bg-[var(--canvas)] text-[var(--text)]">
      <main className="safe-area-bottom mx-auto flex w-full max-w-[480px] flex-col gap-6 px-4 pt-6 pb-12 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <Link
            href={rewardsHref}
            prefetch={false}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] pr-2 text-[15px] font-semibold text-[var(--secondary)] hover:text-[var(--text)]"
          >
            <ArrowLeftIcon size={20} weight="regular" aria-hidden="true" />
            <span>Katalog hadiah</span>
          </Link>
        </div>

        <header className="flex flex-col gap-1.5">
          <p className="type-caption font-semibold text-[var(--secondary)]">
            {card.merchant_name} · {describeRewardKind(reward.kind)}
            {reward.kind === "discount" && reward.discount_idr
              ? ` (${formatRupiah(reward.discount_idr)})`
              : ""}
          </p>
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title break-words text-[var(--text)]"
          >
            Tukar {reward.name}
          </h1>
        </header>

        {changedNotice ? (
          <StatusBanner tone="warning" message={changedNotice} />
        ) : null}

        {errorBanner ? (
          <StatusBanner tone="error" message={errorBanner} />
        ) : null}

        <section
          aria-label="Rincian biaya penukaran"
          className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5"
        >
          <dl className="flex flex-col gap-3 text-[16px] leading-[24px]">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-[var(--secondary)]">Saldo sekarang</dt>
              <dd className="tabular-nums font-bold text-[var(--text)]">
                {card.balance} {unitLabel}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-[var(--secondary)]">Biaya hadiah</dt>
              <dd className="tabular-nums font-bold text-[var(--primary)]">
                {reward.cost} {unitLabel}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-[var(--divider)] pt-3">
              <dt className="font-bold text-[var(--text)]">Sisa</dt>
              <dd
                className={[
                  "tabular-nums text-[20px] font-extrabold",
                  insufficient ? "text-[var(--danger)]" : "text-[var(--text)]",
                ].join(" ")}
              >
                {insufficient
                  ? `Kurang ${Math.abs(remaining)} ${unitLabel}`
                  : `${remaining} ${unitLabel}`}
              </dd>
            </div>
          </dl>

          <p className="type-caption text-[var(--secondary)]">
            Saldo dipotong saat kasir mengonfirmasi penukaran.
          </p>
        </section>

        {isGuest ? (
          <div className="flex flex-col gap-3">
            <StatusBanner
              tone="warning"
              message="Penukaran hadiah memerlukan akun tetap agar saldo Anda terlindungi."
            />
            <Action asChild variant="primary" fullWidth>
              <Link
                href={`/account?next=${encodeURIComponent(`/wallet/${card.id}/rewards/${reward.id}`)}`}
                prefetch={false}
              >
                <UserCheckIcon size={20} weight="regular" aria-hidden="true" />
                <span>Masuk untuk menukar hadiah</span>
              </Link>
            </Action>
            <Action asChild variant="secondary" fullWidth>
              <Link href={rewardsHref} prefetch={false}>
                <span>Kembali</span>
              </Link>
            </Action>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <Action
              variant="primary"
              fullWidth
              pending={submitting}
              pendingLabel="Menyiapkan QR…"
              disabled={insufficient || isArchived}
              disabledReason={
                isArchived
                  ? "Program sudah diarsipkan dan penukaran telah berakhir."
                  : insufficient
                    ? `Saldo Anda masih kurang ${Math.abs(remaining)} ${unitLabel}.`
                    : undefined
              }
              onClick={() => void handleConfirmRedeem()}
            >
              <QrCodeIcon size={20} weight="regular" aria-hidden="true" />
              <span>Buat QR penukaran</span>
            </Action>

            <Action asChild variant="secondary" fullWidth>
              <Link href={rewardsHref} prefetch={false}>
                <span>Kembali</span>
              </Link>
            </Action>
          </div>
        )}
      </main>
    </div>
  );
}
