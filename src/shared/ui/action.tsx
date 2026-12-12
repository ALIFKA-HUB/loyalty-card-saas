"use client";

import { CircleNotchIcon } from "@phosphor-icons/react";
import { Slot } from "@radix-ui/react-slot";
import {
  useId,
  type ButtonHTMLAttributes,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";

export interface ActionProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "danger" | "ghost";
  size?: "default" | "compact";
  pending?: boolean;
  pendingLabel?: string;
  disabledReason?: string;
  fullWidth?: boolean;
  asChild?: boolean;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<NonNullable<ActionProps["variant"]>, string> = {
  primary:
    "bg-[var(--primary)] text-[var(--on-primary)] border border-[var(--primary-border)] hover:opacity-95",
  secondary:
    "bg-[var(--surface)] text-[var(--text)] border border-[var(--secondary)] hover:border-[var(--text)]",
  danger:
    "bg-transparent text-[var(--danger)] border border-[var(--danger)] hover:bg-[var(--surface)]",
  ghost:
    "bg-transparent text-[var(--text)] border border-transparent hover:bg-[var(--surface)]",
};

const SIZE_CLASSES: Record<NonNullable<ActionProps["size"]>, string> = {
  default: "min-h-[52px] px-5 py-3 text-[16px] leading-[22px] font-bold",
  compact: "min-h-[44px] px-4 py-2.5 text-[14px] leading-[20px] font-bold",
};

export function Action({
  variant = "primary",
  size = "default",
  pending = false,
  pendingLabel = "Memproses…",
  disabled = false,
  disabledReason,
  fullWidth = false,
  asChild = false,
  type = "button",
  className = "",
  onClick,
  children,
  "aria-describedby": ariaDescribedBy,
  ...rest
}: ActionProps): ReactElement {
  const reasonId = useId();
  const isBlocked = disabled || pending;
  const showReason = Boolean(disabled && !pending && disabledReason);

  const describedBy =
    [ariaDescribedBy, showReason ? reasonId : undefined]
      .filter(Boolean)
      .join(" ") || undefined;

  const baseClasses = [
    "saffron-press inline-flex items-center justify-center gap-2 rounded-[12px]",
    "cursor-pointer select-none whitespace-nowrap",
    "disabled:cursor-not-allowed disabled:opacity-55",
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    fullWidth ? "w-full" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  function handleClick(event: MouseEvent<HTMLButtonElement>): void {
    if (isBlocked) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  }

  if (asChild && !isBlocked) {
    return (
      <Slot className={baseClasses} aria-describedby={describedBy}>
        {children}
      </Slot>
    );
  }

  return (
    <div className={fullWidth ? "w-full" : "inline-flex flex-col"}>
      <button
        type={type}
        disabled={isBlocked}
        aria-busy={pending ? "true" : undefined}
        aria-describedby={describedBy}
        className={baseClasses}
        onClick={handleClick}
        {...rest}
      >
        {pending ? (
          <>
            <CircleNotchIcon
              size={20}
              weight="regular"
              aria-hidden="true"
              className="saffron-spin animate-spin shrink-0"
            />
            <span>{pendingLabel}</span>
          </>
        ) : (
          children
        )}
      </button>
      {showReason ? (
        <p
          id={reasonId}
          className="type-caption mt-1.5 text-[var(--secondary)]"
        >
          {disabledReason}
        </p>
      ) : null}
    </div>
  );
}
