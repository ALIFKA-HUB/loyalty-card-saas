"use client";

import { UserCircleIcon } from "@phosphor-icons/react";
import Link from "next/link";
import type { ReactElement } from "react";
import type { OwnerAccessStatus } from "@/features/merchants/outlets-view";
import { Action } from "@/shared/ui/action";
import { AsyncRegion } from "@/shared/ui/async-region";

export interface OwnerAccessGateProps {
  title: string;
  description: string;
  nextPath: string;
  accessStatus: Exclude<OwnerAccessStatus, "authorized">;
  userEmail: string | null;
}

export function OwnerAccessGate({
  title,
  description,
  nextPath,
  accessStatus,
  userEmail,
}: OwnerAccessGateProps): ReactElement {
  if (accessStatus === "unauthenticated") {
    return (
      <section className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h1 tabIndex={-1} className="type-screen-title text-[var(--text)]">
            {title}
          </h1>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            {description}
          </p>
        </div>

        <div className="rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6">
          <Action asChild fullWidth>
            <Link
              href={`/account?next=${encodeURIComponent(nextPath)}`}
              prefetch={false}
            >
              <UserCircleIcon size={20} weight="regular" aria-hidden="true" />
              <span>Masuk ke akun pemilik</span>
            </Link>
          </Action>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 tabIndex={-1} className="type-screen-title text-[var(--text)]">
          {title}
        </h1>
        <p className="type-caption text-[var(--secondary)]">
          Masuk sebagai {userEmail ?? "akun terverifikasi"}.
        </p>
      </div>

      <AsyncRegion
        status="empty"
        emptyTitle="Akses khusus pemilik kedai"
        emptyDescription="Akun ini belum terdaftar sebagai pemilik kedai aktif. Gunakan akun pemilik atau buka tautan undangan pemilik terlebih dahulu."
        emptyAction={
          <div className="flex flex-wrap gap-3">
            <Action asChild variant="primary" size="compact">
              <Link href="/cashier" prefetch={false}>
                <span>Buka layar kasir</span>
              </Link>
            </Action>
            <Action asChild variant="secondary" size="compact">
              <Link href="/account" prefetch={false}>
                <span>Kelola akun</span>
              </Link>
            </Action>
          </div>
        }
      />
    </section>
  );
}
