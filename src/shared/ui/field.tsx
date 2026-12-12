"use client";

import { WarningCircleIcon } from "@phosphor-icons/react";
import * as Label from "@radix-ui/react-label";
import type { InputHTMLAttributes, ReactElement } from "react";

export interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: string;
  hint?: string;
  error?: string;
}

export function Field({
  id,
  label,
  hint,
  error,
  className = "",
  "aria-describedby": ariaDescribedBy,
  ...inputProps
}: FieldProps): ReactElement {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy =
    [ariaDescribedBy, hintId, errorId].filter(Boolean).join(" ") || undefined;

  return (
    <div className="flex flex-col gap-2">
      <Label.Root
        htmlFor={id}
        className="text-[16px] leading-[24px] font-semibold text-[var(--text)]"
      >
        {label}
      </Label.Root>
      <input
        id={id}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={describedBy}
        className={[
          "min-h-[48px] w-full rounded-[10px] bg-[var(--surface)] px-4 py-3",
          "text-[16px] leading-[24px] font-medium text-[var(--text)]",
          "placeholder:text-[var(--secondary)]/80",
          "border transition-colors duration-150",
          error
            ? "border-[var(--danger)]"
            : "border-[var(--secondary)] focus:border-[var(--text)]",
          "disabled:cursor-not-allowed disabled:opacity-55",
          className,
        ]
          .filter(Boolean)
          .join(" ")}
        {...inputProps}
      />
      {hint ? (
        <p id={hintId} className="type-caption text-[var(--secondary)]">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="type-caption flex items-start gap-1.5 text-[var(--danger)]"
        >
          <WarningCircleIcon
            size={18}
            weight="regular"
            aria-hidden="true"
            className="mt-0.5 shrink-0"
          />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
