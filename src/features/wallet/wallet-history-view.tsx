"use client";

import { ArrowLeftIcon, QrCodeIcon } from "@phosphor-icons/react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { requestJson } from "@/shared/client/api";
import { formatDateTimeId } from "@/shared/client/format";
import { unitLabelForMode } from "@/shared/client/program-types";
import type { Card, WalletHistoryItem } from "@/shared/client/wallet-types";
import { Action } from "@/shared/ui/action";
import { AsyncRegion } from "@/shared/ui/async-region";

export interface WalletHistoryViewProps {
  card: Card;
}

export function WalletHistoryView({
  card,
}: WalletHistoryViewProps): ReactElement {
  const headingRef = useRef<HTMLHeadingElement>(null);

  const [loadState, setLoadState] = useState<
    "loading" | "empty" | "error" | "full"
  >("loading");
  const [loadError, setLoadError] = useState("");
  const [items, setItems] = useState<WalletHistoryItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const unitLabel = unitLabelForMode(card.mode);

  const fetchHistory = useCallback(
    async (cursor?: string) => {
      const url = cursor
        ? `/api/v1/wallet/cards/${encodeURIComponent(card.id)}/history?limit=25&cursor=${encodeURIComponent(cursor)}`
        : `/api/v1/wallet/cards/${encodeURIComponent(card.id)}/history?limit=25`;

      const res = await requestJson<WalletHistoryItem[]>(url);

      if (cursor) {
        setLoadingMore(false);
      }

      if (!res.ok) {
        if (cursor) {
          setLoadError(res.message);
        } else {
          setLoadError(res.message);
          setLoadState("error");
        }
        return;
      }

      if (cursor) {
        setItems((prev) => [...prev, ...res.data]);
        setNextCursor(res.nextCursor ?? null);
      } else {
        setItems(res.data);
        setNextCursor(res.nextCursor ?? null);
        setLoadState(res.data.length === 0 ? "empty" : "full");
      }
    },
    [card.id],
  );

  useEffect(() => {
    headingRef.current?.focus();
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void fetchHistory();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [fetchHistory]);

  return (
    <div className="min-h-dvh bg-[var(--canvas)] text-[var(--text)]">
      <main className="safe-area-bottom mx-auto flex w-full max-w-[480px] flex-col gap-6 px-4 pt-6 pb-12 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/wallet"
            prefetch={false}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] pr-2 text-[15px] font-semibold text-[var(--secondary)] hover:text-[var(--text)]"
          >
            <ArrowLeftIcon size={20} weight="regular" aria-hidden="true" />
            <span>Dompet</span>
          </Link>

          {card.state !== "archived" ? (
            <Link
              href={`/wallet/${card.id}/qr`}
              prefetch={false}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] px-2 text-[15px] font-semibold text-[var(--primary)] hover:underline"
            >
              <QrCodeIcon size={18} weight="regular" aria-hidden="true" />
              <span>Tampilkan QR</span>
            </Link>
          ) : null}
        </div>

        <header className="flex flex-col gap-1">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title text-[var(--text)]"
          >
            Riwayat {card.merchant_name}
          </h1>
          <p className="type-caption text-[var(--secondary)]">
            Saldo saat ini:{" "}
            <strong className="tabular-nums font-bold text-[var(--text)]">
              {card.balance} {unitLabel}
            </strong>
          </p>
        </header>

        <AsyncRegion
          status={loadState}
          loadingLabel="Memuat riwayat transaksi"
          errorMessage={loadError}
          errorAction={
            <Action
              variant="secondary"
              size="compact"
              onClick={() => {
                setLoadState("loading");
                void fetchHistory();
              }}
            >
              <span>Muat ulang</span>
            </Action>
          }
          emptyTitle="Belum ada riwayat transaksi"
          emptyDescription={
            card.state === "archived"
              ? "Program kedai ini telah diarsipkan dan belum mencatat transaksi pada kartu ini."
              : "Tunjukkan QR kartu Anda kepada kasir saat melakukan pembelian untuk mulai mengumpulkan progres."
          }
          emptyAction={
            card.state !== "archived" ? (
              <Action asChild variant="primary" size="compact">
                <Link href={`/wallet/${card.id}/qr`} prefetch={false}>
                  <QrCodeIcon size={18} weight="regular" aria-hidden="true" />
                  <span>Tampilkan QR</span>
                </Link>
              </Action>
            ) : (
              <Action asChild variant="secondary" size="compact">
                <Link href="/wallet" prefetch={false}>
                  <span>Kembali ke dompet</span>
                </Link>
              </Action>
            )
          }
        >
          <div className="flex flex-col gap-4">
            <ul className="flex flex-col gap-3">
              {items.map((item) => {
                const isReversal = item.kind === "reversal";

                return (
                  <li
                    key={item.transaction_id}
                    className="flex flex-col gap-2 rounded-[16px] border border-[var(--divider)] bg-[var(--surface)] p-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="truncate text-[15px] leading-[22px] font-bold text-[var(--text)]">
                          {item.outlet_name}
                        </span>
                        <span className="type-caption text-[var(--secondary)]">
                          {formatDateTimeId(item.occurred_at)}
                        </span>
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-0.5 text-right tabular-nums">
                        {item.spent > 0 ? (
                          <span className="text-[15px] font-bold text-[var(--danger)]">
                            −{item.spent} {unitLabel}
                          </span>
                        ) : null}
                        {item.earned > 0 || item.spent === 0 ? (
                          <span
                            className={[
                              "text-[15px] font-bold",
                              item.earned > 0
                                ? "text-[var(--success)]"
                                : "text-[var(--secondary)]",
                            ].join(" ")}
                          >
                            {item.earned > 0 ? `+${item.earned}` : "0"}{" "}
                            {unitLabel}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {item.reward_name || item.reversed || isReversal ? (
                      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--divider)] pt-2">
                        {item.reward_name ? (
                          <span className="type-caption text-[var(--secondary)]">
                            Hadiah: {item.reward_name}
                          </span>
                        ) : null}
                        {item.reversed ? (
                          <span className="type-caption rounded-full border border-[var(--danger)]/50 px-2.5 py-0.5 font-semibold text-[var(--danger)]">
                            Dibatalkan
                          </span>
                        ) : null}
                        {isReversal ? (
                          <span className="type-caption rounded-full border border-[var(--divider)] px-2.5 py-0.5 font-semibold text-[var(--secondary)]">
                            Koreksi pembatalan
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>

            {nextCursor ? (
              <Action
                variant="secondary"
                fullWidth
                pending={loadingMore}
                pendingLabel="Memuat…"
                onClick={() => {
                  setLoadingMore(true);
                  void fetchHistory(nextCursor);
                }}
              >
                <span>Muat lebih banyak</span>
              </Action>
            ) : null}
          </div>
        </AsyncRegion>
      </main>
    </div>
  );
}
