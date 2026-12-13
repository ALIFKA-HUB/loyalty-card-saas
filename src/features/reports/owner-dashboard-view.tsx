"use client";

import {
  ArrowLeftIcon,
  CaretDownIcon,
  QrCodeIcon,
  ReceiptIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import type { OwnerAccessStatus } from "@/features/merchants/outlets-view";
import { OwnerAccessGate } from "@/features/merchants/owner-access-gate";
import { useOwnerProgram } from "@/features/merchants/use-owner-program";
import { requestJson } from "@/shared/client/api";
import { formatDateId, formatDateTimeId } from "@/shared/client/format";
import {
  currentJakartaMonth,
  formatPercentId,
  MONTH_PATTERN,
  shiftMonth,
  type MerchantReportData,
} from "@/shared/client/reports-types";
import { Action } from "@/shared/ui/action";
import { AsyncRegion } from "@/shared/ui/async-region";
import { Field } from "@/shared/ui/field";
import { SelectField } from "@/shared/ui/select-field";

export interface OwnerDashboardViewProps {
  accessStatus: OwnerAccessStatus;
  userEmail: string | null;
  initialMonth?: string;
  initialOutletId?: string;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveInitialMonth(propMonth?: string): string {
  if (propMonth && MONTH_PATTERN.test(propMonth)) {
    return propMonth;
  }
  if (typeof window !== "undefined") {
    const queryMonth = new URLSearchParams(window.location.search).get("month");
    if (queryMonth && MONTH_PATTERN.test(queryMonth)) {
      return queryMonth;
    }
  }
  return currentJakartaMonth();
}

function resolveInitialOutletId(propOutlet?: string): string {
  if (propOutlet && UUID_PATTERN.test(propOutlet)) {
    return propOutlet;
  }
  if (typeof window !== "undefined") {
    const queryOutlet = new URLSearchParams(window.location.search).get(
      "outlet_id",
    );
    if (queryOutlet && UUID_PATTERN.test(queryOutlet)) {
      return queryOutlet;
    }
  }
  return "";
}

function syncUrlFilters(month: string, outletId: string): void {
  if (typeof window === "undefined") {
    return;
  }
  const url = new URL(window.location.href);
  url.searchParams.set("month", month);
  if (outletId) {
    url.searchParams.set("outlet_id", outletId);
  } else {
    url.searchParams.delete("outlet_id");
  }
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
}

export function OwnerDashboardView({
  accessStatus,
  userEmail,
  initialMonth,
  initialOutletId,
}: OwnerDashboardViewProps): ReactElement {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const {
    loadState: merchantLoadState,
    loadError: merchantLoadError,
    ownerMerchants,
    selectedMerchantId,
    merchantDetail,
    selectMerchant,
    reload: reloadMerchant,
  } = useOwnerProgram(accessStatus);

  // ponytail: simpan filter bulan & outlet langsung dalam state komponen dengan sinkronisasi URL ringan
  const [monthFilter, setMonthFilter] = useState<string>(() =>
    resolveInitialMonth(initialMonth),
  );
  const [outletFilter, setOutletFilter] = useState<string>(() =>
    resolveInitialOutletId(initialOutletId),
  );

  const [reportState, setReportState] = useState<
    "loading" | "empty" | "error" | "full"
  >("loading");
  const [reportError, setReportError] = useState("");
  const [report, setReport] = useState<MerchantReportData | null>(null);

  const fetchReport = useCallback(
    async (merchantId: string, month: string, outletId: string) => {
      const query = new URLSearchParams({ month });
      if (outletId) {
        query.set("outlet_id", outletId);
      }

      const res = await requestJson<MerchantReportData>(
        `/api/v1/merchants/${encodeURIComponent(merchantId)}/reports?${query.toString()}`,
      );
      if (!res.ok) {
        setReportError(res.message);
        setReportState("error");
        return;
      }

      setReport(res.data);
      setReportState("full");
    },
    [],
  );

  useEffect(() => {
    if (accessStatus !== "authorized" || !selectedMerchantId) {
      return;
    }
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setReportState("loading");
        void fetchReport(selectedMerchantId, monthFilter, outletFilter);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    accessStatus,
    selectedMerchantId,
    monthFilter,
    outletFilter,
    fetchReport,
  ]);

  if (accessStatus !== "authorized") {
    return (
      <OwnerAccessGate
        title="Ringkasan kedai"
        description="Pantau kunjungan ulang anggota 30 hari, anggota baru, pembelian, dan penukaran hadiah."
        accessStatus={accessStatus}
        userEmail={userEmail}
        nextPath="/owner"
      />
    );
  }

  function handleMonthChange(nextMonth: string): void {
    const resolved = MONTH_PATTERN.test(nextMonth)
      ? nextMonth
      : currentJakartaMonth();
    setMonthFilter(resolved);
    syncUrlFilters(resolved, outletFilter);
  }

  function handleOutletChange(nextOutletId: string): void {
    setOutletFilter(nextOutletId);
    syncUrlFilters(monthFilter, nextOutletId);
  }

  const allOutlets = merchantDetail?.outlets ?? [];
  const noPurchasesYet = report !== null && report.paid_sales === 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-col gap-1.5">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title text-[var(--text)]"
          >
            Ringkasan kedai
          </h1>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            {merchantDetail
              ? `${merchantDetail.name} — pantau kunjungan ulang 30 hari berdasarkan outlet asal anggota.`
              : "Pantau kunjungan ulang anggota dalam 30 hari per outlet asal."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {ownerMerchants.length > 1 ? (
            <div className="min-w-[210px]">
              <SelectField
                id="dashboard-merchant-select"
                label="Merek aktif"
                value={selectedMerchantId}
                options={ownerMerchants.map((item) => ({
                  value: item.id,
                  label: item.name,
                }))}
                onChange={(event) => selectMerchant(event.target.value)}
              />
            </div>
          ) : null}

          <Action asChild variant="secondary">
            <Link href="/owner/transactions" prefetch={false}>
              <ReceiptIcon size={18} weight="regular" aria-hidden="true" />
              <span>Lihat transaksi</span>
            </Link>
          </Action>

          {noPurchasesYet ? (
            <Action asChild variant="primary">
              <Link href="/owner/program" prefetch={false}>
                <QrCodeIcon size={18} weight="regular" aria-hidden="true" />
                <span>Cetak QR</span>
              </Link>
            </Action>
          ) : null}
        </div>
      </div>

      <AsyncRegion
        status={merchantLoadState}
        loadingLabel="Memuat profil kedai"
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
        emptyTitle="Belum ada merek kedai untuk akun ini"
        emptyDescription="Terima undangan pemilik atau hubungi admin platform jika Anda seharusnya mengelola kedai."
      >
        <div className="flex flex-col gap-6">
          <section
            aria-label="Filter laporan pemilik"
            className="grid grid-cols-1 gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 lg:grid-cols-12"
          >
            <div className="lg:col-span-5">
              <SelectField
                id="report-origin-outlet"
                label="Outlet asal anggota"
                value={outletFilter}
                options={[
                  { value: "", label: "Semua outlet" },
                  ...allOutlets.map((outlet) => ({
                    value: outlet.id,
                    label: outlet.name,
                  })),
                ]}
                onChange={(event) => handleOutletChange(event.target.value)}
              />
            </div>

            <div className="lg:col-span-4">
              <Field
                id="report-first-month"
                label="Bulan pembelian pertama"
                type="month"
                value={monthFilter}
                onChange={(event) => handleMonthChange(event.target.value)}
              />
            </div>

            <div className="flex items-end lg:col-span-3">
              <Action
                variant="secondary"
                fullWidth
                onClick={() => handleMonthChange(shiftMonth(monthFilter, -1))}
              >
                <ArrowLeftIcon size={18} weight="regular" aria-hidden="true" />
                <span>Lihat kelompok sebelumnya</span>
              </Action>
            </div>
          </section>

          <AsyncRegion
            status={reportState}
            loadingLabel="Memuat laporan kunjungan ulang"
            errorMessage={reportError}
            errorAction={
              <Action
                variant="secondary"
                size="compact"
                onClick={() => {
                  if (selectedMerchantId) {
                    setReportState("loading");
                    void fetchReport(
                      selectedMerchantId,
                      monthFilter,
                      outletFilter,
                    );
                  }
                }}
              >
                <span>Muat ulang</span>
              </Action>
            }
            emptyTitle="Belum ada data laporan"
          >
            {report ? (
              <div className="flex flex-col gap-6">
                <section
                  aria-labelledby="cohort-30d-heading"
                  className="flex flex-col gap-5 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 sm:p-6"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex flex-col gap-1.5">
                      <h2
                        id="cohort-30d-heading"
                        className="type-section-title text-[var(--text)]"
                      >
                        Kunjungan ulang dalam 30 hari
                      </h2>

                      {report.return_rate !== null ? (
                        <div className="flex flex-wrap items-baseline gap-3">
                          <span className="tabular-nums text-[36px] leading-[42px] font-bold tracking-[-0.02em] text-[var(--text)]">
                            {formatPercentId(report.return_rate)}%
                          </span>
                          <span className="tabular-nums text-[18px] leading-[26px] font-semibold text-[var(--text)]">
                            {report.returned} dari {report.eligible} anggota
                            kembali membeli
                          </span>
                        </div>
                      ) : report.pending > 0 ? (
                        <div className="flex flex-col gap-1">
                          <p className="tabular-nums text-[20px] leading-[28px] font-bold text-[var(--text)]">
                            Masih mengamati {report.pending} anggota. Hasil
                            lengkap tersedia {formatDateId(report.ready_at)}.
                          </p>
                          <p className="type-caption tabular-nums text-[var(--secondary)]">
                            Sudah kembali sejauh ini: {report.returned} dari{" "}
                            {report.eligible} anggota pada bulan {monthFilter}.
                          </p>
                        </div>
                      ) : (
                        <p className="text-[18px] leading-[26px] font-semibold text-[var(--text)]">
                          Belum ada anggota yang melakukan pembelian berbayar
                          pada bulan ini.
                        </p>
                      )}
                    </div>

                    <span className="type-caption shrink-0 text-[var(--secondary)]">
                      Diperbarui {formatDateTimeId(report.as_of)}
                    </span>
                  </div>

                  <p className="type-caption text-[var(--secondary)]">
                    Kelompok dihitung dari outlet pembelian berbayar pertama
                    anggota. Transaksi ulang di cabang lain merek yang sama
                    tetap terhitung kembali.
                  </p>

                  <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-4">
                      <dt className="type-caption text-[var(--secondary)]">
                        Anggota baru
                      </dt>
                      <dd className="mt-1 tabular-nums text-[24px] leading-[30px] font-bold text-[var(--text)]">
                        {report.new_members}
                      </dd>
                    </div>
                    <div className="rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-4">
                      <dt className="type-caption text-[var(--secondary)]">
                        Pembelian berbayar
                      </dt>
                      <dd className="mt-1 tabular-nums text-[24px] leading-[30px] font-bold text-[var(--text)]">
                        {report.paid_sales}
                      </dd>
                    </div>
                    <div className="rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-4">
                      <dt className="type-caption text-[var(--secondary)]">
                        Penukaran hadiah
                      </dt>
                      <dd className="mt-1 tabular-nums text-[24px] leading-[30px] font-bold text-[var(--text)]">
                        {report.redemptions}
                      </dd>
                    </div>
                  </dl>

                  {noPurchasesYet ? (
                    <div className="flex flex-col gap-3 rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-4 sm:flex-row sm:items-center sm:justify-between">
                      <p className="text-[15px] leading-[22px] text-[var(--text)]">
                        Belum ada pembelian tercatat. Pajang QR pendaftaran di
                        meja kasir agar pelanggan mulai mengumpulkan stamp atau
                        poin.
                      </p>
                      <Action asChild variant="primary" size="compact">
                        <Link href="/owner/program" prefetch={false}>
                          <QrCodeIcon
                            size={18}
                            weight="regular"
                            aria-hidden="true"
                          />
                          <span>Cetak QR</span>
                        </Link>
                      </Action>
                    </div>
                  ) : null}
                </section>

                <section
                  aria-labelledby="by-origin-outlet-heading"
                  className="flex flex-col gap-3"
                >
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
                    <h2
                      id="by-origin-outlet-heading"
                      className="type-section-title text-[var(--text)]"
                    >
                      Ringkasan per outlet asal anggota
                    </h2>
                    <span className="type-caption text-[var(--secondary)]">
                      Berbeda dari outlet lokasi transaksi di menu Transaksi.
                    </span>
                  </div>

                  {report.by_origin_outlet.length === 0 ? (
                    <div className="rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 text-[15px] text-[var(--secondary)]">
                      Belum ada outlet aktif atau data anggota untuk filter ini.
                    </div>
                  ) : (
                    <>
                      <div className="hidden overflow-x-auto rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] lg:block">
                        <table className="w-full border-collapse text-left">
                          <thead>
                            <tr className="border-b border-[var(--divider)] bg-[var(--canvas)] text-[14px] font-bold text-[var(--secondary)]">
                              <th className="px-5 py-3.5">
                                Outlet asal anggota
                              </th>
                              <th className="px-4 py-3.5 text-right">
                                Anggota baru
                              </th>
                              <th className="px-4 py-3.5 text-right">
                                Pembelian
                              </th>
                              <th className="px-4 py-3.5 text-right">
                                Penukaran
                              </th>
                              <th className="px-5 py-3.5 text-right">
                                Kembali (30 hari)
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--divider)]">
                            {report.by_origin_outlet.map((row) => (
                              <tr
                                key={row.outlet_id}
                                className="hover:bg-[var(--canvas)]/60"
                              >
                                <td className="px-5 py-4 text-[15px] font-semibold text-[var(--text)]">
                                  {row.outlet_name}
                                </td>
                                <td className="px-4 py-4 text-right tabular-nums text-[15px] font-semibold text-[var(--text)]">
                                  {row.new_members}
                                </td>
                                <td className="px-4 py-4 text-right tabular-nums text-[15px] text-[var(--text)]">
                                  {row.paid_sales}
                                </td>
                                <td className="px-4 py-4 text-right tabular-nums text-[15px] text-[var(--text)]">
                                  {row.redemptions}
                                </td>
                                <td className="px-5 py-4 text-right tabular-nums text-[15px] text-[var(--text)]">
                                  {row.return_rate !== null
                                    ? `${row.returned}/${row.eligible} (${formatPercentId(row.return_rate)}%)`
                                    : row.pending > 0
                                      ? `${row.returned}/${row.eligible} (${row.pending} diamati)`
                                      : "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="flex flex-col gap-3 lg:hidden">
                        {report.by_origin_outlet.map((row) => (
                          <details
                            key={row.outlet_id}
                            className="group rounded-[20px] border border-[var(--divider)] bg-[var(--surface)]"
                          >
                            <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5">
                              <div className="flex flex-col gap-0.5">
                                <span className="text-[16px] font-bold text-[var(--text)]">
                                  {row.outlet_name}
                                </span>
                                <span className="type-caption tabular-nums text-[var(--secondary)]">
                                  {row.new_members} anggota baru ·{" "}
                                  {row.paid_sales} pembelian
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="tabular-nums text-[14px] font-bold text-[var(--text)]">
                                  {row.return_rate !== null
                                    ? `${formatPercentId(row.return_rate)}%`
                                    : row.pending > 0
                                      ? `${row.pending} diamati`
                                      : "—"}
                                </span>
                                <CaretDownIcon
                                  size={18}
                                  weight="regular"
                                  aria-hidden="true"
                                  className="text-[var(--secondary)] transition-transform group-open:rotate-180"
                                />
                              </div>
                            </summary>

                            <dl className="grid grid-cols-2 gap-3 border-t border-[var(--divider)] px-4 py-3.5 text-[14px]">
                              <div>
                                <dt className="type-caption text-[var(--secondary)]">
                                  Anggota baru
                                </dt>
                                <dd className="tabular-nums font-bold text-[var(--text)]">
                                  {row.new_members}
                                </dd>
                              </div>
                              <div>
                                <dt className="type-caption text-[var(--secondary)]">
                                  Pembelian berbayar
                                </dt>
                                <dd className="tabular-nums font-bold text-[var(--text)]">
                                  {row.paid_sales}
                                </dd>
                              </div>
                              <div>
                                <dt className="type-caption text-[var(--secondary)]">
                                  Penukaran hadiah
                                </dt>
                                <dd className="tabular-nums font-bold text-[var(--text)]">
                                  {row.redemptions}
                                </dd>
                              </div>
                              <div>
                                <dt className="type-caption text-[var(--secondary)]">
                                  Kembali dalam 30 hari
                                </dt>
                                <dd className="tabular-nums font-bold text-[var(--text)]">
                                  {row.eligible > 0
                                    ? `${row.returned} dari ${row.eligible}`
                                    : "—"}
                                </dd>
                              </div>
                            </dl>
                          </details>
                        ))}
                      </div>
                    </>
                  )}
                </section>
              </div>
            ) : null}
          </AsyncRegion>
        </div>
      </AsyncRegion>
    </div>
  );
}
