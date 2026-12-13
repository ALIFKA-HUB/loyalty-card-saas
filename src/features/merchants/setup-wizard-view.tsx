"use client";

import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckCircleIcon,
  StorefrontIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useRef, type ReactElement } from "react";
import {
  DualCardPreview,
  CardPreview,
} from "@/features/merchants/card-preview";
import type { OwnerAccessStatus } from "@/features/merchants/outlets-view";
import { OwnerAccessGate } from "@/features/merchants/owner-access-gate";
import {
  CardDesignEditorSection,
  RewardsEditorSection,
  RulesEditorSection,
} from "@/features/merchants/program-editors";
import type { SetupStepNumber } from "@/features/merchants/setup-step";
import { useOwnerProgram } from "@/features/merchants/use-owner-program";
import { badgeToneClasses } from "@/shared/client/onboarding-types";
import {
  formatRuleSummary,
  type ProgramBrand,
  type ProgramDetail,
} from "@/shared/client/program-types";
import { Action } from "@/shared/ui/action";
import { AsyncRegion } from "@/shared/ui/async-region";
import { SelectField } from "@/shared/ui/select-field";

export interface SetupWizardViewProps {
  step: SetupStepNumber;
  accessStatus: OwnerAccessStatus;
  userEmail: string | null;
}

const STEPS: ReadonlyArray<{
  num: SetupStepNumber;
  label: string;
  href: string;
}> = [
  { num: 1, label: "1. Outlet", href: "/owner/setup/1" },
  { num: 2, label: "2. Aturan", href: "/owner/setup/2" },
  { num: 3, label: "3. Hadiah", href: "/owner/setup/3" },
  { num: 4, label: "4. Kartu", href: "/owner/setup/4" },
];

const DEFAULT_PREVIEW_BRAND: ProgramBrand = {
  logo_path: null,
  logo_url: null,
  card_color: "#263A2E",
  foil: "sweep",
  stamp_icon: "cup",
};

