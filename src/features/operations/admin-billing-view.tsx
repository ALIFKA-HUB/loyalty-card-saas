"use client";

import {
  CalendarCheckIcon,
  CreditCardIcon,
  ProhibitIcon,
  ReceiptIcon,
  SlidersHorizontalIcon,
  UserCircleIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
} from "react";
import { createIdempotencyKey, requestJson } from "@/shared/client/api";
import {
  dateInputToIsoEndOfDay,
  formatDateId,
  formatRupiah,
  formatTimezoneLabel,
  toDateInputValue,
} from "@/shared/client/format";
import {
  badgeToneClasses,
  describeOutletState,
  describeSubscriptionState,
  type AdminMerchantItem,
  type OutletWithSubscription,
  type PaymentRecordResult,
  type StopOutletResult,
  type UpsertSubscriptionResult,
} from "@/shared/client/onboarding-types";
import type { AdminAccessStatus } from "@/features/operations/admin-merchants-view";
import { Action } from "@/shared/ui/action";
import { AsyncRegion } from "@/shared/ui/async-region";
import { Field } from "@/shared/ui/field";
import { SelectField } from "@/shared/ui/select-field";
import { StatusBanner } from "@/shared/ui/status-banner";

export interface AdminBillingViewProps {
  accessStatus: AdminAccessStatus;
  userEmail: string | null;
}

interface OutletBillingRow {
  merchantId: string;
  merchantName: string;
  merchantSlug: string;
  outlet: OutletWithSubscription;
}

type BillingFilter = "all" | "needs_setup" | "due" | "active";

const BILLING_FILTER_OPTIONS = [
  { value: "all", label: "Semua outlet" },
  { value: "needs_setup", label: "Menunggu aktivasi" },
  { value: "due", label: "Uji coba berakhir / jatuh tempo" },
  { value: "active", label: "Aktif berjalan" },
] as const;

function addDaysDateInput(daysFromToday: number): string {
  const target = new Date();
  target.setDate(target.getDate() + daysFromToday);
  return toDateInputValue(target.toISOString());
}

function dateInputToIsoMidday(dateValue: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
    return null;
  }
  const parsed = new Date(`${dateValue}T12:00:00+07:00`);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed.toISOString();
}

function parseNonNegativeInt(raw: string): number | null {
  const cleaned = raw.replace(/\D+/g, "");
  if (!cleaned) {
    return null;
  }
  const parsed = Number.parseInt(cleaned, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    return null;
  }
  return parsed;
}

