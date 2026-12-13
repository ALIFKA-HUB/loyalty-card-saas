"use client";

import {
  ArrowClockwiseIcon,
  CheckCircleIcon,
  ClockCountdownIcon,
  GiftIcon,
  ReceiptIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
} from "react";
import { createIdempotencyKey, requestJson } from "@/shared/client/api";
import type {
  CancelledScan,
  CashierClaimedScanDetail,
  ScanStatus,
  TransactionPurchaseInput,
  TransactionResult,
} from "@/shared/client/checkout-types";
import { formatRupiah } from "@/shared/client/format";
import {
  formatRuleSummary,
  simulateProgramEarn,
  unitLabelForMode,
} from "@/shared/client/program-types";
import { Action } from "@/shared/ui/action";
import { Field } from "@/shared/ui/field";
import { StatusBanner } from "@/shared/ui/status-banner";

export interface CashierCheckoutViewProps {
  claimed: CashierClaimedScanDetail;
}

const RECEIPT_PATTERN = /^[A-Z0-9._/-]{1,64}$/;

function retryStorageKey(scanId: string): string {
  return `lc_tx_retry_${scanId}`;
}

function readStoredRetryKey(scanId: string): string | null {
  try {
    const value = window.sessionStorage.getItem(retryStorageKey(scanId));
    return value && value.trim().length > 0 ? value.trim() : null;
  } catch {
    return null;
  }
}

function writeStoredRetryKey(scanId: string, key: string): void {
  try {
    window.sessionStorage.setItem(retryStorageKey(scanId), key);
  } catch {
    // Abaikan kegagalan sessionStorage di mode privat ketat.
  }
}

function clearStoredRetryKey(scanId: string): void {
  try {
    window.sessionStorage.removeItem(retryStorageKey(scanId));
  } catch {
    // Abaikan kegagalan sessionStorage.
  }
}

