"use client";

import {
  CheckCircleIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import type { ReactElement, ReactNode } from "react";

export interface StatusBannerProps {
  tone: "error" | "success" | "warning";
  message: string;
  action?: ReactNode;
}

export function StatusBanner({
  tone,
  message,
  action,
}: StatusBannerProps): ReactElement {
  const isError = tone === "error";
  const isWarning = tone === "warning";

  return (
    <section
      role={isError || isWarning ? "alert" : "status"}
      aria-live={isError || isWarning ? undefined : "polite"}
      className={[
        "flex flex-col gap-3 rounded-[16px] border bg-[var(--surface)] p-4 sm:flex-row sm:items-center sm:justify-between",
        isError
          ? "border-[var(--danger)] text-[var(--danger)]"
          : isWarning
            ? "border-[var(--primary-border)] text-[var(--text)]"
            : "border-[var(--success)] text-[var(--success)]",
      ].join(" ")}
    >
      <div className="flex items-start gap-2.5">
        {isError || isWarning ? (
          <WarningCircleIcon
            size={22}
            weight="regular"
            aria-hidden="true"
            className="mt-0.5 shrink-0"
          />
        ) : (
          <CheckCircleIcon
            size={22}
            weight="regular"
            aria-hidden="true"
            className="mt-0.5 shrink-0"
          />
        )}
        <p className="text-[15px] leading-[22px] font-semibold">{message}</p>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </section>
  );
}
