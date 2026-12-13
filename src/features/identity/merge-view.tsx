"use client";

import {
  ArrowLeftIcon,
  ArrowsMergeIcon,
  CheckCircleIcon,
  ClockCountdownIcon,
  UserCheckIcon,
  WalletIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { createIdempotencyKey, requestJson } from "@/shared/client/api";
import { formatDateTimeId } from "@/shared/client/format";
import { unitLabelForMode } from "@/shared/client/program-types";
import type {
  MergeCancelResult,
  MergeConfirmResult,
  MergePreview,
} from "@/shared/client/wallet-types";
import { Action } from "@/shared/ui/action";
import { AsyncRegion } from "@/shared/ui/async-region";
import { StatusBanner } from "@/shared/ui/status-banner";

export interface MergeViewProps {
  intentId: string | null;
}

type MergePhase =
  | "loading"
  | "empty"
  | "preview"
  | "expired"
  | "error"
  | "success";

export function MergeView({ intentId }: MergeViewProps): ReactElement {
  const router = useRouter();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const confirmKeyVersionRef = useRef<{ version: number; key: string } | null>(
    null,
  );
  const cancelKeyRef = useRef<string>("");

  const [phase, setPhase] = useState<MergePhase>(
    intentId ? "loading" : "empty",
  );
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const [confirmPending, setConfirmPending] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);
  const [mergedResult, setMergedResult] = useState<MergeConfirmResult | null>(
    null,
  );

  const fetchPreview = useCallback(async (targetIntentId: string) => {
    const res = await requestJson<MergePreview>(
      `/api/v1/wallet/merge-intents/${encodeURIComponent(targetIntentId)}`,
    );

    if (!res.ok) {
      if (res.code === "MERGE_EXPIRED" || res.status === 410) {
        setErrorMessage(
          res.message ||
            "Sesi penggabungan sudah kedaluwarsa atau dibatalkan. Kartu tamu Anda tetap aman terpisah.",
        );
        setPhase("expired");
        return;
      }
      setErrorMessage(res.message);
      setPhase("error");
      return;
    }

    setPreview(res.data);
    confirmKeyVersionRef.current = {
      version: res.data.version,
      key: createIdempotencyKey(),
    };
    setPhase("preview");
  }, []);

  useEffect(() => {
    headingRef.current?.focus();
  }, [phase]);

  useEffect(() => {
    if (!intentId) {
      return;
    }
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void fetchPreview(intentId);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [fetchPreview, intentId]);

  async function handleConfirm(): Promise<void> {
    if (!intentId || !preview || confirmPending || cancelPending) {
      return;
    }

    setNoticeMessage(null);
    if (
      !confirmKeyVersionRef.current ||
      confirmKeyVersionRef.current.version !== preview.version
    ) {
      confirmKeyVersionRef.current = {
        version: preview.version,
        key: createIdempotencyKey(),
      };
    }

    setConfirmPending(true);
    const res = await requestJson<MergeConfirmResult>(
      `/api/v1/wallet/merge-intents/${encodeURIComponent(intentId)}/confirm`,
      {
        method: "POST",
        body: { version: preview.version },
        idempotencyKey: confirmKeyVersionRef.current.key,
      },
    );
    setConfirmPending(false);

    if (!res.ok) {
      if (res.code === "STALE_VERSION" || res.status === 409) {
        setNoticeMessage(
          "Saldo kartu berubah selama peninjauan. Pratinjau diperbarui, silakan periksa kembali sebelum menggabungkan.",
        );
        await fetchPreview(intentId);
        return;
      }
      if (res.code === "MERGE_EXPIRED" || res.status === 410) {
        setErrorMessage(
          res.message ||
            "Sesi penggabungan sudah kedaluwarsa. Mulai ulang proses masuk dari halaman Akun.",
        );
        setPhase("expired");
        return;
      }

      setNoticeMessage(res.message);
      if (!res.retryable) {
        confirmKeyVersionRef.current = null;
      }
      return;
    }

    setMergedResult(res.data);
    setPhase("success");
    router.push("/wallet");
    router.refresh();
  }

  async function handleCancel(): Promise<void> {
    if (!intentId || confirmPending || cancelPending) {
      return;
    }

    setNoticeMessage(null);
    if (!cancelKeyRef.current) {
      cancelKeyRef.current = createIdempotencyKey();
    }

    setCancelPending(true);
    const res = await requestJson<MergeCancelResult>(
      `/api/v1/wallet/merge-intents/${encodeURIComponent(intentId)}/cancel`,
      {
        method: "POST",
        body: {},
        idempotencyKey: cancelKeyRef.current,
      },
    );
    setCancelPending(false);

    if (!res.ok) {
      if (res.code === "MERGE_EXPIRED" || res.status === 410) {
        router.push("/wallet");
        router.refresh();
        return;
      }
      setNoticeMessage(res.message);
      if (!res.retryable) {
        cancelKeyRef.current = "";
      }
      return;
    }

    router.push("/wallet");
    router.refresh();
  }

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
            <span>Kembali ke dompet</span>
          </Link>
        </div>

        {phase === "loading" ? (
          <div className="flex flex-col gap-4">
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="type-screen-title text-[var(--text)]"
            >
              Menyiapkan pratinjau
            </h1>
            <AsyncRegion
              status="loading"
              loadingLabel="Memuat pratinjau penggabungan kartu"
            />
          </div>
        ) : null}

        {phase === "empty" ? (
          <section className="flex flex-col gap-4">
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="type-screen-title text-[var(--text)]"
            >
              Gabungkan kartu?
            </h1>
            <AsyncRegion
              status="empty"
              emptyTitle="Sesi penggabungan belum dimulai"
              emptyDescription="Masuk dari halaman Akun ketika Anda memiliki kartu tamu untuk meninjau penggabungan saldo."
              emptyAction={
                <div className="flex flex-wrap gap-3">
                  <Action asChild variant="primary" size="compact">
                    <Link href="/account" prefetch={false}>
                      <span>Buka halaman akun</span>
                    </Link>
                  </Action>
                  <Action asChild variant="secondary" size="compact">
                    <Link href="/wallet" prefetch={false}>
                      <span>Buka dompet</span>
                    </Link>
                  </Action>
                </div>
              }
            />
          </section>
        ) : null}

        {phase === "expired" ? (
          <section className="flex flex-col gap-5">
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="type-screen-title text-[var(--text)]"
            >
              Waktu penggabungan habis
            </h1>

            <div
              role="alert"
              className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5"
            >
              <div className="flex items-start gap-3">
                <ClockCountdownIcon
                  size={24}
                  weight="regular"
                  aria-hidden="true"
                  className="mt-0.5 shrink-0 text-[var(--primary)]"
                />
                <div className="flex flex-col gap-1">
                  <p className="text-[16px] leading-[24px] font-bold text-[var(--text)]">
                    {errorMessage}
                  </p>
                  <p className="type-caption text-[var(--secondary)]">
                    Saldo kartu tamu Anda tetap aman di browser ini. Mulai ulang
                    proses masuk dari halaman Akun bila ingin menggabungkan.
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-3">
                <Action asChild variant="primary" fullWidth>
                  <Link href="/account" prefetch={false}>
                    <span>Mulai ulang di halaman akun</span>
                  </Link>
                </Action>
                <Action asChild variant="secondary" fullWidth>
                  <Link href="/wallet" prefetch={false}>
                    <span>Kembali sebagai tamu ke dompet</span>
                  </Link>
                </Action>
              </div>
            </div>
          </section>
        ) : null}

        {phase === "error" ? (
          <section className="flex flex-col gap-5">
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="type-screen-title text-[var(--text)]"
            >
              Gagal memuat pratinjau
            </h1>

            <AsyncRegion
              status="error"
              errorMessage={errorMessage}
              errorAction={
                <div className="flex flex-wrap gap-3">
                  {intentId ? (
                    <Action
                      variant="primary"
                      size="compact"
                      onClick={() => {
                        setPhase("loading");
                        void fetchPreview(intentId);
                      }}
                    >
                      <span>Coba lagi</span>
                    </Action>
                  ) : null}
                  <Action asChild variant="secondary" size="compact">
                    <Link href="/account" prefetch={false}>
                      <span>Kembali ke akun</span>
                    </Link>
                  </Action>
                </div>
              }
            />
          </section>
        ) : null}

        {phase === "success" && mergedResult ? (
          <section className="flex flex-col gap-5">
            <div className="flex flex-col gap-3 rounded-[20px] border border-[var(--success)] bg-[var(--surface)] p-6">
              <div className="flex items-center gap-2.5 text-[var(--success)]">
                <CheckCircleIcon
                  size={24}
                  weight="regular"
                  aria-hidden="true"
                />
                <h1
                  ref={headingRef}
                  tabIndex={-1}
                  className="type-screen-title text-[var(--text)]"
                >
                  Kartu digabungkan
                </h1>
              </div>

              <p className="text-[16px] leading-[24px] text-[var(--text)]">
                <span className="tabular-nums font-bold">
                  {mergedResult.merged_count}
                </span>{" "}
                kartu dari sesi tamu telah digabungkan ke akun tetap Anda.
                Membuka dompet…
              </p>

              <Action asChild variant="primary" fullWidth>
                <Link href="/wallet" prefetch={false}>
                  <WalletIcon size={20} weight="regular" aria-hidden="true" />
                  <span>Buka dompet sekarang</span>
                </Link>
              </Action>
            </div>
          </section>
        ) : null}

        {phase === "preview" && preview ? (
          <section className="flex flex-col gap-6">
            <div className="flex flex-col gap-2">
              <h1
                ref={headingRef}
                tabIndex={-1}
                className="type-screen-title text-[var(--text)]"
              >
                Gabungkan kartu?
              </h1>
              <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
                Periksa rincian saldo di akun tujuan dan kartu di HP ini
                sebelum menyetujui penggabungan.
              </p>
            </div>

            {noticeMessage ? (
              <StatusBanner tone="warning" message={noticeMessage} />
            ) : null}

            <div className="flex flex-col gap-2 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-4">
              <div className="flex items-center gap-2 text-[var(--secondary)]">
                <UserCheckIcon size={18} weight="regular" aria-hidden="true" />
                <span className="type-caption font-semibold">Akun tujuan</span>
              </div>
              <p className="break-all text-[16px] leading-[24px] font-bold text-[var(--text)]">
                {preview.target_email ?? "Akun terverifikasi"}
              </p>
              <p className="type-caption text-[var(--secondary)]">
                Tinjauan berlaku hingga {formatDateTimeId(preview.expires_at)}
              </p>
            </div>

            {preview.cards.length === 0 ? (
              <AsyncRegion
                status="empty"
                emptyTitle="Tidak ada kartu tamu untuk dipindah"
                emptyDescription="Dompet tamu tidak memiliki kartu aktif."
              />
            ) : (
              <ul className="flex flex-col gap-3">
                {preview.cards.map((item) => {
                  const unit = unitLabelForMode(item.mode);
                  return (
                    <li
                      key={item.merchant_id}
                      className="flex flex-col gap-3 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5"
                    >
                      <h2 className="type-section-title text-[var(--text)]">
                        {item.merchant_name}
                      </h2>

                      <dl className="flex flex-col gap-2 text-[15px] leading-[22px]">
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-[var(--secondary)]">Di akun</dt>
                          <dd className="tabular-nums font-semibold text-[var(--text)]">
                            {item.target} {unit}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-[var(--secondary)]">Di HP ini</dt>
                          <dd className="tabular-nums font-semibold text-[var(--text)]">
                            {item.source} {unit}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3 border-t border-[var(--divider)] pt-2">
                          <dt className="font-bold text-[var(--text)]">Hasil</dt>
                          <dd className="tabular-nums text-[18px] leading-[26px] font-extrabold text-[var(--primary)]">
                            {item.result} {unit}
                          </dd>
                        </div>
                      </dl>
                    </li>
                  );
                })}
              </ul>
            )}

            <p className="type-caption text-[var(--secondary)]">
              Setelah digabungkan, saldo di HP ini dipindahkan ke akun tujuan
              dan sesi tamu ditutup. Jika dibatalkan, kedua saldo tetap
              terpisah.
            </p>

            <div className="flex flex-col gap-3">
              <Action
                variant="primary"
                fullWidth
                pending={confirmPending}
                pendingLabel="Menggabungkan…"
                disabled={cancelPending || preview.cards.length === 0}
                onClick={() => void handleConfirm()}
              >
                <ArrowsMergeIcon
                  size={20}
                  weight="regular"
                  aria-hidden="true"
                />
                <span>Gabungkan kartu</span>
              </Action>

              <Action
                variant="secondary"
                fullWidth
                pending={cancelPending}
                pendingLabel="Membatalkan…"
                disabled={confirmPending}
                onClick={() => void handleCancel()}
              >
                <span>Kembali sebagai tamu</span>
              </Action>
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
}