export function AdminBillingView({
  accessStatus,
  userEmail,
}: AdminBillingViewProps): ReactElement {
  const headingRef = useRef<HTMLHeadingElement>(null);

  const [loadState, setLoadState] = useState<
    "loading" | "empty" | "error" | "full"
  >(accessStatus === "authorized" ? "loading" : "empty");
  const [loadError, setLoadError] = useState("");
  const [merchants, setMerchants] = useState<AdminMerchantItem[]>([]);
  const [filter, setFilter] = useState<BillingFilter>("all");

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Panel aktivasi / konfigurasi langganan
  const [activeSubRow, setActiveSubRow] = useState<OutletBillingRow | null>(
    null,
  );
  const [monthlyIdrInput, setMonthlyIdrInput] = useState("150000");
  const [trialEndsInput, setTrialEndsInput] = useState(() =>
    addDaysDateInput(14),
  );
  const [monthlyError, setMonthlyError] = useState<string | undefined>();
  const [trialError, setTrialError] = useState<string | undefined>();
  const [subPending, setSubPending] = useState(false);
  const subKeyRef = useRef<string>("");

  // Panel catat pembayaran
  const [activePayRow, setActivePayRow] = useState<OutletBillingRow | null>(
    null,
  );
  const [amountIdrInput, setAmountIdrInput] = useState("");
  const [referenceInput, setReferenceInput] = useState("");
  const [paidAtInput, setPaidAtInput] = useState(() => addDaysDateInput(0));
  const [coversUntilInput, setCoversUntilInput] = useState(() =>
    addDaysDateInput(30),
  );
  const [amountError, setAmountError] = useState<string | undefined>();
  const [referenceError, setReferenceError] = useState<string | undefined>();
  const [paidAtError, setPaidAtError] = useState<string | undefined>();
  const [coversUntilError, setCoversUntilError] = useState<
    string | undefined
  >();
  const [payPending, setPayPending] = useState(false);
  const payKeyRef = useRef<string>("");

  // ponytail: dialog penghentian outlet langsung di A2 tanpa komponen terpisah
  const [activeStopRow, setActiveStopRow] = useState<OutletBillingRow | null>(
    null,
  );
  const [stopReason, setStopReason] = useState("");
  const [stopReasonError, setStopReasonError] = useState<string | undefined>();
  const [closingOutletId, setClosingOutletId] = useState("");
  const [closingOutletError, setClosingOutletError] = useState<
    string | undefined
  >();
  const [stopPending, setStopPending] = useState(false);
  const [archivePreviewIso, setArchivePreviewIso] = useState("");
  const stopKeyRef = useRef<string>("");

  const fetchBillingData = useCallback(async () => {
    const collected: AdminMerchantItem[] = [];
    let cursor: string | undefined;

    for (let page = 0; page < 10; page += 1) {
      const url = cursor
        ? `/api/v1/admin/merchants?limit=100&cursor=${encodeURIComponent(cursor)}`
        : "/api/v1/admin/merchants?limit=100";
      const res = await requestJson<AdminMerchantItem[]>(url);

      if (!res.ok) {
        setLoadError(res.message);
        setLoadState("error");
        return;
      }

      collected.push(...res.data);
      if (!res.nextCursor) {
        break;
      }
      cursor = res.nextCursor;
    }

    setMerchants(collected);
    const totalOutlets = collected.reduce(
      (sum, item) => sum + item.outlets.length,
      0,
    );
    setLoadState(totalOutlets === 0 ? "empty" : "full");
  }, []);

  const loadBillingData = useCallback(async () => {
    setLoadState("loading");
    setLoadError("");
    await fetchBillingData();
  }, [fetchBillingData]);

  useEffect(() => {
    headingRef.current?.focus();
    if (accessStatus !== "authorized") {
      return;
    }
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void fetchBillingData();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [accessStatus, fetchBillingData]);

  const allOutletRows = useMemo<OutletBillingRow[]>(() => {
    return merchants.flatMap((merchant) =>
      merchant.outlets.map((outlet) => ({
        merchantId: merchant.id,
        merchantName: merchant.name,
        merchantSlug: merchant.slug,
        outlet,
      })),
    );
  }, [merchants]);

  const filteredRows = useMemo<OutletBillingRow[]>(() => {
    if (filter === "all") {
      return allOutletRows;
    }
    return allOutletRows.filter((row) => {
      const subBadge = describeSubscriptionState(row.outlet.subscription);
      if (filter === "needs_setup") {
        return row.outlet.subscription === null || row.outlet.state === "draft";
      }
      if (filter === "due") {
        return subBadge.tone === "danger" && row.outlet.state !== "stopped";
      }
      return subBadge.tone === "success" || subBadge.label === "Masa uji coba";
    });
  }, [allOutletRows, filter]);

  function openSubscriptionEditor(row: OutletBillingRow): void {
    setActivePayRow(null);
    setActiveStopRow(null);
    setActiveSubRow(row);
    setBannerError(null);
    setMonthlyError(undefined);
    setTrialError(undefined);
    subKeyRef.current = "";

    const currentSub = row.outlet.subscription;
    setMonthlyIdrInput(
      currentSub ? String(currentSub.monthly_idr) : "150000",
    );
    setTrialEndsInput(
      currentSub
        ? toDateInputValue(currentSub.trial_ends_at) || addDaysDateInput(14)
        : addDaysDateInput(14),
    );

    window.setTimeout(
      () => document.getElementById("sub-monthly-idr")?.focus(),
      0,
    );
  }

  function openStopEditor(row: OutletBillingRow): void {
    setActiveSubRow(null);
    setActivePayRow(null);
    setActiveStopRow(row);
    setBannerError(null);
    setStopReason("");
    setStopReasonError(undefined);
    setClosingOutletId(row.outlet.id);
    setClosingOutletError(undefined);
    setArchivePreviewIso(new Date(Date.now() + 720 * 3600_000).toISOString());
    stopKeyRef.current = "";

    window.setTimeout(
      () => document.getElementById("stop-outlet-reason")?.focus(),
      0,
    );
  }

  const stopMerchantOutlets = activeStopRow
    ? (merchants.find((m) => m.id === activeStopRow.merchantId)?.outlets ?? [])
    : [];
  const isLastActiveOutlet = Boolean(
    activeStopRow &&
    activeStopRow.outlet.state === "active" &&
    stopMerchantOutlets.filter(
      (outlet) =>
        outlet.state === "active" && outlet.id !== activeStopRow.outlet.id,
    ).length === 0,
  );

  async function handleStopOutlet(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (!activeStopRow || stopPending) {
      return;
    }

    const trimmedReason = stopReason.trim();
    let valid = true;
    setStopReasonError(undefined);
    setClosingOutletError(undefined);
    setBannerError(null);

    if (trimmedReason.length < 3 || trimmedReason.length > 500) {
      setStopReasonError("Alasan penghentian wajib 3–500 karakter.");
      valid = false;
    }

    if (isLastActiveOutlet && !closingOutletId) {
      setClosingOutletError(
        "Pilih outlet pelaksana penukaran untuk masa tutup 30 hari.",
      );
      valid = false;
    }

    if (!valid) {
      return;
    }

    if (!stopKeyRef.current) {
      stopKeyRef.current = createIdempotencyKey();
    }

    setStopPending(true);
    const res = await requestJson<StopOutletResult>(
      `/api/v1/admin/outlets/${encodeURIComponent(activeStopRow.outlet.id)}/stop`,
      {
        method: "POST",
        idempotencyKey: stopKeyRef.current,
        body: {
          reason: trimmedReason,
          ...(isLastActiveOutlet ? { closing_outlet_id: closingOutletId } : {}),
        },
      },
    );
    setStopPending(false);

    if (!res.ok) {
      if (res.fields?.reason) {
        setStopReasonError(res.fields.reason);
      }
      if (res.fields?.closing_outlet_id) {
        setClosingOutletError(res.fields.closing_outlet_id);
      }
      setBannerError(res.message);
      return;
    }

    const stoppedRow = activeStopRow;
    stopKeyRef.current = "";
    setActiveStopRow(null);
    setStopReason("");

    if (res.data.merchant_state === "closing" && res.data.redeem_until) {
      setBannerSuccess(
        `Outlet ${stoppedRow.outlet.name} dihentikan. Program ${stoppedRow.merchantName} masuk masa penukaran 30 hari hingga ${formatDateId(res.data.redeem_until, stoppedRow.outlet.timezone)}.`,
      );
    } else {
      setBannerSuccess(
        `Outlet ${stoppedRow.outlet.name} dihentikan. Cabang aktif lain pada ${stoppedRow.merchantName} tetap berjalan.`,
      );
    }

    await fetchBillingData();
  }

  function openPaymentEditor(row: OutletBillingRow): void {
    setActiveSubRow(null);
    setActiveStopRow(null);
    setActivePayRow(row);
    setBannerError(null);
    setAmountError(undefined);
    setReferenceError(undefined);
    setPaidAtError(undefined);
    setCoversUntilError(undefined);
    payKeyRef.current = "";

    const currentSub = row.outlet.subscription;
    setAmountIdrInput(
      currentSub && currentSub.monthly_idr > 0
        ? String(currentSub.monthly_idr)
        : "150000",
    );
    setReferenceInput("");
    setPaidAtInput(addDaysDateInput(0));
    setCoversUntilInput(addDaysDateInput(30));

    window.setTimeout(
      () => document.getElementById("pay-amount-idr")?.focus(),
      0,
    );
  }

  async function handleSaveSubscription(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (!activeSubRow || subPending) {
      return;
    }

    setMonthlyError(undefined);
    setTrialError(undefined);
    setBannerError(null);
    setBannerSuccess(null);

    const parsedMonthly = parseNonNegativeInt(monthlyIdrInput);
    const trialIso = dateInputToIsoEndOfDay(trialEndsInput);

    let hasError = false;
    if (parsedMonthly === null || parsedMonthly > 100_000_000) {
      setMonthlyError(
        "Masukkan tarif bulanan berupa bilangan bulat rupiah (0–100.000.000).",
      );
      hasError = true;
    }
    if (!trialIso) {
      setTrialError("Pilih tanggal berakhir uji coba yang valid.");
      hasError = true;
    }
    if (hasError || parsedMonthly === null || !trialIso) {
      return;
    }

    if (!subKeyRef.current) {
      subKeyRef.current = createIdempotencyKey();
    }

    setSubPending(true);
    const res = await requestJson<UpsertSubscriptionResult>(
      `/api/v1/admin/outlets/${encodeURIComponent(activeSubRow.outlet.id)}/subscription`,
      {
        method: "POST",
        body: {
          monthly_idr: parsedMonthly,
          trial_ends_at: trialIso,
        },
        idempotencyKey: subKeyRef.current,
      },
    );
    setSubPending(false);

    if (!res.ok) {
      if (res.fields?.monthly_idr) {
        setMonthlyError(res.fields.monthly_idr);
      }
      if (res.fields?.trial_ends_at) {
        setTrialError(res.fields.trial_ends_at);
      }
      if (!res.fields?.monthly_idr && !res.fields?.trial_ends_at) {
        setBannerError(res.message);
      }
      if (!res.retryable) {
        subKeyRef.current = "";
      }
      return;
    }

    subKeyRef.current = "";
    const outletLabel = `${activeSubRow.merchantName} — ${activeSubRow.outlet.name}`;
    setActiveSubRow(null);
    setBannerSuccess(
      `Langganan ${outletLabel} disimpan dengan tarif ${formatRupiah(res.data.subscription.monthly_idr)}/bulan dan outlet berstatus ${describeOutletState(res.data.outlet.state).label.toLowerCase()}.`,
    );
    await loadBillingData();
  }

  async function handleRecordPayment(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (!activePayRow || payPending) {
      return;
    }

    setAmountError(undefined);
    setReferenceError(undefined);
    setPaidAtError(undefined);
    setCoversUntilError(undefined);
    setBannerError(null);
    setBannerSuccess(null);

    const parsedAmount = parseNonNegativeInt(amountIdrInput);
    const trimmedRef = referenceInput.trim();
    const paidIso = dateInputToIsoMidday(paidAtInput);
    const coversIso = dateInputToIsoEndOfDay(coversUntilInput);

    let hasError = false;
    if (parsedAmount === null || parsedAmount < 1 || parsedAmount > 100_000_000) {
      setAmountError("Masukkan nominal pembayaran minimal Rp1.");
      hasError = true;
    }
    if (trimmedRef.length < 2 || trimmedRef.length > 80) {
      setReferenceError("Masukkan nomor referensi pembayaran (2–80 karakter).");
      hasError = true;
    }
    if (!paidIso) {
      setPaidAtError("Pilih tanggal pembayaran yang valid.");
      hasError = true;
    }
    if (!coversIso) {
      setCoversUntilError("Pilih tanggal masa aktif berlaku sampai.");
      hasError = true;
    }
    if (paidIso && coversIso && new Date(coversIso) < new Date(paidIso)) {
      setCoversUntilError(
        "Tanggal masa aktif tidak boleh lebih awal dari tanggal bayar.",
      );
      hasError = true;
    }
    if (hasError || parsedAmount === null || !paidIso || !coversIso) {
      return;
    }

    if (!payKeyRef.current) {
      payKeyRef.current = createIdempotencyKey();
    }

    setPayPending(true);
    const res = await requestJson<PaymentRecordResult>(
      `/api/v1/admin/outlets/${encodeURIComponent(activePayRow.outlet.id)}/payments`,
      {
        method: "POST",
        body: {
          amount_idr: parsedAmount,
          reference: trimmedRef,
          paid_at: paidIso,
          covers_until: coversIso,
        },
        idempotencyKey: payKeyRef.current,
      },
    );
    setPayPending(false);

    if (!res.ok) {
      if (res.fields?.amount_idr) {
        setAmountError(res.fields.amount_idr);
      }
      if (res.fields?.reference) {
        setReferenceError(res.fields.reference);
      }
      if (res.fields?.paid_at) {
        setPaidAtError(res.fields.paid_at);
      }
      if (res.fields?.covers_until) {
        setCoversUntilError(res.fields.covers_until);
      }
      if (
        !res.fields?.amount_idr &&
        !res.fields?.reference &&
        !res.fields?.paid_at &&
        !res.fields?.covers_until
      ) {
        setBannerError(res.message);
      }
      if (!res.retryable) {
        payKeyRef.current = "";
      }
      return;
    }

    payKeyRef.current = "";
    const outletLabel = `${activePayRow.merchantName} — ${activePayRow.outlet.name}`;
    setActivePayRow(null);
    setBannerSuccess(
      `Pembayaran ${formatRupiah(res.data.payment.amount_idr)} (ref: ${res.data.payment.reference}) untuk ${outletLabel} dicatat. Berlaku sampai ${formatDateId(res.data.subscription.paid_until)}.`,
    );
    await loadBillingData();
  }

  if (accessStatus === "unauthenticated") {
    return (
      <section className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title text-[var(--text)]"
          >
            Tagihan dan langganan outlet
          </h1>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            Masuk dengan akun admin platform untuk mengaktifkan outlet,
            mengatur tarif bulanan, dan mencatat pembayaran transfer.
          </p>
        </div>

        <div className="rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6">
          <Action asChild fullWidth>
            <Link href="/account?next=/admin/billing" prefetch={false}>
              <UserCircleIcon size={20} weight="regular" aria-hidden="true" />
              <span>Masuk ke akun admin</span>
            </Link>
          </Action>
        </div>
      </section>
    );
  }

  if (accessStatus === "forbidden") {
    return (
      <section className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title text-[var(--text)]"
          >
            Tagihan dan langganan outlet
          </h1>
          <p className="type-caption text-[var(--secondary)]">
            Masuk sebagai {userEmail ?? "akun terverifikasi"}.
          </p>
        </div>

        <AsyncRegion
          status="empty"
          emptyTitle="Akses terbatas untuk admin platform"
          emptyDescription="Akun ini tidak memiliki hak untuk mengatur tarif atau mencatat pembayaran outlet."
          emptyAction={
            <Action asChild variant="secondary" size="compact">
              <Link href="/owner/outlets" prefetch={false}>
                <span>Kembali ke halaman pemilik</span>
              </Link>
            </Action>
          }
        />
      </section>
    );
  }

  const parsedMonthlyPreview = parseNonNegativeInt(monthlyIdrInput);
  const parsedAmountPreview = parseNonNegativeInt(amountIdrInput);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-col gap-1.5">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title text-[var(--text)]"
          >
            Tagihan dan langganan outlet
          </h1>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            Atur tarif per outlet, aktifkan masa uji coba, dan catat referensi
            pembayaran manual.
          </p>
        </div>

        <div className="w-full max-w-[300px]">
          <SelectField
            id="billing-outlet-filter"
            label="Filter status outlet"
            value={filter}
            options={BILLING_FILTER_OPTIONS}
            onChange={(event) =>
              setFilter(event.target.value as BillingFilter)
            }
          />
        </div>
      </div>

      {bannerError ? <StatusBanner tone="error" message={bannerError} /> : null}
      {bannerSuccess ? (
        <StatusBanner tone="success" message={bannerSuccess} />
      ) : null}

      {activeSubRow ? (
        <section
          aria-labelledby="sub-form-heading"
          className="rounded-[20px] border border-[var(--primary-border)] bg-[var(--surface)] p-5 sm:p-6"
        >
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <h2
                id="sub-form-heading"
                className="type-section-title text-[var(--text)]"
              >
                Atur langganan — {activeSubRow.merchantName} (
                {activeSubRow.outlet.name})
              </h2>
              <p className="type-caption text-[var(--secondary)]">
                Menyimpan konfigurasi ini mengaktifkan outlet dan memulai atau
                memperbarui masa uji coba.
              </p>
            </div>
            <Action
              variant="ghost"
              size="compact"
              onClick={() => setActiveSubRow(null)}
            >
              <span>Tutup</span>
            </Action>
          </div>

          <form
            noValidate
            onSubmit={(event) => void handleSaveSubscription(event)}
            className="grid grid-cols-1 gap-4 lg:grid-cols-12"
          >
            <div className="lg:col-span-4">
              <Field
                id="sub-monthly-idr"
                label="Tarif per bulan (Rp)"
                type="text"
                inputMode="numeric"
                value={monthlyIdrInput}
                error={monthlyError}
                hint={
                  parsedMonthlyPreview !== null
                    ? `Pratinjau: ${formatRupiah(parsedMonthlyPreview)} / bulan`
                    : "Masukkan angka bulat dalam rupiah."
                }
                className="tabular-nums"
                onChange={(event) => {
                  subKeyRef.current = "";
                  setMonthlyIdrInput(event.target.value);
                  if (monthlyError) {
                    setMonthlyError(undefined);
                  }
                }}
              />
            </div>

            <div className="lg:col-span-4">
              <Field
                id="sub-trial-ends"
                label="Akhir uji coba"
                type="date"
                value={trialEndsInput}
                error={trialError}
                hint="Berakhir pukul 23.59 WIB pada tanggal terpilih."
                onChange={(event) => {
                  subKeyRef.current = "";
                  setTrialEndsInput(event.target.value);
                  if (trialError) {
                    setTrialError(undefined);
                  }
                }}
              />
            </div>

            <div className="flex items-start lg:col-span-4 lg:pt-8">
              <Action
                type="submit"
                variant="primary"
                fullWidth
                pending={subPending}
                pendingLabel="Menyimpan…"
              >
                <CalendarCheckIcon
                  size={20}
                  weight="regular"
                  aria-hidden="true"
                />
                <span>Simpan dan aktifkan outlet</span>
              </Action>
            </div>
          </form>
        </section>
      ) : null}

      {activePayRow ? (
        <section
          aria-labelledby="payment-form-heading"
          className="rounded-[20px] border border-[var(--primary-border)] bg-[var(--surface)] p-5 sm:p-6"
        >
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <h2
                id="payment-form-heading"
                className="type-section-title text-[var(--text)]"
              >
                Catat pembayaran — {activePayRow.merchantName} (
                {activePayRow.outlet.name})
              </h2>
              <p className="type-caption text-[var(--secondary)]">
                Referensi pembayaran bersifat unik per outlet untuk mencegah
                pencatatan ganda.
              </p>
            </div>
            <Action
              variant="ghost"
              size="compact"
              onClick={() => setActivePayRow(null)}
            >
              <span>Tutup</span>
            </Action>
          </div>

          <form
            noValidate
            onSubmit={(event) => void handleRecordPayment(event)}
            className="grid grid-cols-1 gap-4 lg:grid-cols-12"
          >
            <div className="lg:col-span-3">
              <Field
                id="pay-amount-idr"
                label="Nominal pembayaran (Rp)"
                type="text"
                inputMode="numeric"
                value={amountIdrInput}
                error={amountError}
                hint={
                  parsedAmountPreview !== null
                    ? `Pratinjau: ${formatRupiah(parsedAmountPreview)}`
                    : "Masukkan nominal bulat dalam rupiah."
                }
                className="tabular-nums"
                onChange={(event) => {
                  payKeyRef.current = "";
                  setAmountIdrInput(event.target.value);
                  if (amountError) {
                    setAmountError(undefined);
                  }
                }}
              />
            </div>

            <div className="lg:col-span-3">
              <Field
                id="pay-reference"
                label="Nomor referensi"
                placeholder="TRF-202612-001"
                value={referenceInput}
                error={referenceError}
                hint="Nomor mutasi atau bukti transfer."
                onChange={(event) => {
                  payKeyRef.current = "";
                  setReferenceInput(event.target.value);
                  if (referenceError) {
                    setReferenceError(undefined);
                  }
                }}
              />
            </div>

            <div className="lg:col-span-3">
              <Field
                id="pay-paid-at"
                label="Tanggal bayar"
                type="date"
                value={paidAtInput}
                error={paidAtError}
                onChange={(event) => {
                  payKeyRef.current = "";
                  setPaidAtInput(event.target.value);
                  if (paidAtError) {
                    setPaidAtError(undefined);
                  }
                }}
              />
            </div>

            <div className="lg:col-span-3">
              <Field
                id="pay-covers-until"
                label="Berlaku hingga"
                type="date"
                value={coversUntilInput}
                error={coversUntilError}
                onChange={(event) => {
                  payKeyRef.current = "";
                  setCoversUntilInput(event.target.value);
                  if (coversUntilError) {
                    setCoversUntilError(undefined);
                  }
                }}
              />
            </div>

            <div className="flex justify-end lg:col-span-12">
              <Action
                type="submit"
                variant="primary"
                pending={payPending}
                pendingLabel="Mencatat…"
              >
                <ReceiptIcon size={20} weight="regular" aria-hidden="true" />
                <span>Simpan catatan pembayaran</span>
              </Action>
            </div>
          </form>
        </section>
      ) : null}

      {activeStopRow ? (
        <section
          role="alertdialog"
          aria-labelledby="stop-outlet-heading"
          className="rounded-[20px] border border-[var(--danger)] bg-[var(--surface)] p-5 sm:p-6"
        >
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <h2
                id="stop-outlet-heading"
                className="type-section-title text-[var(--text)]"
              >
                Hentikan outlet: {activeStopRow.outlet.name}
              </h2>
              <p className="type-caption text-[var(--secondary)]">
                {activeStopRow.merchantName} ({activeStopRow.merchantSlug}) ·{" "}
                {formatTimezoneLabel(activeStopRow.outlet.timezone)}
              </p>
            </div>

            <Action
              variant="ghost"
              size="compact"
              disabled={stopPending}
              onClick={() => setActiveStopRow(null)}
            >
              <span>Tutup</span>
            </Action>
          </div>

          {isLastActiveOutlet ? (
            <div className="mb-4 rounded-[14px] border border-[var(--focus)] bg-[var(--canvas)] p-4 text-[14px] leading-[20px] text-[var(--text)]">
              <p className="font-bold">
                Ini adalah outlet aktif terakhir pada {activeStopRow.merchantName}.
              </p>
              <p className="mt-1 text-[var(--secondary)]">
                Penghentian ini memulai masa penukaran 30 hari (720 jam) tanpa
                perolehan baru. Seluruh kartu akan diarsipkan pada{" "}
                <strong className="font-semibold text-[var(--text)]">
                  {formatDateId(
                    archivePreviewIso,
                    activeStopRow.outlet.timezone,
                  )}
                </strong>
                .
              </p>
            </div>
          ) : (
            <p className="mb-4 text-[14px] leading-[20px] text-[var(--secondary)]">
              Cabang aktif lain pada {activeStopRow.merchantName} tetap melayani
              pelanggan seperti biasa.
            </p>
          )}

          <form
            noValidate
            onSubmit={(event) => void handleStopOutlet(event)}
            className="grid grid-cols-1 gap-4 lg:grid-cols-12"
          >
            {isLastActiveOutlet ? (
              <div className="lg:col-span-5">
                <SelectField
                  id="stop-closing-outlet"
                  label="Outlet pelaksana penukaran"
                  value={closingOutletId}
                  error={closingOutletError}
                  options={stopMerchantOutlets.map((outlet) => ({
                    value: outlet.id,
                    label: outlet.name,
                  }))}
                  onChange={(event) => {
                    stopKeyRef.current = "";
                    setClosingOutletId(event.target.value);
                    if (closingOutletError) {
                      setClosingOutletError(undefined);
                    }
                  }}
                />
              </div>
            ) : null}

            <div className={isLastActiveOutlet ? "lg:col-span-7" : "lg:col-span-12"}>
              <Field
                id="stop-outlet-reason"
                label="Alasan penghentian"
                placeholder="Contoh: Langganan berakhir sesuai permintaan pemilik"
                value={stopReason}
                error={stopReasonError}
                onChange={(event) => {
                  stopKeyRef.current = "";
                  setStopReason(event.target.value);
                  if (stopReasonError) {
                    setStopReasonError(undefined);
                  }
                }}
              />
            </div>

            <div className="flex flex-wrap justify-end gap-3 lg:col-span-12">
              <Action
                variant="secondary"
                size="compact"
                disabled={stopPending}
                onClick={() => setActiveStopRow(null)}
              >
                <span>Batal</span>
              </Action>
              <Action
                type="submit"
                variant="danger"
                size="compact"
                pending={stopPending}
                pendingLabel="Menghentikan…"
              >
                <ProhibitIcon size={18} weight="regular" aria-hidden="true" />
                <span>Konfirmasi hentikan outlet</span>
              </Action>
            </div>
          </form>
        </section>
      ) : null}

      <AsyncRegion
        status={loadState}
        loadingLabel="Memuat daftar outlet dan langganan"
        errorMessage={loadError}
        errorAction={
          <Action
            variant="secondary"
            size="compact"
            onClick={() => void loadBillingData()}
          >
            <span>Muat ulang</span>
          </Action>
        }
        emptyTitle="Belum ada outlet terdaftar"
        emptyDescription="Undang pemilik merek terlebih dahulu dan tunggu pemilik menambahkan outlet."
        emptyAction={
          <Action asChild variant="primary" size="compact">
            <Link href="/admin/merchants" prefetch={false}>
              <span>Buka merek & undangan</span>
            </Link>
          </Action>
        }
      >
        {filteredRows.length === 0 ? (
          <AsyncRegion
            status="empty"
            emptyTitle="Tidak ada outlet pada filter ini"
            emptyDescription="Ubah filter untuk melihat seluruh outlet."
            emptyAction={
              <Action
                variant="secondary"
                size="compact"
                onClick={() => setFilter("all")}
              >
                <span>Tampilkan semua outlet</span>
              </Action>
            }
          />
        ) : (
          <>
            {/* Tabel desktop rata kiri untuk teks, rata kanan tabular untuk nominal */}
            <div className="hidden overflow-hidden rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] lg:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-[var(--divider)] bg-[var(--canvas)] text-[14px] leading-[20px] font-bold text-[var(--secondary)]">
                    <th scope="col" className="px-5 py-3.5">
                      Merek & outlet
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      Status outlet
                    </th>
                    <th scope="col" className="px-4 py-3.5 text-right">
                      Tarif per bulan
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      Akhir uji coba / aktif
                    </th>
                    <th scope="col" className="px-5 py-3.5 text-right">
                      Aksi
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--divider)]">
                  {filteredRows.map((row) => {
                    const outletBadge = describeOutletState(row.outlet.state);
                    const sub = row.outlet.subscription;
                    const subBadge = describeSubscriptionState(sub);

                    return (
                      <tr key={row.outlet.id} className="align-top">
                        <td className="px-5 py-4">
                          <div className="flex flex-col gap-0.5">
                            <span className="text-[16px] leading-[24px] font-bold text-[var(--text)]">
                              {row.outlet.name}
                            </span>
                            <span className="type-caption text-[var(--secondary)]">
                              {row.merchantName} ({row.merchantSlug}) ·{" "}
                              {formatTimezoneLabel(row.outlet.timezone)}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-4">
                          <div className="flex flex-col items-start gap-1.5">
                            <span
                              className={[
                                "type-caption inline-flex items-center rounded-full border px-2.5 py-0.5 font-semibold",
                                badgeToneClasses(outletBadge.tone),
                              ].join(" ")}
                            >
                              {outletBadge.label}
                            </span>
                            <span
                              className={[
                                "type-caption inline-flex items-center rounded-full border px-2.5 py-0.5 font-semibold",
                                badgeToneClasses(subBadge.tone),
                              ].join(" ")}
                            >
                              {subBadge.label}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-4 text-right tabular-nums text-[16px] leading-[24px] font-bold text-[var(--text)]">
                          {sub ? formatRupiah(sub.monthly_idr) : "—"}
                        </td>
                        <td className="px-4 py-4 text-[14px] leading-[20px]">
                          {sub ? (
                            <div className="flex flex-col gap-0.5">
                              <span className="text-[var(--text)]">
                                Uji coba:{" "}
                                {formatDateId(
                                  sub.trial_ends_at,
                                  row.outlet.timezone,
                                )}
                              </span>
                              {sub.paid_until ? (
                                <span className="font-semibold text-[var(--success)]">
                                  Berbayar s.d.{" "}
                                  {formatDateId(
                                    sub.paid_until,
                                    row.outlet.timezone,
                                  )}
                                </span>
                              ) : null}
                            </div>
                          ) : (
                            <span className="text-[var(--secondary)]">
                              Belum dikonfigurasi
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-4">
                          <div className="flex flex-wrap justify-end gap-2">
                            <Action
                              variant={sub ? "secondary" : "primary"}
                              size="compact"
                              onClick={() => openSubscriptionEditor(row)}
                            >
                              <SlidersHorizontalIcon
                                size={18}
                                weight="regular"
                                aria-hidden="true"
                              />
                              <span>
                                {sub ? "Ubah langganan" : "Aktifkan langganan"}
                              </span>
                            </Action>
                            <Action
                              variant="primary"
                              size="compact"
                              disabled={!sub}
                              disabledReason={
                                !sub
                                  ? "Aktifkan langganan lebih dahulu."
                                  : undefined
                              }
                              onClick={() => openPaymentEditor(row)}
                            >
                              <CreditCardIcon
                                size={18}
                                weight="regular"
                                aria-hidden="true"
                              />
                              <span>Catat pembayaran</span>
                            </Action>
                            {row.outlet.state === "active" ? (
                              <Action
                                variant="danger"
                                size="compact"
                                onClick={() => openStopEditor(row)}
                              >
                                <ProhibitIcon
                                  size={18}
                                  weight="regular"
                                  aria-hidden="true"
                                />
                                <span>Hentikan outlet</span>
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

            {/* Tampilan kartu responsif untuk 320px–1023px tanpa scroll horizontal */}
            <div className="flex flex-col gap-4 lg:hidden">
              {filteredRows.map((row) => {
                const outletBadge = describeOutletState(row.outlet.state);
                const sub = row.outlet.subscription;
                const subBadge = describeSubscriptionState(sub);

                return (
                  <article
                    key={row.outlet.id}
                    className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5"
                  >
                    <div className="flex flex-col gap-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="type-section-title text-[var(--text)]">
                          {row.outlet.name}
                        </h2>
                        <span
                          className={[
                            "type-caption inline-flex items-center rounded-full border px-2.5 py-0.5 font-semibold",
                            badgeToneClasses(outletBadge.tone),
                          ].join(" ")}
                        >
                          {outletBadge.label}
                        </span>
                      </div>
                      <p className="type-caption text-[var(--secondary)]">
                        {row.merchantName} ({row.merchantSlug}) ·{" "}
                        {formatTimezoneLabel(row.outlet.timezone)}
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-3 rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-3.5">
                      <div className="flex flex-col gap-0.5">
                        <span className="type-caption text-[var(--secondary)]">
                          Tarif bulanan
                        </span>
                        <span className="tabular-nums text-[16px] leading-[24px] font-bold text-[var(--text)]">
                          {sub ? formatRupiah(sub.monthly_idr) : "—"}
                        </span>
                      </div>

                      <div className="flex flex-col items-start gap-1">
                        <span className="type-caption text-[var(--secondary)]">
                          Status tagihan
                        </span>
                        <span
                          className={[
                            "type-caption inline-flex items-center rounded-full border px-2.5 py-0.5 font-semibold",
                            badgeToneClasses(subBadge.tone),
                          ].join(" ")}
                        >
                          {subBadge.label}
                        </span>
                      </div>

                      <div className="col-span-2 flex flex-col gap-0.5 border-t border-[var(--divider)] pt-2.5 text-[14px]">
                        {sub ? (
                          <>
                            <span className="text-[var(--text)]">
                              Akhir uji coba:{" "}
                              {formatDateId(
                                sub.trial_ends_at,
                                row.outlet.timezone,
                              )}
                            </span>
                            {sub.paid_until ? (
                              <span className="font-semibold text-[var(--success)]">
                                Aktif berbayar s.d.{" "}
                                {formatDateId(
                                  sub.paid_until,
                                  row.outlet.timezone,
                                )}
                              </span>
                            ) : null}
                          </>
                        ) : (
                          <span className="text-[var(--secondary)]">
                            Langganan belum dikonfigurasi.
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2.5">
                      <Action
                        variant={sub ? "secondary" : "primary"}
                        size="compact"
                        onClick={() => openSubscriptionEditor(row)}
                      >
                        <SlidersHorizontalIcon
                          size={18}
                          weight="regular"
                          aria-hidden="true"
                        />
                        <span>
                          {sub ? "Ubah langganan" : "Aktifkan langganan"}
                        </span>
                      </Action>

                      <Action
                        variant="primary"
                        size="compact"
                        disabled={!sub}
                        disabledReason={
                          !sub ? "Aktifkan langganan lebih dahulu." : undefined
                        }
                        onClick={() => openPaymentEditor(row)}
                      >
                        <CreditCardIcon
                          size={18}
                          weight="regular"
                          aria-hidden="true"
                        />
                        <span>Catat pembayaran</span>
                      </Action>
                      {row.outlet.state === "active" ? (
                        <Action
                          variant="danger"
                          size="compact"
                          onClick={() => openStopEditor(row)}
                        >
                          <ProhibitIcon
                            size={18}
                            weight="regular"
                            aria-hidden="true"
                          />
                          <span>Hentikan outlet</span>
                        </Action>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </AsyncRegion>
    </div>
  );
}
