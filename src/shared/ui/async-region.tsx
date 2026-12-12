"use client";

import { TrayIcon, WarningOctagonIcon } from "@phosphor-icons/react";
import type { ReactElement, ReactNode } from "react";

export interface RegionProps {
  status: "loading" | "empty" | "error" | "full";
  loadingLabel?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  errorMessage?: string;
  errorAction?: ReactNode;
  children?: ReactNode;
}

export function AsyncRegion({
  status,
  loadingLabel = "Memuat data",
  emptyTitle = "Belum ada data",
  emptyDescription,
  emptyAction,
  errorMessage = "Terjadi kesalahan saat memuat data.",
  errorAction,
  children,
}: RegionProps): ReactElement {
  if (status === "loading") {
    return (
      <section
        aria-busy="true"
        aria-label={loadingLabel}
        className="flex flex-col gap-3 rounded-[20px] bg-[var(--surface)] p-5"
      >
        <div className="saffron-skeleton h-6 w-2/5 rounded-[8px] bg-[var(--divider)]" />
        <div className="saffron-skeleton h-4 w-4/5 rounded-[8px] bg-[var(--divider)]" />
        <div className="saffron-skeleton mt-2 h-12 w-full rounded-[12px] bg-[var(--divider)]" />
      </section>
    );
  }

  if (status === "empty") {
    return (
      <section className="flex flex-col items-start gap-3 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6">
        <TrayIcon
          size={24}
          weight="regular"
          aria-hidden="true"
          className="text-[var(--secondary)]"
        />
        <div className="flex flex-col gap-1">
          <h2 className="type-section-title text-[var(--text)]">{emptyTitle}</h2>
          {emptyDescription ? (
            <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
              {emptyDescription}
            </p>
          ) : null}
        </div>
        {emptyAction ? <div className="mt-2">{emptyAction}</div> : null}
      </section>
    );
  }

  if (status === "error") {
    return (
      <section
        role="alert"
        className="flex flex-col items-start gap-3 rounded-[20px] border border-[var(--danger)] bg-[var(--surface)] p-6"
      >
        <div className="flex items-start gap-2.5 text-[var(--danger)]">
          <WarningOctagonIcon
            size={24}
            weight="regular"
            aria-hidden="true"
            className="mt-0.5 shrink-0"
          />
          <p className="text-[16px] leading-[24px] font-semibold">
            {errorMessage}
          </p>
        </div>
        {errorAction ? <div className="mt-1">{errorAction}</div> : null}
      </section>
    );
  }

  return <>{children}</>;
}
