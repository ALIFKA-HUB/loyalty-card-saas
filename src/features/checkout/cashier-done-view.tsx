"use client";

import { CheckCircleIcon, GiftIcon, QrCodeIcon } from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { requestJson } from "@/shared/client/api";
import type {
  TransactionDetail,
  TransactionResult,
} from "@/shared/client/checkout-types";
import { formatDateTimeId } from "@/shared/client/format";
import { unitLabelForMode, type ProgramMode } from "@/shared/client/program-types";
import { Action } from "@/shared/ui/action";

export interface CashierDoneViewProps {
  result: TransactionResult;
  mode?: ProgramMode;
  outletId?: string | null;
}

export function CashierDoneView({
  result,
  mode = "stamp_item",
  outletId,
}: CashierDoneViewProps): ReactElement {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [receipt, setReceipt] = useState<string | null>(null);

  useEffect(() => {
    headingRef.current?.focus();
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) {
        return;
      }
      void requestJson<TransactionDetail>(
        `/api/v1/transactions/${encodeURIComponent(result.transaction_id)}`,
      ).then((res) => {
        if (!cancelled && res.ok && res.data.receipt) {
          setReceipt(res.data.receipt);
        }
      });
    });
    return () => {
      cancelled = true;
    };
  }, [result.transaction_id]);

  const unitLabel = unitLabelForMode(mode);
  const nextScanHref = outletId
    ? `/cashier?outlet=${encodeURIComponent(outletId)}`
    : "/cashier";

  return (
    <section
      aria-live="polite"
      className="mx-auto flex w-full max-w-[560px] flex-col items-center gap-6 rounded-[20px] border border-[var(--success)] bg-[var(--surface)] p-6 text-center sm:p-8"
    >
      <div className="flex h-16 w-16 items-center justify-center rounded-full border border-[var(--success)]/35 bg-[var(--success)]/10 text-[var(--success)]">
        <CheckCircleIcon size={36} weight="regular" aria-hidden="true" />
      </div>

      <div className="flex flex-col gap-1.5">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="type-screen-title text-[var(--text)]"
        >
          Berhasil
        </h1>
        <p className="type-caption text-[var(--secondary)]">
          {receipt ? (
            <>
              Struk{" "}
              <strong className="font-mono font-bold text-[var(--text)]">
                {receipt}
              </strong>{" "}
              ·{" "}
            </>
          ) : null}
          {result.outlet_name}, {formatDateTimeId(result.occurred_at)}
        </p>
      </div>

      <dl className="flex w-full flex-col gap-3 rounded-[16px] border border-[var(--divider)] bg-[var(--canvas)] p-4 text-left">
        {result.spent > 0 ? (
          <div className="flex items-center justify-between gap-3">
            <dt className="text-[15px] text-[var(--secondary)]">
              {result.reward_name ?? "Penukaran hadiah"}
            </dt>
            <dd className="tabular-nums text-[18px] font-extrabold text-[var(--danger)]">
              −{result.spent} {unitLabel}
            </dd>
          </div>
        ) : null}

        {result.earned > 0 || result.spent === 0 ? (
          <div className="flex items-center justify-between gap-3">
            <dt className="text-[15px] text-[var(--secondary)]">
              {mode === "points"
                ? "Pembelian berbayar"
                : mode === "stamp_receipt"
                  ? "Transaksi berbayar"
                  : "Item berbayar"}
            </dt>
            <dd className="tabular-nums text-[20px] font-extrabold text-[var(--success)]">
              {result.earned > 0 ? `+${result.earned}` : "0"} {unitLabel}
            </dd>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-3 border-t border-[var(--divider)] pt-3">
          <dt className="font-bold text-[var(--text)]">Saldo akhir</dt>
          <dd className="tabular-nums text-[22px] font-extrabold text-[var(--text)]">
            {result.balance_after} {unitLabel}
          </dd>
        </div>
      </dl>

      {result.spent > 0 && result.reward_name ? (
        <div
          role="status"
          className="flex w-full items-center justify-center gap-2.5 rounded-[16px] border border-[var(--primary-border)] bg-[var(--primary)]/25 px-4 py-3.5 text-[16px] leading-[22px] font-extrabold text-[var(--text)]"
        >
          <GiftIcon size={22} weight="regular" aria-hidden="true" />
          <span>Serahkan {result.reward_name}</span>
        </div>
      ) : null}

      <Action asChild variant="primary" fullWidth>
        <Link href={nextScanHref} prefetch={false}>
          <QrCodeIcon size={20} weight="regular" aria-hidden="true" />
          <span>Scan berikutnya</span>
        </Link>
      </Action>
    </section>
  );
}
