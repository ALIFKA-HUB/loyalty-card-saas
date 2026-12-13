"use client";

import {
  ArrowRightIcon,
  LockSimpleIcon,
  RocketLaunchIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useRef, type ReactElement } from "react";
import type { OwnerAccessStatus } from "@/features/merchants/outlets-view";
import { OwnerAccessGate } from "@/features/merchants/owner-access-gate";
import { PrintableQrCard } from "@/features/merchants/printable-qr-card";
import {
  CardDesignEditorSection,
  RewardsEditorSection,
  RulesEditorSection,
} from "@/features/merchants/program-editors";
import { useOwnerProgram } from "@/features/merchants/use-owner-program";
import { badgeToneClasses } from "@/shared/client/onboarding-types";
import { Action } from "@/shared/ui/action";
import { AsyncRegion } from "@/shared/ui/async-region";
import { SelectField } from "@/shared/ui/select-field";
import { StatusBanner } from "@/shared/ui/status-banner";

export interface ProgramSettingsViewProps {
  accessStatus: OwnerAccessStatus;
  userEmail: string | null;
}

export function ProgramSettingsView({
  accessStatus,
  userEmail,
}: ProgramSettingsViewProps): ReactElement {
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
  }, []);

  if (accessStatus !== "authorized") {
    return (
      <OwnerAccessGate
        title="Pengaturan program loyalty"
        description="Masuk sebagai pemilik kedai untuk mengelola aturan, katalog hadiah, tampilan kartu, dan QR pendaftaran."
        nextPath="/owner/program"
        accessStatus={accessStatus}
        userEmail={userEmail}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="type-screen-title text-[var(--text)]"
            >
              Program loyalty
            </h1>
            {program ? (
              <span
                className={[
                  "type-caption inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5 font-semibold",
                  badgeToneClasses(
                    program.published_at ? "success" : "warning",
                  ),
                ].join(" ")}
              >
                <span>{program.published_at ? "Aktif" : "Draf"}</span>
              </span>
            ) : null}
            {program?.locked_at ? (
              <span
                className={[
                  "type-caption inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5 font-semibold",
                  badgeToneClasses("neutral"),
                ].join(" ")}
              >
                <LockSimpleIcon size={14} weight="regular" aria-hidden="true" />
                <span>Aturan terkunci</span>
              </span>
            ) : null}
          </div>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            {merchantDetail
              ? `Kelola program, hadiah, tampilan kartu, dan QR pendaftaran ${merchantDetail.name}.`
              : "Kelola program loyalty, hadiah, dan QR pendaftaran kedai."}
          </p>
        </div>

        {ownerMerchants.length > 1 ? (
          <div className="w-full max-w-[320px]">
            <SelectField
              id="program-merchant-select"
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

      <AsyncRegion
        status={loadState}
        loadingLabel="Memuat pengaturan program loyalty"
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
              emptyTitle="Program loyalty belum disiapkan"
              emptyDescription="Susun aturan perolehan, hadiah pertama, dan tampilan kartu dalam 4 langkah singkat."
              emptyAction={
                <Action asChild variant="primary">
                  <Link href="/owner/setup/1" prefetch={false}>
                    <RocketLaunchIcon
                      size={20}
                      weight="regular"
                      aria-hidden="true"
                    />
                    <span>Mulai atur program</span>
                  </Link>
                </Action>
              }
            />
          ) : (
            <div className="flex flex-col gap-6">
              {!program.published_at ? (
                <StatusBanner
                  tone="warning"
                  message="Program masih berstatus draf dan belum dapat diakses pelanggan melalui tautan pendaftaran."
                  action={
                    <Action asChild variant="primary" size="compact">
                      <Link href="/owner/setup/review" prefetch={false}>
                        <span>Tinjau & aktifkan</span>
                        <ArrowRightIcon
                          size={18}
                          weight="regular"
                          aria-hidden="true"
                        />
                      </Link>
                    </Action>
                  }
                />
              ) : (
                <PrintableQrCard
                  merchantName={merchantDetail.name}
                  slug={merchantDetail.slug}
                  joinUrl={program.join_url}
                />
              )}

              <RulesEditorSection
                key={`rules-${program.id}-${program.version}`}
                merchantId={merchantDetail.id}
                program={program}
                onSaved={(updated) => setProgram(updated)}
              />

              <RewardsEditorSection
                program={program}
                showOldQrNotice={Boolean(program.published_at)}
                onUpdated={(nextRewards) =>
                  setProgram({ ...program, rewards: nextRewards })
                }
              />

              <CardDesignEditorSection
                key={`design-${program.id}-${program.version}`}
                merchantId={merchantDetail.id}
                program={program}
                onUpdated={(updated) => setProgram(updated)}
                defaultPreviewOpenOnMobile={false}
              />
            </div>
          )
        ) : null}
      </AsyncRegion>
    </div>
  );
}
