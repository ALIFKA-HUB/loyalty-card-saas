"use client";

import { CheckIcon, CopyIcon, LinkIcon, XIcon } from "@phosphor-icons/react";
import { useState, type ReactElement } from "react";
import { formatDateTimeId } from "@/shared/client/format";
import { Action } from "@/shared/ui/action";

export interface CopyInviteBannerProps {
  title: string;
  recipientLabel: string;
  inviteUrl: string;
  expiresAt: string;
  onDismiss?: () => void;
}

export function CopyInviteBanner({
  title,
  recipientLabel,
  inviteUrl,
  expiresAt,
  onDismiss,
}: CopyInviteBannerProps): ReactElement {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);

  async function handleCopy(): Promise<void> {
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopyError(true);
    }
  }

  return (
    <section
      aria-live="polite"
      className="flex flex-col gap-3 rounded-[20px] border border-[var(--primary-border)] bg-[var(--surface)] p-5 shadow-xs"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <LinkIcon
            size={22}
            weight="regular"
            aria-hidden="true"
            className="mt-0.5 shrink-0 text-[var(--text)]"
          />
          <div className="flex flex-col gap-1">
            <h2 className="type-section-title text-[var(--text)]">{title}</h2>
            <p className="type-caption text-[var(--secondary)]">
              Untuk {recipientLabel}. Tautan ini hanya ditampilkan satu kali —
              salin dan kirim langsung melalui jalur pribadi.
            </p>
          </div>
        </div>

        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Tutup banner tautan undangan"
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[10px] text-[var(--secondary)] hover:bg-[var(--canvas)] hover:text-[var(--text)]"
          >
            <XIcon size={20} weight="regular" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="rounded-[12px] border border-[var(--divider)] bg-[var(--canvas)] p-3">
        <p className="break-all font-mono text-[13px] leading-[20px] text-[var(--text)] select-all">
          {inviteUrl}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="type-caption text-[var(--secondary)]">
          Berlaku hingga {formatDateTimeId(expiresAt)}
        </p>

        <Action
          variant="primary"
          size="compact"
          onClick={() => void handleCopy()}
        >
          {copied ? (
            <>
              <CheckIcon size={18} weight="regular" aria-hidden="true" />
              <span>Tautan disalin</span>
            </>
          ) : (
            <>
              <CopyIcon size={18} weight="regular" aria-hidden="true" />
              <span>Salin tautan</span>
            </>
          )}
        </Action>
      </div>

      {copyError ? (
        <p role="alert" className="type-caption text-[var(--danger)]">
          Browser menolak salin otomatis. Pilih teks tautan di atas lalu salin
          secara manual.
        </p>
      ) : null}
    </section>
  );
}