function computeRemainingSeconds(isoDeadline: string): number {
  const targetMs = Date.parse(isoDeadline);
  if (!Number.isFinite(targetMs)) {
    return 0;
  }
  return Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
}

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.trunc(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function parsePositiveInt(raw: string): number | null {
  const cleaned = raw.replace(/\D+/g, "");
  if (!cleaned) {
    return null;
  }
  const value = Number.parseInt(cleaned, 10);
  if (!Number.isSafeInteger(value) || value <= 0) {
    return null;
  }
  return value;
}

export function CashierCheckoutView({
  claimed,
}: CashierCheckoutViewProps): ReactElement {
  const router = useRouter();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const idempotencyKeyRef = useRef<string>("");

  const isRedeem = claimed.purpose === "redeem" && claimed.reward !== null;
  const rewardCost = isRedeem && claimed.reward ? claimed.reward.cost : 0;

  const [receiptInput, setReceiptInput] = useState("");
  const [hasAdditionalPurchase, setHasAdditionalPurchase] = useState(
    !isRedeem,
  );
  const [eligibleReceipt, setEligibleReceipt] = useState(true);
  const [itemsInput, setItemsInput] = useState("1");
  const [idrInput, setIdrInput] = useState("");

  const [receiptError, setReceiptError] = useState<string | undefined>();
  const [purchaseError, setPurchaseError] = useState<string | undefined>();
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [terminalBlockMessage, setTerminalBlockMessage] = useState<
    string | null
  >(null);

  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [expiredLocally, setExpiredLocally] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [statusUnknown, setStatusUnknown] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [unknownCanResend, setUnknownCanResend] = useState(false);

  const doneHref = `/cashier/${claimed.id}/done?outlet=${encodeURIComponent(claimed.outlet_id)}`;
  const scannerHref = `/cashier?outlet=${encodeURIComponent(claimed.outlet_id)}`;

  useEffect(() => {
    headingRef.current?.focus();
    const existingKey = readStoredRetryKey(claimed.id);
    if (existingKey) {
      idempotencyKeyRef.current = existingKey;
    }
  }, [claimed.id]);

  useEffect(() => {
    const updateTimer = (): void => {
      const next = computeRemainingSeconds(claimed.claim_until);
      setRemainingSeconds(next);
      if (next <= 0) {
        setExpiredLocally(true);
      }
    };

    updateTimer();
    const timer = window.setInterval(updateTimer, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [claimed.claim_until]);

  const unitLabel = unitLabelForMode(claimed.mode);
  const parsedItems =
    claimed.mode === "stamp_item" ? parsePositiveInt(itemsInput) : null;
  const parsedIdr =
    claimed.mode === "points" ? parsePositiveInt(idrInput) : null;

  const includePurchase = !isRedeem || hasAdditionalPurchase;
  const previewEarned = !includePurchase
    ? 0
    : claimed.mode === "stamp_receipt"
      ? eligibleReceipt
        ? 1
        : 0
      : claimed.mode === "stamp_item"
        ? simulateProgramEarn("stamp_item", null, parsedItems ?? 0)
        : simulateProgramEarn("points", claimed.step_idr, parsedIdr ?? 0);

  const previewBalanceAfter = claimed.balance - rewardCost + previewEarned;

  function resetIntentKey(): void {
    idempotencyKeyRef.current = "";
    clearStoredRetryKey(claimed.id);
    setStatusUnknown(false);
    setUnknownCanResend(false);
  }

  function buildPurchasePayload():
    | { valid: true; purchase: TransactionPurchaseInput }
    | { valid: false } {
    if (isRedeem && !hasAdditionalPurchase) {
      return { valid: true, purchase: null };
    }

    if (claimed.mode === "stamp_receipt") {
      if (!eligibleReceipt) {
        setPurchaseError("Konfirmasi pembelian berbayar terlebih dahulu.");
        return { valid: false };
      }
      return { valid: true, purchase: { eligible_receipt: true } };
    }

    if (claimed.mode === "stamp_item") {
      const count = parsePositiveInt(itemsInput);
      if (!count || count < 1 || count > 1000) {
        setPurchaseError("Jumlah item harus antara 1 sampai 1.000.");
        return { valid: false };
      }
      return { valid: true, purchase: { eligible_items: count } };
    }

    const idr = parsePositiveInt(idrInput);
    if (!idr || idr < 1 || idr > 100_000_000) {
      setPurchaseError("Nominal belanja harus antara Rp1 sampai Rp100.000.000.");
      return { valid: false };
    }
    return { valid: true, purchase: { eligible_idr: idr } };
  }

  const handleCheckStatus = useCallback(async () => {
    if (checkingStatus) {
      return;
    }
    setCheckingStatus(true);
    setBannerError(null);

    const statusRes = await requestJson<ScanStatus>(
      `/api/v1/scan-sessions/${encodeURIComponent(claimed.id)}`,
    );
    setCheckingStatus(false);

    if (!statusRes.ok) {
      setBannerError(statusRes.message);
      return;
    }

    if (statusRes.data.state === "committed") {
      clearStoredRetryKey(claimed.id);
      router.push(doneHref);
      router.refresh();
      return;
    }

    if (statusRes.data.state === "claimed") {
      setUnknownCanResend(true);
      setBannerError(
        "Transaksi belum tercatat di server. Kirim ulang transaksi menggunakan kunci idempotensi yang sama.",
      );
      return;
    }

    clearStoredRetryKey(claimed.id);
    setExpiredLocally(true);
    setStatusUnknown(false);
    setBannerError(
      statusRes.data.state === "expired"
        ? "Sesi scan sudah kedaluwarsa. Minta pelanggan membuka QR baru."
        : "Sesi scan telah dibatalkan.",
    );
  }, [checkingStatus, claimed.id, doneHref, router]);

  async function executeCommit(reuseExistingKey: boolean): Promise<void> {
    if (submitting || cancelling || expiredLocally) {
      return;
    }

    const normalizedReceipt = receiptInput.trim().toUpperCase();
    setReceiptError(undefined);
    setPurchaseError(undefined);
    setBannerError(null);

    if (!RECEIPT_PATTERN.test(normalizedReceipt)) {
      setReceiptError(
        "Nomor struk wajib 1–64 karakter huruf/angka/.-_/, tanpa spasi.",
      );
      return;
    }

    const purchaseResult = buildPurchasePayload();
    if (!purchaseResult.valid) {
      return;
    }

    if (!reuseExistingKey || !idempotencyKeyRef.current) {
      const nextKey = createIdempotencyKey();
      idempotencyKeyRef.current = nextKey;
      writeStoredRetryKey(claimed.id, nextKey);
    }

    setSubmitting(true);
    const res = await requestJson<TransactionResult>("/api/v1/transactions", {
      method: "POST",
      body: {
        scan_id: claimed.id,
        receipt: normalizedReceipt,
        purchase: purchaseResult.purchase,
      },
      idempotencyKey: idempotencyKeyRef.current,
    });
    setSubmitting(false);

    if (!res.ok) {
      if (
        res.status === 0 ||
        res.status === 503 ||
        res.code === "STATUS_UNKNOWN"
      ) {
        setStatusUnknown(true);
        setUnknownCanResend(false);
        setBannerError(
          "Status transaksi belum pasti karena gangguan jaringan. Periksa status terlebih dahulu sebelum mengirim ulang.",
        );
        return;
      }

      if (res.code === "RECEIPT_DUPLICATE") {
        resetIntentKey();
        setReceiptError(
          "Struk ini sudah tercatat. Periksa riwayat sebelum melanjutkan.",
        );
        return;
      }

      if (res.code === "REWARD_CHANGED") {
        resetIntentKey();
        setTerminalBlockMessage(
          "Harga atau status hadiah baru saja diubah oleh pemilik. Minta pelanggan membuat QR penukaran baru dengan harga terbaru.",
        );
        return;
      }

      if (res.code === "INSUFFICIENT_BALANCE") {
        resetIntentKey();
        setTerminalBlockMessage(
          "Saldo pelanggan saat ini tidak mencukupi untuk menukar hadiah ini.",
        );
        return;
      }

      if (res.code === "SCAN_EXPIRED" || res.status === 410) {
        resetIntentKey();
        setExpiredLocally(true);
        setBannerError(
          "Sesi scan sudah kedaluwarsa. Minta pelanggan membuka QR baru.",
        );
        return;
      }

      if (res.fields?.receipt) {
        setReceiptError(res.fields.receipt);
      } else if (res.fields?.purchase) {
        setPurchaseError(res.fields.purchase);
      } else {
        setBannerError(res.message);
      }
      if (!res.retryable) {
        resetIntentKey();
      }
      return;
    }

    clearStoredRetryKey(claimed.id);
    router.push(doneHref);
    router.refresh();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await executeCommit(statusUnknown && unknownCanResend);
  }

  async function handleCancel(): Promise<void> {
    if (submitting || cancelling) {
      return;
    }
    setCancelling(true);
    setBannerError(null);

    const res = await requestJson<CancelledScan>(
      `/api/v1/scan-sessions/${encodeURIComponent(claimed.id)}/cancel`,
      { method: "POST" },
    );
    setCancelling(false);

    if (!res.ok) {
      if (res.code === "SCAN_USED") {
        void handleCheckStatus();
        return;
      }
      setBannerError(res.message);
      return;
    }

    clearStoredRetryKey(claimed.id);
    router.push(scannerHref);
    router.refresh();
  }

  return (
    <div className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="type-caption font-semibold text-[var(--secondary)]">
            {claimed.outlet_name}
          </p>
          <span className="type-caption inline-flex items-center gap-1.5 rounded-full border border-[var(--divider)] bg-[var(--surface)] px-3 py-0.5 tabular-nums font-semibold text-[var(--text)]">
            <ClockCountdownIcon size={15} weight="regular" aria-hidden="true" />
            <span>
              {expiredLocally
                ? "Kedaluwarsa"
                : remainingSeconds === null
                  ? "Sisa --:--"
                  : `Sisa ${formatCountdown(remainingSeconds)}`}
            </span>
          </span>
        </div>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="type-screen-title text-[var(--text)]"
        >
          {isRedeem && claimed.reward
            ? `Tukar ${claimed.reward.name}`
            : claimed.merchant_name}
        </h1>
        <p className="type-caption text-[var(--secondary)]">
          {isRedeem && claimed.reward ? (
            <>
              {claimed.merchant_name} · Biaya{" "}
              <strong className="tabular-nums font-bold text-[var(--text)]">
                {claimed.reward.cost} {unitLabel}
              </strong>{" "}
              · Saldo{" "}
              <strong className="tabular-nums font-bold text-[var(--text)]">
                {claimed.balance} {unitLabel}
              </strong>
            </>
          ) : (
            <>
              {formatRuleSummary(claimed.mode, claimed.step_idr)} · Saldo
              sekarang{" "}
              <strong className="tabular-nums font-bold text-[var(--text)]">
                {claimed.balance} {unitLabel}
              </strong>
            </>
          )}
        </p>
      </header>

      {bannerError ? <StatusBanner tone="error" message={bannerError} /> : null}

      {expiredLocally || terminalBlockMessage ? (
        <section className="flex flex-col gap-4 rounded-[20px] border border-[var(--danger)] bg-[var(--surface)] p-6">
          <div className="flex items-start gap-2.5 text-[var(--danger)]">
            <WarningCircleIcon
              size={22}
              weight="regular"
              aria-hidden="true"
              className="mt-0.5 shrink-0"
            />
            <p className="text-[16px] leading-[24px] font-semibold">
              {terminalBlockMessage ??
                "Batas waktu klaim telah habis. Minta pelanggan membuka QR baru untuk melanjutkan transaksi."}
            </p>
          </div>
          <Action asChild variant="primary" fullWidth>
            <Link href={scannerHref} prefetch={false}>
              <span>Kembali ke pemindai</span>
            </Link>
          </Action>
        </section>
      ) : (
        <form
          noValidate
          onSubmit={(event) => void handleSubmit(event)}
          className="flex flex-col gap-5 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 sm:p-6"
        >
          {isRedeem && claimed.reward ? (
            <div className="flex items-start gap-2.5 rounded-[14px] border border-[var(--primary-border)] bg-[var(--primary)]/20 p-4">
              <GiftIcon
                size={20}
                weight="regular"
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-[var(--text)]"
              />
              <p className="type-caption font-semibold text-[var(--text)]">
                {claimed.reward.kind === "discount" &&
                claimed.reward.discount_idr
                  ? `Terapkan potongan ${formatRupiah(claimed.reward.discount_idr)} untuk ${claimed.reward.name} di sistem kasir/POS kedai sebelum mengonfirmasi.`
                  : `Terapkan hadiah ${claimed.reward.name} di sistem kasir/POS kedai sebelum mengonfirmasi transaksi.`}
              </p>
            </div>
          ) : null}

          <Field
            id="cashier-receipt"
            label="Nomor struk"
            placeholder="KMG-0291"
            value={receiptInput}
            error={receiptError}
            disabled={statusUnknown}
            autoCapitalize="characters"
            hint="Gunakan nomor struk POS (1–64 karakter tanpa spasi)."
            onChange={(event) => {
              if (!statusUnknown) {
                resetIntentKey();
              }
              setReceiptInput(event.target.value.toUpperCase());
              if (receiptError) {
                setReceiptError(undefined);
              }
            }}
          />

          {isRedeem ? (
            <label className="flex min-h-[48px] cursor-pointer items-center gap-3 rounded-[12px] border border-[var(--divider)] bg-[var(--canvas)] px-4 py-3">
              <input
                type="checkbox"
                checked={hasAdditionalPurchase}
                disabled={statusUnknown}
                onChange={(event) => {
                  if (!statusUnknown) {
                    resetIntentKey();
                  }
                  setHasAdditionalPurchase(event.target.checked);
                  setPurchaseError(undefined);
                }}
                className="h-5 w-5 shrink-0 accent-[#211F1B]"
              />
              <span className="text-[15px] leading-[22px] font-semibold text-[var(--text)]">
                Ada pembelian lain
              </span>
            </label>
          ) : null}

          {includePurchase && claimed.mode === "stamp_receipt" ? (
            <div className="flex flex-col gap-2">
              <label className="flex min-h-[48px] cursor-pointer items-center gap-3 rounded-[12px] border border-[var(--divider)] bg-[var(--canvas)] px-4 py-3">
                <input
                  type="checkbox"
                  checked={eligibleReceipt}
                  disabled={statusUnknown}
                  onChange={(event) => {
                    if (!statusUnknown) {
                      resetIntentKey();
                    }
                    setEligibleReceipt(event.target.checked);
                    setPurchaseError(undefined);
                  }}
                  className="h-5 w-5 shrink-0 accent-[#211F1B]"
                />
                <span className="text-[15px] leading-[22px] font-semibold text-[var(--text)]">
                  Pembelian memenuhi syarat (1 stamp per struk)
                </span>
              </label>
              {purchaseError ? (
                <p role="alert" className="type-caption text-[var(--danger)]">
                  {purchaseError}
                </p>
              ) : null}
            </div>
          ) : null}

          {includePurchase && claimed.mode === "stamp_item" ? (
            <Field
              id="cashier-items"
              label="Jumlah item berbayar"
              type="text"
              inputMode="numeric"
              value={itemsInput}
              error={purchaseError}
              disabled={statusUnknown}
              hint="Masukkan jumlah item minuman atau produk memenuhi syarat (1–1.000)."
              className="tabular-nums"
              onChange={(event) => {
                if (!statusUnknown) {
                  resetIntentKey();
                }
                setItemsInput(event.target.value);
                if (purchaseError) {
                  setPurchaseError(undefined);
                }
              }}
            />
          ) : null}

          {includePurchase && claimed.mode === "points" ? (
            <Field
              id="cashier-idr"
              label="Belanja memenuhi syarat (Rp)"
              type="text"
              inputMode="numeric"
              placeholder="27000"
              value={idrInput}
              error={purchaseError}
              disabled={statusUnknown}
              hint={
                parsedIdr
                  ? `Nominal bersih: ${formatRupiah(parsedIdr)}`
                  : "Masukkan nominal rupiah bersih tanpa titik atau koma."
              }
              className="tabular-nums"
              onChange={(event) => {
                if (!statusUnknown) {
                  resetIntentKey();
                }
                setIdrInput(event.target.value);
                if (purchaseError) {
                  setPurchaseError(undefined);
                }
              }}
            />
          ) : null}

          <div className="flex flex-col gap-1.5 rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-4">
            <span className="type-caption font-semibold text-[var(--secondary)]">
              Perkiraan perubahan saldo
            </span>
            <p className="tabular-nums text-[20px] leading-[28px] font-extrabold text-[var(--text)]">
              {isRedeem
                ? hasAdditionalPurchase
                  ? `${claimed.balance} − ${rewardCost} + ${previewEarned} = ${previewBalanceAfter} ${unitLabel}`
                  : `${claimed.balance} − ${rewardCost} = ${previewBalanceAfter} ${unitLabel}`
                : `${claimed.balance} + ${previewEarned} = ${previewBalanceAfter} ${unitLabel}`}
            </p>
            {includePurchase &&
            claimed.mode === "points" &&
            parsedIdr !== null &&
            previewEarned === 0 &&
            claimed.step_idr ? (
              <p className="type-caption text-[var(--secondary)]">
                Belanja belum mencapai kelipatan {formatRupiah(claimed.step_idr)}
                , transaksi tetap tercatat dengan 0 poin.
              </p>
            ) : null}
          </div>

          {statusUnknown ? (
            <div className="flex flex-col gap-3 rounded-[14px] border border-[var(--primary-border)] bg-[var(--canvas)] p-4">
              <p className="type-caption font-semibold text-[var(--text)]">
                Status transaksi belum pasti. Cek status ke server terlebih
                dahulu untuk memastikan tidak ada pencatatan ganda.
              </p>
              <div className="flex flex-col gap-2.5">
                <Action
                  variant="primary"
                  fullWidth
                  pending={checkingStatus}
                  pendingLabel="Memeriksa…"
                  onClick={() => void handleCheckStatus()}
                >
                  <ArrowClockwiseIcon
                    size={20}
                    weight="regular"
                    aria-hidden="true"
                  />
                  <span>Cek status</span>
                </Action>

                {unknownCanResend ? (
                  <Action
                    type="submit"
                    variant="secondary"
                    fullWidth
                    pending={submitting}
                    pendingLabel="Mengirim ulang…"
                  >
                    <ReceiptIcon
                      size={20}
                      weight="regular"
                      aria-hidden="true"
                    />
                    <span>Kirim ulang transaksi</span>
                  </Action>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <Action
                type="submit"
                variant="primary"
                fullWidth
                pending={submitting}
                pendingLabel="Memproses…"
                disabled={cancelling}
              >
                <CheckCircleIcon
                  size={20}
                  weight="regular"
                  aria-hidden="true"
                />
                <span>Konfirmasi transaksi</span>
              </Action>

              <Action
                variant="secondary"
                fullWidth
                pending={cancelling}
                pendingLabel="Membatalkan…"
                disabled={submitting}
                onClick={() => void handleCancel()}
              >
                <span>Batalkan</span>
              </Action>
            </div>
          )}
        </form>
      )}
    </div>
  );
}
