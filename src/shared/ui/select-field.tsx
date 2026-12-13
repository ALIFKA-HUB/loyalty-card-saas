"use client";

import { CaretDownIcon, WarningCircleIcon } from "@phosphor-icons/react";
import * as Label from "@radix-ui/react-label";
import type { ReactElement, SelectHTMLAttributes } from "react";

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectFieldProps
  extends SelectHTMLAttributes<HTMLSelectElement> {
  id: string;
  label: string;
  options: readonly SelectOption[];
  hint?: string;
  error?: string;
}

export function SelectField({
  id,
  label,
  options,
  hint,
  error,
  className = "",
  "aria-describedby": ariaDescribedBy,
  ...selectProps
}: SelectFieldProps): ReactElement {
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
      <div className="relative">
        <select
          id={id}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={describedBy}
          className={[
            "min-h-[48px] w-full appearance-none rounded-[10px] bg-[var(--surface)] py-3 pr-10 pl-4",
            "text-[16px] leading-[24px] font-medium text-[var(--text)]",
            "border transition-colors duration-150",
            error
              ? "border-[var(--danger)]"
              : "border-[var(--secondary)] focus:border-[var(--text)]",
            "disabled:cursor-not-allowed disabled:opacity-55",
            className,
          ]
            .filter(Boolean)
            .join(" ")}
          {...selectProps}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <CaretDownIcon
          size={18}
          weight="regular"
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-[var(--secondary)]"
        />
      </div>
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
