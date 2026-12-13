"use client";

import {
  ArrowLeftIcon,
  CheckCircleIcon,
  EnvelopeSimpleIcon,
  LockSimpleIcon,
  QrCodeIcon,
  RocketLaunchIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { DualCardPreview } from "@/features/merchants/card-preview";
import type { OwnerAccessStatus } from "@/features/merchants/outlets-view";
import { OwnerAccessGate } from "@/features/merchants/owner-access-gate";
import { PrintableQrCard } from "@/features/merchants/printable-qr-card";
import { useOwnerProgram } from "@/features/merchants/use-owner-program";
import { createIdempotencyKey, requestJson } from "@/shared/client/api";
import { formatDateTimeId, formatRupiah } from "@/shared/client/format";
import { badgeToneClasses } from "@/shared/client/onboarding-types";
import {
  describeRewardKind,
  evaluateCardColorContrast,
  formatRuleSummary,
  simulateProgramEarn,
  unitLabelForMode,
  type PublishProgramResult,
} from "@/shared/client/program-types";
import { Action } from "@/shared/ui/action";
import { AsyncRegion } from "@/shared/ui/async-region";
import { SelectField } from "@/shared/ui/select-field";
import { StatusBanner } from "@/shared/ui/status-banner";

export interface SetupReviewViewProps {
  accessStatus: OwnerAccessStatus;
  userEmail: string | null;
}

export function SetupReviewView({
  accessStatus,
  userEmail,
}: SetupReviewViewProps): ReactElement {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const {
    loadState,
    loadError,
    ownerMerchants,
    selectedMerchantId,
    merchantDetail,
    program,
    selectMerchant,
    reload,
    setProgram,
  } = useOwnerProgram(accessStatus);

  const [publishPending, setPublishPending] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [publishedNow, setPublishedNow] =
    useState<PublishProgramResult | null>(null);
  const publishKeyRef = useRef<string>("");

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  if (accessStatus !== "authorized") {
    return (
      <OwnerAccessGate
        title="Tinjau dan aktifkan program"
        description="Masuk sebagai pemilik kedai untuk meninjau draf dan mengaktifkan program loyalty."
        nextPath="/owner/setup/review"
        accessStatus={accessStatus}
        userEmail={userEmail}
      />
    );
  }

  const activeOutlets =
    merchantDetail?.outlets.filter((o) => o.state === "active") ?? [];
  const activeRewards =
    program?.rewards.filter((r) => r.active).sort((a, b) => a.cost - b.cost) ??
    [];
  const cardContrast = program
    ? evaluateCardColorContrast(program.brand.card_color)
    : null;

  const blockers: Array<{ label: string; href: string; actionLabel: string }> =
    [];
  if (activeOutlets.length === 0) {
    blockers.push({
      label: "Minimal 1 outlet harus berstatus Aktif dari admin platform.",
      href: "/owner/outlets",
      actionLabel: "Periksa outlet",
    });
  }
  if (!program) {
    blockers.push({
      label: "Aturan perolehan belum disimpan.",
      href: "/owner/setup/2",
      actionLabel: "Atur perolehan",
    });
  } else {
    if (program.mode === "points" && (!program.step_idr || program.step_idr <= 0)) {
      blockers.push({
        label: "Kelipatan rupiah untuk mode poin harus bernilai positif.",
        href: "/owner/setup/2",
        actionLabel: "Perbaiki aturan",
      });
    }
    if (activeRewards.length === 0) {
      blockers.push({
        label: "Minimal 1 hadiah aktif harus ditambahkan sebelum publikasi.",
        href: "/owner/setup/3",
        actionLabel: "Tambah hadiah",
      });
    }
    if (cardContrast && (!cardContrast.validHex || !cardContrast.readable)) {
      blockers.push({
        label: "Warna kartu belum memenuhi rasio kontras 4,5:1.",
        href: "/owner/setup/4",
        actionLabel: "Perbaiki warna",
      });
    }
  }

  const canPublish =
    Boolean(program) && !program?.published_at && blockers.length === 0;
  const isPublished = Boolean(program?.published_at || publishedNow);

  async function handlePublish(): Promise<void> {
    if (!program || publishPending || !canPublish) {
      return;
    }

    setBannerError(null);
    if (!publishKeyRef.current) {
      publishKeyRef.current = createIdempotencyKey();
    }

    setPublishPending(true);
    const res = await requestJson<PublishProgramResult>(
      `/api/v1/programs/${encodeURIComponent(program.id)}/publish`,
      {
        method: "POST",
        body: { version: program.version },
        idempotencyKey: publishKeyRef.current,
      },
    );
    setPublishPending(false);

    if (!res.ok) {
      setBannerError(res.message);
      if (!res.retryable) {
        publishKeyRef.current = "";
      }
      if (res.code === "STALE_VERSION") {
        await reload();
      }
      return;
    }

    publishKeyRef.current = "";
    setPublishedNow(res.data);
    setProgram({
      ...program,
      published_at: res.data.published_at,
      version: res.data.version,
      join_url: res.data.join_url,
      merchant_state: "active",
    });
  }

  const unitLabel = program ? unitLabelForMode(program.mode) : "stamp";
  const exampleReceiptText = program
    ? program.mode === "stamp_receipt"
      ? "1 struk belanja Rp35.000 → 1 stamp"
      : program.mode === "stamp_item"
        ? `3 item berbayar → ${simulateProgramEarn(program.mode, program.step_idr, 3)} stamp`
        : `Belanja Rp27.000 → ${simulateProgramEarn(program.mode, program.step_idr, 27000)} poin`
    : "";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="type-caption font-bold text-[var(--secondary)]">
              Tinjau dan aktifkan
            </span>
            {program ? (
              <span
                className={[
                  "type-caption inline-flex items-center rounded-full border px-2.5 py-0.5 font-semibold",
                  badgeToneClasses(isPublished ? "success" : "warning"),
                ].join(" ")}
              >
                {isPublished ? "Aktif" : "Draf siap ditinjau"}
              </span>
            ) : null}
          </div>
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title text-[var(--text)]"
          >
            Tinjau program loyalty
          </h1>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            {merchantDetail
              ? `Periksa kesiapan outlet, aturan, hadiah, dan tampilan kartu ${merchantDetail.name} sebelum diaktifkan.`
              : "Periksa seluruh detail program sebelum mengaktifkan."}
          </p>
        </div>

        {ownerMerchants.length > 1 ? (
          <div className="w-full max-w-[320px]">
            <SelectField
              id="review-merchant-select"
              label="Merek kedai"
              value={selectedMerchantId}
              options={ownerMerchants.map((m) => ({
                value: m.id,
                label: `${m.name} (${m.slug})`,
              }))}
              onChange={(event) => {
                setPublishedNow(null);
                selectMerchant(event.target.value);
              }}
            />
          </div>
        ) : null}
      </div>

      {bannerError ? <StatusBanner tone="error" message={bannerError} /> : null}

      <AsyncRegion
        status={loadState}
        loadingLabel="Memuat ringkasan tinjau program"
        errorMessage={loadError}
        errorAction={
          <Action
            variant="secondary"
            size="compact"
            onClick={() => void reload()}
          >
            <span>Muat ulang</span>
          </Action>
        }
        emptyTitle="Belum ada merek kedai terdaftar"
        emptyDescription="Akun Anda belum terhubung sebagai pemilik kedai."
      >
        {merchantDetail ? (
          !program ? (
            <AsyncRegion
              status="empty"
              emptyTitle="Draf program belum dibuat"
              emptyDescription="Susun aturan perolehan, katalog hadiah, dan desain kartu terlebih dahulu sebelum meninjau."
              emptyAction={
                <Action asChild variant="primary" size="compact">
                  <Link href="/owner/setup/2" prefetch={false}>
                    <span>Mulai Langkah 2: Aturan</span>
                  </Link>
                </Action>
              }
            />
          ) : (
            <div className="flex flex-col gap-6">
              {isPublished ? (
                <section
                  aria-live="polite"
                  className="flex flex-col gap-4 rounded-[20px] border border-[var(--success)] bg-[var(--surface)] p-6"
                >
                  <div className="flex items-start gap-2.5 text-[var(--success)]">
                    <CheckCircleIcon
                      size={24}
                      weight="regular"
                      aria-hidden="true"
                      className="mt-0.5 shrink-0"
                    />
                    <div className="flex flex-col gap-1">
                      <h2 className="type-section-title text-[var(--text)]">
                        Program loyalty aktif
                      </h2>
                      <p className="text-[16px] leading-[24px] text-[var(--text)]">
                        Pelanggan kini dapat mengambil kartu di halaman{" "}
                        <span className="font-mono font-semibold">
                          /join/{merchantDetail.slug}
                        </span>
                        {program.published_at
                          ? ` (aktif sejak ${formatDateTimeId(program.published_at)})`
                          : ""}
                        .
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <Action asChild variant="primary">
                      <Link href="/owner/program#cetak-qr" prefetch={false}>
                        <QrCodeIcon
                          size={20}
                          weight="regular"
                          aria-hidden="true"
                        />
                        <span>Cetak QR</span>
                      </Link>
                    </Action>
                    <Action asChild variant="secondary">
                      <Link href="/owner/outlets" prefetch={false}>
                        <EnvelopeSimpleIcon
                          size={20}
                          weight="regular"
                          aria-hidden="true"
                        />
                        <span>Undang kasir</span>
                      </Link>
                    </Action>
                  </div>
                </section>
              ) : null}

              {isPublished ? (
                <PrintableQrCard
                  merchantName={merchantDetail.name}
                  slug={merchantDetail.slug}
                  joinUrl={publishedNow?.join_url ?? program.join_url}
                />
              ) : null}

              {!isPublished && blockers.length > 0 ? (
                <section
                  aria-labelledby="blockers-heading"
                  className="flex flex-col gap-3 rounded-[20px] border border-[var(--danger)] bg-[var(--surface)] p-5"
                >
                  <div className="flex items-center gap-2 text-[var(--danger)]">
                    <WarningCircleIcon
                      size={22}
                      weight="regular"
                      aria-hidden="true"
                    />
                    <h2
                      id="blockers-heading"
                      className="type-section-title text-[var(--text)]"
                    >
                      Bagian yang perlu dilengkapi
                    </h2>
                  </div>
                  <ul className="flex flex-col gap-2.5">
                    {blockers.map((blocker) => (
                      <li
                        key={blocker.label}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[var(--divider)] bg-[var(--canvas)] px-4 py-3"
                      >
                        <span className="text-[15px] leading-[22px] text-[var(--text)]">
                          {blocker.label}
                        </span>
                        <Action asChild variant="secondary" size="compact">
                          <Link href={blocker.href} prefetch={false}>
                            <span>{blocker.actionLabel}</span>
                          </Link>
                        </Action>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <section className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 lg:col-span-6">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="type-section-title text-[var(--text)]">
                      Outlet aktif ({activeOutlets.length})
                    </h2>
                    <Link
                      href="/owner/outlets"
                      prefetch={false}
                      className="inline-flex min-h-[44px] items-center text-[14px] font-bold text-[var(--text)] underline"
                    >
                      Kelola outlet
                    </Link>
                  </div>
                  {activeOutlets.length === 0 ? (
                    <p className="type-caption text-[var(--danger)]">
                      Belum ada outlet berstatus Aktif. Hubungi admin platform
                      untuk mengaktifkan langganan outlet.
                    </p>
                  ) : (
                    <ul className="flex flex-wrap gap-2">
                      {activeOutlets.map((outlet) => (
                        <li
                          key={outlet.id}
                          className="type-caption rounded-full border border-[var(--success)]/40 bg-[var(--canvas)] px-3 py-1 font-semibold text-[var(--text)]"
                        >
                          {outlet.name} ({outlet.timezone})
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="flex flex-col gap-3 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 lg:col-span-6">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="type-section-title text-[var(--text)]">
                      Aturan dan contoh struk
                    </h2>
                    <Link
                      href="/owner/setup/2"
                      prefetch={false}
                      className="inline-flex min-h-[44px] items-center text-[14px] font-bold text-[var(--text)] underline"
                    >
                      Ubah aturan
                    </Link>
                  </div>
                  <p className="text-[16px] leading-[24px] font-bold text-[var(--text)]">
                    {formatRuleSummary(program.mode, program.step_idr)}
                  </p>
                  <p className="type-caption rounded-[12px] border border-[var(--divider)] bg-[var(--canvas)] px-3.5 py-2.5 tabular-nums font-semibold text-[var(--text)]">
                    Contoh: {exampleReceiptText}
                  </p>
                  <p className="type-caption text-[var(--secondary)]">
                    Syarat: {program.terms}
                  </p>
                </section>
              </div>

              <section className="flex flex-col gap-3 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="type-section-title text-[var(--text)]">
                    Katalog hadiah aktif ({activeRewards.length})
                  </h2>
                  <Link
                    href="/owner/setup/3"
                    prefetch={false}
                    className="inline-flex min-h-[44px] items-center text-[14px] font-bold text-[var(--text)] underline"
                  >
                    Ubah hadiah
                  </Link>
                </div>
                {activeRewards.length === 0 ? (
                  <p className="type-caption text-[var(--danger)]">
                    Belum ada hadiah aktif.
                  </p>
                ) : (
                  <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {activeRewards.map((reward) => (
                      <li
                        key={reward.id}
                        className="flex flex-col gap-1 rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-3.5"
                      >
                        <span className="text-[15px] font-bold text-[var(--text)]">
                          {reward.name}
                        </span>
                        <span className="type-caption tabular-nums text-[var(--secondary)]">
                          {describeRewardKind(reward.kind)} · {reward.cost}{" "}
                          {unitLabel}
                          {reward.kind === "discount" && reward.discount_idr
                            ? ` (${formatRupiah(reward.discount_idr)})`
                            : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="type-section-title text-[var(--text)]">
                    Pratinjau kartu pelanggan
                  </h2>
                  <Link
                    href="/owner/setup/4"
                    prefetch={false}
                    className="inline-flex min-h-[44px] items-center text-[14px] font-bold text-[var(--text)] underline"
                  >
                    Ubah tampilan
                  </Link>
                </div>
                <DualCardPreview
                  merchantName={merchantDetail.name}
                  mode={program.mode}
                  brand={program.brand}
                  rewards={program.rewards}
                  defaultOpenOnMobile
                />
              </section>

              {!isPublished ? (
                <section className="flex flex-col gap-4 rounded-[20px] border border-[var(--primary-border)] bg-[var(--surface)] p-5 sm:p-6">
                  <div className="flex items-start gap-2.5">
                    <LockSimpleIcon
                      size={20}
                      weight="regular"
                      aria-hidden="true"
                      className="mt-0.5 shrink-0 text-[var(--text)]"
                    />
                    <p className="type-caption text-[var(--text)]">
                      Perhatian: aturan perolehan (mode dan kelipatan rupiah)
                      akan terkunci permanen sesudah transaksi pelanggan pertama
                      tercatat. Katalog hadiah dan desain kartu tetap dapat
                      diubah kapan saja.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <Action asChild variant="secondary">
                      <Link href="/owner/setup/4" prefetch={false}>
                        <ArrowLeftIcon
                          size={18}
                          weight="regular"
                          aria-hidden="true"
                        />
                        <span>Kembali ke desain kartu</span>
                      </Link>
                    </Action>

                    <Action
                      variant="primary"
                      pending={publishPending}
                      pendingLabel="Mengaktifkan…"
                      disabled={!canPublish}
                      disabledReason={
                        !canPublish
                          ? "Lengkapi seluruh syarat di atas sebelum mengaktifkan program."
                          : undefined
                      }
                      onClick={() => void handlePublish()}
                    >
                      <RocketLaunchIcon
                        size={20}
                        weight="regular"
                        aria-hidden="true"
                      />
                      <span>Aktifkan program</span>
                    </Action>
                  </div>
                </section>
              ) : null}
            </div>
          )
        ) : null}
      </AsyncRegion>
    </div>
  );
}
