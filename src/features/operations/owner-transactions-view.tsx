"use client";

import {
  ArrowCounterClockwiseIcon,
  EyeIcon,
  FunnelIcon,
  PlusCircleIcon,
} from "@phosphor-icons/react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
} from "react";
import type { OwnerAccessStatus } from "@/features/merchants/outlets-view";
import { OwnerAccessGate } from "@/features/merchants/owner-access-gate";
import { useOwnerProgram } from "@/features/merchants/use-owner-program";
import { createIdempotencyKey, requestJson } from "@/shared/client/api";
import type {
  TransactionDetail,
  TransactionPurchaseInput,
  TransactionResult,
} from "@/shared/client/checkout-types";
import { formatDateTimeId } from "@/shared/client/format";
import { badgeToneClasses } from "@/shared/client/onboarding-types";
import {
  describeTransactionKind,
  isReviewCaseOpened,
  type MerchantTransactionRow,
  type ReverseTransactionResult,
} from "@/shared/client/operations-types";
import { unitLabelForMode } from "@/shared/client/program-types";
import { Action } from "@/shared/ui/action";
import { AsyncRegion } from "@/shared/ui/async-region";
import { Field } from "@/shared/ui/field";
import { SelectField } from "@/shared/ui/select-field";
import { StatusBanner } from "@/shared/ui/status-banner";