export function SetupWizardView({
  step,
  accessStatus,
  userEmail,
}: SetupWizardViewProps): ReactElement {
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

  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  if (accessStatus !== "authorized") {
    return (
      <OwnerAccessGate
        title="Penyiapan program loyalty"
        description="Masuk sebagai pemilik kedai untuk menyusun aturan perolehan, hadiah, dan tampilan kartu loyalty."
        nextPath={`/owner/setup/${step}`}
        accessStatus={accessStatus}
        userEmail={userEmail}
      />
    );
  }

  const activeOutlets =
    merchantDetail?.outlets.filter((o) => o.state === "active") ?? [];

  function handleProgramSaved(updated: ProgramDetail): void {
    setProgram(updated);
  }

  const previewBrand = program?.brand ?? DEFAULT_PREVIEW_BRAND;
  const previewMode = program?.mode ?? "stamp_receipt";
  const previewRewards = program?.rewards ?? [];
  const previewName = merchantDetail?.name ?? "Nama Kedai";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="type-caption font-bold text-[var(--secondary)]">
              Langkah {step} dari 4
            </span>
            {program ? (
              <span
                className={[
                  "type-caption inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-semibold",
                  badgeToneClasses(
                    program.published_at ? "success" : "warning",
                  ),
                ].join(" ")}
              >
                <CheckCircleIcon size={14} weight="regular" aria-hidden="true" />
                <span>
                  {program.published_at ? "Program aktif" : "Draf tersimpan"}
                </span>
              </span>
            ) : null}
          </div>
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title text-[var(--text)]"
          >
            {step === 1
              ? "Periksa kesiapan outlet"
              : step === 2
                ? "Atur perolehan"
                : step === 3
                  ? "Susun katalog hadiah"
                  : "Rancang tampilan kartu"}
          </h1>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            {merchantDetail
              ? `${merchantDetail.name} (${merchantDetail.slug}) — perubahan disimpan per langkah agar bisa dilanjutkan kapan saja.`
              : "Susun draf program loyalty kedai dalam empat langkah singkat."}
          </p>
        </div>

        {ownerMerchants.length > 1 ? (
          <div className="w-full max-w-[320px]">
            <SelectField
              id="setup-merchant-select"
              label="Merek kedai"
              value={selectedMerchantId}
              options={ownerMerchants.map((m) => ({
                value: m.id,
                label: `${m.name} (${m.slug})`,
              }))}
              onChange={(event) => selectMerchant(event.target.value)}
            />
          </div>
        ) : null}
      </div>

      <nav
        aria-label="Tahapan penyiapan program"
        className="flex flex-wrap items-center gap-2"
      >
        {STEPS.map((item) => {
          const isCurrent = item.num === step;
          return (
            <Link
              key={item.num}
              href={item.href}
              prefetch={false}
              aria-current={isCurrent ? "step" : undefined}
              className={[
                "inline-flex min-h-[44px] items-center rounded-[10px] border px-3.5 py-2 text-[14px] leading-[20px] font-bold transition-colors duration-150",
                isCurrent
                  ? "border-[var(--primary-border)] bg-[var(--primary)] text-[var(--on-primary)]"
                  : "border-[var(--divider)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--secondary)]",
              ].join(" ")}
            >
              {item.label}
            </Link>
          );
        })}
        <Link
          href="/owner/setup/review"
          prefetch={false}
          className="inline-flex min-h-[44px] items-center rounded-[10px] border border-[var(--divider)] bg-[var(--surface)] px-3.5 py-2 text-[14px] leading-[20px] font-bold text-[var(--text)] hover:border-[var(--secondary)]"
        >
          5. Tinjau & aktifkan
        </Link>
      </nav>

      <AsyncRegion
        status={loadState}
        loadingLabel="Memuat draf program kedai"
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
          <>
            {step === 1 ? (
              <section className="flex flex-col gap-5 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 sm:p-6">
                <div className="flex flex-col gap-1">
                  <h2 className="type-section-title text-[var(--text)]">
                    Outlet terdaftar ({merchantDetail.outlets.length})
                  </h2>
                  <p className="type-caption text-[var(--secondary)]">
                    Program loyalty memerlukan minimal satu outlet berstatus
                    Aktif sebelum dapat dipublikasikan kepada pelanggan.
                  </p>
                </div>

                {merchantDetail.outlets.length === 0 ? (
                  <div className="flex flex-col items-start gap-3 rounded-[16px] border border-dashed border-[var(--divider)] bg-[var(--canvas)] p-5">
                    <p className="text-[15px] leading-[22px] font-semibold text-[var(--text)]">
                      Belum ada outlet pada merek ini.
                    </p>
                    <Action asChild variant="primary" size="compact">
                      <Link href="/owner/outlets" prefetch={false}>
                        <StorefrontIcon
                          size={18}
                          weight="regular"
                          aria-hidden="true"
                        />
                        <span>Tambah outlet di halaman Outlet & staf</span>
                      </Link>
                    </Action>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    <ul className="flex flex-col gap-2.5">
                      {merchantDetail.outlets.map((outlet) => {
                        const isActive = outlet.state === "active";
                        return (
                          <li
                            key={outlet.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] px-4 py-3"
                          >
                            <div className="flex flex-col gap-0.5">
                              <span className="text-[16px] font-bold text-[var(--text)]">
                                {outlet.name}
                              </span>
                              <span className="type-caption text-[var(--secondary)]">
                                {outlet.timezone}
                              </span>
                            </div>
                            <span
                              className={[
                                "type-caption inline-flex items-center rounded-full border px-2.5 py-0.5 font-semibold",
                                badgeToneClasses(
                                  isActive ? "success" : "warning",
                                ),
                              ].join(" ")}
                            >
                              {isActive
                                ? "Aktif"
                                : "Menunggu aktivasi admin"}
                            </span>
                          </li>
                        );
                      })}
                    </ul>

                    {activeOutlets.length === 0 ? (
                      <div className="flex items-start gap-2.5 rounded-[14px] border border-[var(--primary-border)] bg-[var(--canvas)] p-4">
                        <WarningCircleIcon
                          size={20}
                          weight="regular"
                          aria-hidden="true"
                          className="mt-0.5 shrink-0 text-[var(--text)]"
                        />
                        <p className="type-caption text-[var(--text)]">
                          Outlet belum aktif di sisi admin platform, namun Anda
                          tetap bisa menyusun draf aturan, hadiah, dan kartu
                          sekarang.
                        </p>
                      </div>
                    ) : null}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <Action asChild variant="secondary">
                    <Link href="/owner/outlets" prefetch={false}>
                      <span>Kelola outlet</span>
                    </Link>
                  </Action>

                  <Action asChild variant="primary">
                    <Link href="/owner/setup/2" prefetch={false}>
                      <span>Lanjut ke aturan</span>
                      <ArrowRightIcon
                        size={18}
                        weight="regular"
                        aria-hidden="true"
                      />
                    </Link>
                  </Action>
                </div>
              </section>
            ) : null}

            {step === 2 ? (
              <div className="flex flex-col gap-6">
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                  <div className="lg:col-span-7">
                    <RulesEditorSection
                      key={program?.id ?? `new-${merchantDetail.id}`}
                      merchantId={merchantDetail.id}
                      program={program}
                      onSaved={handleProgramSaved}
                    />
                  </div>

                  <aside className="flex flex-col gap-4 lg:col-span-5">
                    <div className="rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5">
                      <h2 className="type-section-title mb-3 text-[var(--text)]">
                        Pratinjau langsung
                      </h2>
                      <div className="hidden lg:block">
                        <CardPreview
                          merchantName={previewName}
                          mode={previewMode}
                          brand={previewBrand}
                          rewards={previewRewards}
                        />
                        <p className="type-caption mt-3 text-[var(--secondary)]">
                          {formatRuleSummary(
                            previewMode,
                            program?.step_idr ?? null,
                          )}
                        </p>
                      </div>
                      <div className="lg:hidden">
                        <DualCardPreview
                          merchantName={previewName}
                          mode={previewMode}
                          brand={previewBrand}
                          rewards={previewRewards}
                          collapsibleOnMobile
                          defaultOpenOnMobile={false}
                        />
                      </div>
                    </div>
                  </aside>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Action asChild variant="secondary">
                    <Link href="/owner/setup/1" prefetch={false}>
                      <ArrowLeftIcon
                        size={18}
                        weight="regular"
                        aria-hidden="true"
                      />
                      <span>Kembali</span>
                    </Link>
                  </Action>

                  {program ? (
                    <Action asChild variant="primary">
                      <Link href="/owner/setup/3" prefetch={false}>
                        <span>Lanjut ke hadiah</span>
                        <ArrowRightIcon
                          size={18}
                          weight="regular"
                          aria-hidden="true"
                        />
                      </Link>
                    </Action>
                  ) : (
                    <Action
                      variant="primary"
                      disabled
                      disabledReason="Simpan draf aturan terlebih dahulu untuk lanjut ke katalog hadiah."
                    >
                      <span>Lanjut ke hadiah</span>
                    </Action>
                  )}
                </div>
              </div>
            ) : null}

            {step === 3 ? (
              <div className="flex flex-col gap-6">
                {!program ? (
                  <AsyncRegion
                    status="empty"
                    emptyTitle="Simpan aturan perolehan terlebih dahulu"
                    emptyDescription="Buat draf aturan pada Langkah 2 sebelum menambahkan hadiah."
                    emptyAction={
                      <Action asChild variant="primary" size="compact">
                        <Link href="/owner/setup/2" prefetch={false}>
                          <span>Buka Langkah 2: Aturan</span>
                        </Link>
                      </Action>
                    }
                  />
                ) : (
                  <RewardsEditorSection
                    program={program}
                    onUpdated={(nextRewards) =>
                      setProgram({ ...program, rewards: nextRewards })
                    }
                  />
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Action asChild variant="secondary">
                    <Link href="/owner/setup/2" prefetch={false}>
                      <ArrowLeftIcon
                        size={18}
                        weight="regular"
                        aria-hidden="true"
                      />
                      <span>Kembali</span>
                    </Link>
                  </Action>

                  {program ? (
                    <Action asChild variant="primary">
                      <Link href="/owner/setup/4" prefetch={false}>
                        <span>Lanjut ke desain kartu</span>
                        <ArrowRightIcon
                          size={18}
                          weight="regular"
                          aria-hidden="true"
                        />
                      </Link>
                    </Action>
                  ) : null}
                </div>
              </div>
            ) : null}

            {step === 4 ? (
              <div className="flex flex-col gap-6">
                {!program ? (
                  <AsyncRegion
                    status="empty"
                    emptyTitle="Simpan aturan perolehan terlebih dahulu"
                    emptyDescription="Buat draf aturan pada Langkah 2 sebelum merancang tampilan kartu."
                    emptyAction={
                      <Action asChild variant="primary" size="compact">
                        <Link href="/owner/setup/2" prefetch={false}>
                          <span>Buka Langkah 2: Aturan</span>
                        </Link>
                      </Action>
                    }
                  />
                ) : (
                  <CardDesignEditorSection
                    key={`${program.id}-${program.version}`}
                    merchantId={merchantDetail.id}
                    program={program}
                    onUpdated={handleProgramSaved}
                    defaultPreviewOpenOnMobile={false}
                  />
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Action asChild variant="secondary">
                    <Link href="/owner/setup/3" prefetch={false}>
                      <ArrowLeftIcon
                        size={18}
                        weight="regular"
                        aria-hidden="true"
                      />
                      <span>Kembali</span>
                    </Link>
                  </Action>

                  {program ? (
                    <Action asChild variant="primary">
                      <Link href="/owner/setup/review" prefetch={false}>
                        <span>Lanjut ke tinjau</span>
                        <ArrowRightIcon
                          size={18}
                          weight="regular"
                          aria-hidden="true"
                        />
                      </Link>
                    </Action>
                  ) : null}
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </AsyncRegion>
    </div>
  );
}