export interface OwnerTransactionsViewProps {
  accessStatus: OwnerAccessStatus;
  userEmail: string | null;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RECEIPT_PATTERN = /^[A-Z0-9._/-]{1,64}$/;

function parsePositiveInt(raw: string): number | null {
  const cleaned = raw.replace(/\D+/g, "");
  if (!cleaned) {
    return null;
  }
  const value = Number.parseInt(cleaned, 10);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function defaultDateTimeLocal(): string {
  const d = new Date(Date.now() - 3600_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function OwnerTransactionsView({
  accessStatus,
  userEmail,
}: OwnerTransactionsViewProps): ReactElement {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const {
    loadState: merchantLoadState,
    loadError: merchantLoadError,
    ownerMerchants,
    selectedMerchantId,
    merchantDetail,
    program,
    selectMerchant,
    reload: reloadMerchant,
  } = useOwnerProgram(accessStatus);

  // ponytail: keep filter and correction panel state inline without extra reducer or modal wrapper
  const [outletFilter, setOutletFilter] = useState("");
  const [receiptFilter, setReceiptFilter] = useState("");
  const [fromFilter, setFromFilter] = useState("");
  const [toFilter, setToFilter] = useState("");

  const [txState, setTxState] = useState<
    "loading" | "empty" | "error" | "full"
  >("loading");
  const [txError, setTxError] = useState("");
  const [rows, setRows] = useState<MerchantTransactionRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerWarning, setBannerWarning] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Rincian & pembatalan transaksi
  const [selectedRow, setSelectedRow] =
    useState<MerchantTransactionRow | null>(null);
  const [selectedDetail, setSelectedDetail] =
    useState<TransactionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [reversingRow, setReversingRow] =
    useState<MerchantTransactionRow | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [reverseReasonError, setReverseReasonError] = useState<
    string | undefined
  >();
  const [reversePending, setReversePending] = useState(false);

  // Formulir klaim susulan
  const [showClaimForm, setShowClaimForm] = useState(false);
  const [claimScanId, setClaimScanId] = useState("");
  const [claimOutletId, setClaimOutletId] = useState("");
  const [claimReceipt, setClaimReceipt] = useState("");
  const [claimOccurredAt, setClaimOccurredAt] = useState(defaultDateTimeLocal);
  const [claimEligibleReceipt, setClaimEligibleReceipt] = useState(true);
  const [claimItems, setClaimItems] = useState("1");
  const [claimIdr, setClaimIdr] = useState("");
  const [claimReason, setClaimReason] = useState("");
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimPending, setClaimPending] = useState(false);

  const fetchTransactions = useCallback(
    async (
      merchantId: string,
      filters: {
        outletId: string;
        receipt: string;
        from: string;
        to: string;
      },
      cursor?: string,
    ) => {
      const query = new URLSearchParams();
      if (filters.outletId) query.set("outlet_id", filters.outletId);
      if (filters.receipt.trim()) {
        query.set("receipt", filters.receipt.trim().toUpperCase());
      }
      if (filters.from) query.set("from", filters.from);
      if (filters.to) query.set("to", filters.to);
      if (cursor) query.set("cursor", cursor);

      const qs = query.toString();
      const url = qs
        ? `/api/v1/merchants/${encodeURIComponent(merchantId)}/transactions?${qs}`
        : `/api/v1/merchants/${encodeURIComponent(merchantId)}/transactions`;

      const res = await requestJson<MerchantTransactionRow[]>(url);
      if (cursor) {
        setLoadingMore(false);
      }

      if (!res.ok) {
        if (cursor) {
          setBannerError(res.message);
        } else {
          setTxError(res.message);
          setTxState("error");
        }
        return;
      }

      if (cursor) {
        setRows((prev) => [...prev, ...res.data]);
        setNextCursor(res.nextCursor ?? null);
      } else {
        setRows(res.data);
        setNextCursor(res.nextCursor ?? null);
        setTxState(res.data.length === 0 ? "empty" : "full");
      }
    },
    [],
  );

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    if (accessStatus !== "authorized" || !selectedMerchantId) {
      return;
    }
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void fetchTransactions(selectedMerchantId, {
          outletId: "",
          receipt: "",
          from: "",
          to: "",
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [accessStatus, fetchTransactions, selectedMerchantId]);

  if (accessStatus !== "authorized") {
    return (
      <OwnerAccessGate
        title="Riwayat dan koreksi transaksi"
        description="Masuk sebagai pemilik kedai untuk menelusuri struk, membatalkan transaksi keliru, atau mencatat klaim susulan."
        nextPath="/owner/transactions"
        accessStatus={accessStatus}
        userEmail={userEmail}
      />
    );
  }

  const mode = program?.mode ?? "stamp_item";
  const unitLabel = unitLabelForMode(mode);
  const activeOutlets =
    merchantDetail?.outlets.filter((o) => o.state === "active") ?? [];
  const effectiveClaimOutletId = claimOutletId || activeOutlets[0]?.id || "";

  async function applyFilters(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!selectedMerchantId) return;
    setTxState("loading");
    setBannerError(null);
    await fetchTransactions(selectedMerchantId, {
      outletId: outletFilter,
      receipt: receiptFilter,
      from: fromFilter,
      to: toFilter,
    });
  }

  async function handleResetFilters(): Promise<void> {
    setOutletFilter("");
    setReceiptFilter("");
    setFromFilter("");
    setToFilter("");
    if (!selectedMerchantId) return;
    setTxState("loading");
    await fetchTransactions(selectedMerchantId, {
      outletId: "",
      receipt: "",
      from: "",
      to: "",
    });
  }

  async function handleInspectDetail(
    row: MerchantTransactionRow,
  ): Promise<void> {
    setSelectedRow(row);
    setSelectedDetail(null);
    setDetailLoading(true);
    const res = await requestJson<TransactionDetail>(
      `/api/v1/transactions/${encodeURIComponent(row.transaction_id)}`,
    );
    setDetailLoading(false);
    if (res.ok) {
      setSelectedDetail(res.data);
    } else {
      setBannerError(res.message);
    }
  }

  async function handleConfirmReverse(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (!reversingRow || reversePending) return;

    const trimmedReason = reverseReason.trim();
    setReverseReasonError(undefined);
    setBannerError(null);
    setBannerWarning(null);
    setBannerSuccess(null);

    if (trimmedReason.length < 3) {
      setReverseReasonError("Alasan pembatalan minimal 3 karakter.");
      return;
    }

    setReversePending(true);
    const res = await requestJson<ReverseTransactionResult>(
      `/api/v1/transactions/${encodeURIComponent(reversingRow.transaction_id)}/reverse`,
      {
        method: "POST",
        body: { reason: trimmedReason },
        idempotencyKey: createIdempotencyKey(),
      },
    );
    setReversePending(false);

    if (!res.ok) {
      if (res.fields?.reason) {
        setReverseReasonError(res.fields.reason);
      } else {
        setBannerError(res.message);
      }
      return;
    }

    const receiptLabel = reversingRow.receipt ?? reversingRow.transaction_id.slice(0, 8);
    setReversingRow(null);
    setReverseReason("");

    if (isReviewCaseOpened(res.data)) {
      setBannerWarning(
        `Saldo pelanggan tidak mencukupi untuk pembatalan struk ${receiptLabel}. Kasus tinjauan #${res.data.case_id} dibuka untuk admin platform dan saldo belum diubah.`,
      );
    } else {
      setBannerSuccess(
        `Transaksi ${receiptLabel} berhasil dibatalkan. Saldo akhir kartu sekarang ${res.data.balance_after} ${unitLabel}.`,
      );
    }

    if (selectedMerchantId) {
      await fetchTransactions(selectedMerchantId, {
        outletId: outletFilter,
        receipt: receiptFilter,
        from: fromFilter,
        to: toFilter,
      });
    }
  }

  async function handleLateClaimSubmit(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (claimPending) return;

    setClaimError(null);
    setBannerError(null);
    setBannerWarning(null);
    setBannerSuccess(null);

    const trimmedScan = claimScanId.trim();
    const normalizedReceipt = claimReceipt.trim().toUpperCase();
    const trimmedReason = claimReason.trim();

    if (!UUID_PATTERN.test(trimmedScan)) {
      setClaimError("ID sesi QR earn harus berupa UUID yang valid.");
      return;
    }
    if (!RECEIPT_PATTERN.test(normalizedReceipt)) {
      setClaimError(
        "Nomor struk wajib 1–64 karakter huruf/angka/.-_/, tanpa spasi.",
      );
      return;
    }
    const occurredDate = new Date(claimOccurredAt);
    if (Number.isNaN(occurredDate.getTime())) {
      setClaimError("Tanggal dan jam asli struk tidak valid.");
      return;
    }
    if (occurredDate.getTime() > Date.now()) {
      setClaimError("Waktu transaksi klaim susulan tidak boleh di masa depan.");
      return;
    }
    if (trimmedReason.length < 3) {
      setClaimError("Alasan klaim susulan minimal 3 karakter.");
      return;
    }

    let purchase: TransactionPurchaseInput;
    if (mode === "stamp_receipt") {
      if (!claimEligibleReceipt) {
        setClaimError("Centang konfirmasi pembelian berbayar.");
        return;
      }
      purchase = { eligible_receipt: true };
    } else if (mode === "stamp_item") {
      const count = parsePositiveInt(claimItems);
      if (!count || count > 1000) {
        setClaimError("Jumlah item harus 1–1.000.");
        return;
      }
      purchase = { eligible_items: count };
    } else {
      const idr = parsePositiveInt(claimIdr);
      if (!idr || idr > 100_000_000) {
        setClaimError("Nominal belanja harus Rp1–Rp100.000.000.");
        return;
      }
      purchase = { eligible_idr: idr };
    }

    setClaimPending(true);
    const res = await requestJson<TransactionResult>(
      "/api/v1/transactions/claims",
      {
        method: "POST",
        body: {
          scan_id: trimmedScan,
          ...(effectiveClaimOutletId
            ? { outlet_id: effectiveClaimOutletId }
            : {}),
          receipt: normalizedReceipt,
          purchase,
          occurred_at: occurredDate.toISOString(),
          reason: trimmedReason,
        },
        idempotencyKey: createIdempotencyKey(),
      },
    );
    setClaimPending(false);

    if (!res.ok) {
      setClaimError(res.message);
      return;
    }

    setShowClaimForm(false);
    setClaimScanId("");
    setClaimReceipt("");
    setClaimReason("");
    setBannerSuccess(
      `Klaim susulan struk ${normalizedReceipt} berhasil (+${res.data.earned} ${unitLabel}).`,
    );

    if (selectedMerchantId) {
      await fetchTransactions(selectedMerchantId, {
        outletId: outletFilter,
        receipt: receiptFilter,
        from: fromFilter,
        to: toFilter,
      });
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-col gap-1.5">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title text-[var(--text)]"
          >
            Transaksi dan koreksi
          </h1>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            {merchantDetail
              ? `${merchantDetail.name} — cari struk, tinjau rincian, batalkan transaksi, atau catat klaim susulan.`
              : "Telusuri riwayat transaksi outlet kedai Anda."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {ownerMerchants.length > 1 ? (
            <div className="w-full min-w-[220px] sm:w-auto">
              <SelectField
                id="tx-merchant-select"
                label="Merek kedai"
                value={selectedMerchantId}
                options={ownerMerchants.map((m) => ({
                  value: m.id,
                  label: m.name,
                }))}
                onChange={(event) => selectMerchant(event.target.value)}
              />
            </div>
          ) : null}

          <Action
            variant="primary"
            size="compact"
            onClick={() => {
              setShowClaimForm((prev) => !prev);
              setClaimError(null);
            }}
            disabled={activeOutlets.length === 0}
            disabledReason={
              activeOutlets.length === 0
                ? "Diperlukan minimal 1 outlet aktif untuk klaim susulan."
                : undefined
            }
          >
            <PlusCircleIcon size={18} weight="regular" aria-hidden="true" />
            <span>Klaim susulan</span>
          </Action>
        </div>
      </div>

      {bannerError ? <StatusBanner tone="error" message={bannerError} /> : null}
      {bannerWarning ? (
        <StatusBanner tone="warning" message={bannerWarning} />
      ) : null}
      {bannerSuccess ? (
        <StatusBanner tone="success" message={bannerSuccess} />
      ) : null}

      {showClaimForm ? (
        <section
          aria-labelledby="late-claim-heading"
          className="flex flex-col gap-4 rounded-[20px] border border-[var(--primary-border)] bg-[var(--surface)] p-5 sm:p-6"
        >
          <div className="flex items-center justify-between gap-3">
            <h2
              id="late-claim-heading"
              className="type-section-title text-[var(--text)]"
            >
              Catat klaim susulan
            </h2>
            <Action
              variant="ghost"
              size="compact"
              onClick={() => setShowClaimForm(false)}
            >
              <span>Tutup</span>
            </Action>
          </div>
          <p className="type-caption text-[var(--secondary)]">
            Gunakan QR perolehan baru dari pelanggan beserta bukti struk asli.
            Klaim susulan tidak mendukung penukaran hadiah.
          </p>

          {claimError ? (
            <StatusBanner tone="error" message={claimError} />
          ) : null}

          <form
            noValidate
            onSubmit={(event) => void handleLateClaimSubmit(event)}
            className="grid grid-cols-1 gap-4 lg:grid-cols-12"
          >
            <div className="lg:col-span-6">
              <Field
                id="claim-scan-id"
                label="ID sesi QR pelanggan (earn)"
                placeholder="UUID sesi scan"
                value={claimScanId}
                onChange={(event) => setClaimScanId(event.target.value)}
              />
            </div>

            <div className="lg:col-span-3">
              <SelectField
                id="claim-outlet-id"
                label="Outlet"
                value={effectiveClaimOutletId}
                options={activeOutlets.map((o) => ({
                  value: o.id,
                  label: o.name,
                }))}
                onChange={(event) => setClaimOutletId(event.target.value)}
              />
            </div>

            <div className="lg:col-span-3">
              <Field
                id="claim-receipt"
                label="Nomor struk asli"
                placeholder="KMG-0102"
                value={claimReceipt}
                onChange={(event) =>
                  setClaimReceipt(event.target.value.toUpperCase())
                }
              />
            </div>

            <div className="lg:col-span-4">
              <Field
                id="claim-occurred-at"
                label="Waktu transaksi asli"
                type="datetime-local"
                value={claimOccurredAt}
                onChange={(event) => setClaimOccurredAt(event.target.value)}
              />
            </div>

            <div className="lg:col-span-4">
              {mode === "stamp_receipt" ? (
                <label className="mt-8 flex min-h-[48px] cursor-pointer items-center gap-3 rounded-[10px] border border-[var(--divider)] bg-[var(--canvas)] px-4">
                  <input
                    type="checkbox"
                    checked={claimEligibleReceipt}
                    onChange={(event) =>
                      setClaimEligibleReceipt(event.target.checked)
                    }
                    className="h-5 w-5 accent-[#211F1B]"
                  />
                  <span className="text-[15px] font-semibold text-[var(--text)]">
                    Pembelian berbayar (1 stamp)
                  </span>
                </label>
              ) : mode === "stamp_item" ? (
                <Field
                  id="claim-items"
                  label="Jumlah item berbayar"
                  inputMode="numeric"
                  value={claimItems}
                  className="tabular-nums"
                  onChange={(event) => setClaimItems(event.target.value)}
                />
              ) : (
                <Field
                  id="claim-idr"
                  label="Nominal belanja (Rp)"
                  inputMode="numeric"
                  placeholder="27000"
                  value={claimIdr}
                  className="tabular-nums"
                  onChange={(event) => setClaimIdr(event.target.value)}
                />
              )}
            </div>

            <div className="lg:col-span-4">
              <Field
                id="claim-reason"
                label="Alasan klaim susulan"
                placeholder="Pelanggan lupa memindai saat bayar"
                value={claimReason}
                onChange={(event) => setClaimReason(event.target.value)}
              />
            </div>

            <div className="flex justify-end lg:col-span-12">
              <Action
                type="submit"
                variant="primary"
                pending={claimPending}
                pendingLabel="Menyimpan…"
              >
                <span>Simpan klaim susulan</span>
              </Action>
            </div>
          </form>
        </section>
      ) : null}

      <AsyncRegion
        status={merchantLoadState}
        loadingLabel="Memuat data kedai"
        errorMessage={merchantLoadError}
        errorAction={
          <Action
            variant="secondary"
            size="compact"
            onClick={() => void reloadMerchant()}
          >
            <span>Muat ulang</span>
          </Action>
        }
      >
        {merchantDetail ? (
          <div className="flex flex-col gap-6">
            <form
              onSubmit={(event) => void applyFilters(event)}
              className="grid grid-cols-1 gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 lg:grid-cols-12"
            >
              <div className="lg:col-span-3">
                <Field
                  id="tx-filter-receipt"
                  label="Cari nomor struk"
                  placeholder="KMG-0291"
                  value={receiptFilter}
                  onChange={(event) =>
                    setReceiptFilter(event.target.value.toUpperCase())
                  }
                />
              </div>

              <div className="lg:col-span-3">
                <SelectField
                  id="tx-filter-outlet"
                  label="Outlet"
                  value={outletFilter}
                  options={[
                    { value: "", label: "Semua outlet" },
                    ...merchantDetail.outlets.map((o) => ({
                      value: o.id,
                      label: o.name,
                    })),
                  ]}
                  onChange={(event) => setOutletFilter(event.target.value)}
                />
              </div>

              <div className="lg:col-span-2">
                <Field
                  id="tx-filter-from"
                  label="Dari tanggal"
                  type="date"
                  value={fromFilter}
                  onChange={(event) => setFromFilter(event.target.value)}
                />
              </div>

              <div className="lg:col-span-2">
                <Field
                  id="tx-filter-to"
                  label="Sebelum tanggal"
                  type="date"
                  value={toFilter}
                  onChange={(event) => setToFilter(event.target.value)}
                />
              </div>

              <div className="flex items-end gap-2 lg:col-span-2">
                <Action type="submit" variant="primary" size="compact" fullWidth>
                  <FunnelIcon size={18} weight="regular" aria-hidden="true" />
                  <span>Cari</span>
                </Action>
              </div>
            </form>

            {selectedRow ? (
              <section
                aria-labelledby="tx-detail-heading"
                className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 sm:p-6"
              >
                <div className="flex items-center justify-between gap-3">
                  <h2
                    id="tx-detail-heading"
                    className="type-section-title text-[var(--text)]"
                  >
                    Rincian transaksi {selectedRow.receipt ?? ""}
                  </h2>
                  <Action
                    variant="ghost"
                    size="compact"
                    onClick={() => setSelectedRow(null)}
                  >
                    <span>Tutup</span>
                  </Action>
                </div>

                {detailLoading ? (
                  <p className="type-caption text-[var(--secondary)]">
                    Memuat rincian transaksi…
                  </p>
                ) : (
                  <dl className="grid grid-cols-1 gap-3 text-[15px] sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <dt className="type-caption text-[var(--secondary)]">
                        Nomor struk
                      </dt>
                      <dd className="font-mono font-bold text-[var(--text)]">
                        {selectedDetail?.receipt ?? selectedRow.receipt ?? "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="type-caption text-[var(--secondary)]">
                        Petugas & outlet
                      </dt>
                      <dd className="font-semibold text-[var(--text)]">
                        {selectedRow.actor_label} · {selectedRow.outlet_name}
                      </dd>
                    </div>
                    <div>
                      <dt className="type-caption text-[var(--secondary)]">
                        Waktu tercatat
                      </dt>
                      <dd className="text-[var(--text)]">
                        {formatDateTimeId(selectedRow.occurred_at)}
                      </dd>
                    </div>
                    <div>
                      <dt className="type-caption text-[var(--secondary)]">
                        Perubahan saldo
                      </dt>
                      <dd className="tabular-nums font-bold text-[var(--text)]">
                        {selectedRow.spent > 0 ? `−${selectedRow.spent} ` : ""}
                        {selectedRow.earned > 0 || selectedRow.spent === 0
                          ? `+${selectedRow.earned} `
                          : ""}
                        {unitLabel}
                        {selectedDetail
                          ? ` (${selectedDetail.balance_before} → ${selectedDetail.balance_after})`
                          : ""}
                      </dd>
                    </div>
                    {selectedRow.reward_name ? (
                      <div>
                        <dt className="type-caption text-[var(--secondary)]">
                          Hadiah
                        </dt>
                        <dd className="font-semibold text-[var(--text)]">
                          {selectedRow.reward_name}
                        </dd>
                      </div>
                    ) : null}
                    {selectedRow.reason ? (
                      <div className="sm:col-span-2">
                        <dt className="type-caption text-[var(--secondary)]">
                          Alasan koreksi
                        </dt>
                        <dd className="text-[var(--text)]">
                          {selectedRow.reason}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                )}
              </section>
            ) : null}

            {reversingRow ? (
              <section
                role="alertdialog"
                aria-labelledby="reverse-heading"
                className="flex flex-col gap-4 rounded-[20px] border border-[var(--danger)] bg-[var(--surface)] p-5 sm:p-6"
              >
                <div className="flex flex-col gap-1">
                  <h2
                    id="reverse-heading"
                    className="type-section-title text-[var(--text)]"
                  >
                    Batalkan transaksi struk{" "}
                    {reversingRow.receipt ?? reversingRow.transaction_id.slice(0, 8)}
                    ?
                  </h2>
                  <p className="type-caption text-[var(--secondary)]">
                    Dampak pembatalan pada kartu pelanggan:{" "}
                    <strong className="tabular-nums text-[var(--text)]">
                      {reversingRow.spent > 0
                        ? `kembalikan +${reversingRow.spent} ${unitLabel}`
                        : ""}
                      {reversingRow.spent > 0 && reversingRow.earned > 0
                        ? " dan "
                        : ""}
                      {reversingRow.earned > 0
                        ? `tarik −${reversingRow.earned} ${unitLabel}`
                        : ""}
                      {reversingRow.earned === 0 && reversingRow.spent === 0
                        ? "tidak ada perubahan saldo"
                        : ""}
                    </strong>
                    . Jika saldo kartu saat ini tidak cukup, kasus tinjauan akan
                    dibuka untuk admin platform tanpa mengubah saldo.
                  </p>
                </div>

                <form
                  noValidate
                  onSubmit={(event) => void handleConfirmReverse(event)}
                  className="flex flex-col gap-4"
                >
                  <Field
                    id="reverse-reason"
                    label="Alasan pembatalan"
                    placeholder="Contoh: Salah input jumlah item"
                    value={reverseReason}
                    error={reverseReasonError}
                    onChange={(event) => {
                      setReverseReason(event.target.value);
                      if (reverseReasonError) setReverseReasonError(undefined);
                    }}
                  />

                  <div className="flex flex-wrap gap-3">
                    <Action
                      type="submit"
                      variant="danger"
                      size="compact"
                      pending={reversePending}
                      pendingLabel="Membatalkan…"
                    >
                      <span>Konfirmasi pembatalan</span>
                    </Action>
                    <Action
                      variant="secondary"
                      size="compact"
                      disabled={reversePending}
                      onClick={() => setReversingRow(null)}
                    >
                      <span>Batal</span>
                    </Action>
                  </div>
                </form>
              </section>
            ) : null}

            <AsyncRegion
              status={txState}
              loadingLabel="Memuat daftar transaksi"
              errorMessage={txError}
              errorAction={
                <Action
                  variant="secondary"
                  size="compact"
                  onClick={() => void handleResetFilters()}
                >
                  <span>Muat ulang</span>
                </Action>
              }
              emptyTitle="Tidak ada transaksi ditemukan"
              emptyDescription="Belum ada transaksi tercatat atau tidak ada struk yang cocok dengan filter pencarian."
              emptyAction={
                <Action
                  variant="secondary"
                  size="compact"
                  onClick={() => void handleResetFilters()}
                >
                  <span>Reset filter</span>
                </Action>
              }
            >
              <>
                <div className="hidden overflow-hidden rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] lg:block">
                  <table className="w-full border-collapse text-left">
                    <thead>
                      <tr className="border-b border-[var(--divider)] bg-[var(--canvas)] text-[14px] font-bold text-[var(--secondary)]">
                        <th scope="col" className="px-5 py-3.5">
                          Struk & outlet
                        </th>
                        <th scope="col" className="px-4 py-3.5">
                          Waktu
                        </th>
                        <th scope="col" className="px-4 py-3.5">
                          Jenis / status
                        </th>
                        <th scope="col" className="px-4 py-3.5 text-right">
                          Perubahan
                        </th>
                        <th scope="col" className="px-5 py-3.5 text-right">
                          Aksi
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--divider)]">
                      {rows.map((row) => {
                        const canReverse =
                          row.kind !== "reversal" && !row.reversed;
                        return (
                          <tr key={row.transaction_id}>
                            <td className="px-5 py-4">
                              <div className="flex flex-col gap-0.5">
                                <span className="font-mono text-[15px] font-bold text-[var(--text)]">
                                  {row.receipt ?? "—"}
                                </span>
                                <span className="type-caption text-[var(--secondary)]">
                                  {row.outlet_name} · {row.actor_label}
                                </span>
                              </div>
                            </td>
                            <td className="px-4 py-4 text-[14px] text-[var(--text)]">
                              {formatDateTimeId(row.occurred_at)}
                            </td>
                            <td className="px-4 py-4">
                              <div className="flex flex-wrap gap-1.5">
                                <span
                                  className={[
                                    "type-caption inline-flex rounded-full border px-2.5 py-0.5 font-semibold",
                                    badgeToneClasses(
                                      row.kind === "reversal"
                                        ? "warning"
                                        : "neutral",
                                    ),
                                  ].join(" ")}
                                >
                                  {describeTransactionKind(row.kind)}
                                </span>
                                {row.reversed ? (
                                  <span
                                    className={[
                                      "type-caption inline-flex rounded-full border px-2.5 py-0.5 font-semibold",
                                      badgeToneClasses("danger"),
                                    ].join(" ")}
                                  >
                                    Dibatalkan
                                  </span>
                                ) : null}
                              </div>
                            </td>
                            <td className="px-4 py-4 text-right tabular-nums text-[15px] font-bold">
                              {row.spent > 0 ? (
                                <span className="block text-[var(--danger)]">
                                  −{row.spent} {unitLabel}
                                </span>
                              ) : null}
                              {row.earned > 0 || row.spent === 0 ? (
                                <span className="block text-[var(--success)]">
                                  +{row.earned} {unitLabel}
                                </span>
                              ) : null}
                            </td>
                            <td className="px-5 py-4">
                              <div className="flex flex-wrap justify-end gap-2">
                                <Action
                                  variant="secondary"
                                  size="compact"
                                  onClick={() => void handleInspectDetail(row)}
                                >
                                  <EyeIcon
                                    size={18}
                                    weight="regular"
                                    aria-hidden="true"
                                  />
                                  <span>Lihat rincian</span>
                                </Action>
                                {canReverse ? (
                                  <Action
                                    variant="danger"
                                    size="compact"
                                    onClick={() => {
                                      setReversingRow(row);
                                      setReverseReason("");
                                      setReverseReasonError(undefined);
                                    }}
                                  >
                                    <ArrowCounterClockwiseIcon
                                      size={18}
                                      weight="regular"
                                      aria-hidden="true"
                                    />
                                    <span>Batalkan</span>
                                  </Action>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-col gap-3 lg:hidden">
                  {rows.map((row) => {
                    const canReverse = row.kind !== "reversal" && !row.reversed;
                    return (
                      <article
                        key={row.transaction_id}
                        className="flex flex-col gap-3 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-4"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex flex-col gap-0.5">
                            <span className="font-mono text-[16px] font-bold text-[var(--text)]">
                              {row.receipt ?? "—"}
                            </span>
                            <span className="type-caption text-[var(--secondary)]">
                              {row.outlet_name} ·{" "}
                              {formatDateTimeId(row.occurred_at)}
                            </span>
                          </div>
                          <div className="text-right tabular-nums text-[15px] font-bold">
                            {row.spent > 0 ? (
                              <span className="block text-[var(--danger)]">
                                −{row.spent}
                              </span>
                            ) : null}
                            {row.earned > 0 || row.spent === 0 ? (
                              <span className="block text-[var(--success)]">
                                +{row.earned}
                              </span>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <span
                            className={[
                              "type-caption inline-flex rounded-full border px-2.5 py-0.5 font-semibold",
                              badgeToneClasses("neutral"),
                            ].join(" ")}
                          >
                            {describeTransactionKind(row.kind)}
                          </span>
                          {row.reversed ? (
                            <span
                              className={[
                                "type-caption inline-flex rounded-full border px-2.5 py-0.5 font-semibold",
                                badgeToneClasses("danger"),
                              ].join(" ")}
                            >
                              Dibatalkan
                            </span>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <Action
                            variant="secondary"
                            size="compact"
                            onClick={() => void handleInspectDetail(row)}
                          >
                            <span>Lihat rincian</span>
                          </Action>
                          {canReverse ? (
                            <Action
                              variant="danger"
                              size="compact"
                              onClick={() => {
                                setReversingRow(row);
                                setReverseReason("");
                                setReverseReasonError(undefined);
                              }}
                            >
                              <span>Batalkan</span>
                            </Action>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>

                {nextCursor ? (
                  <div className="flex justify-center">
                    <Action
                      variant="secondary"
                      pending={loadingMore}
                      pendingLabel="Memuat…"
                      onClick={() => {
                        setLoadingMore(true);
                        void fetchTransactions(
                          selectedMerchantId,
                          {
                            outletId: outletFilter,
                            receipt: receiptFilter,
                            from: fromFilter,
                            to: toFilter,
                          },
                          nextCursor,
                        );
                      }}
                    >
                      <span>Muat lebih banyak</span>
                    </Action>
                  </div>
                ) : null}
              </>
            </AsyncRegion>
          </div>
        ) : null}
      </AsyncRegion>
    </div>
  );
}
