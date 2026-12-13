"use client";

import {
  CheckCircleIcon,
  ShieldCheckIcon,
  UserCircleIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
} from "react";
import type { AdminAccessStatus } from "@/features/operations/admin-merchants-view";
import { createIdempotencyKey, requestJson } from "@/shared/client/api";
import { formatDateTimeId } from "@/shared/client/format";
import { badgeToneClasses } from "@/shared/client/onboarding-types";
import {
  describeTransactionKind,
  type AdminCaseItem,
} from "@/shared/client/operations-types";
import { Action } from "@/shared/ui/action";
import { AsyncRegion } from "@/shared/ui/async-region";
import { Field } from "@/shared/ui/field";
import { SelectField } from "@/shared/ui/select-field";
import { StatusBanner } from "@/shared/ui/status-banner";

export interface AdminCasesViewProps {
  accessStatus: AdminAccessStatus;
  userEmail: string | null;
}

const CASE_FILTER_OPTIONS = [
  { value: "open", label: "Terbuka" },
  { value: "resolved", label: "Selesai" },
] as const;

export function AdminCasesView({
  accessStatus,
  userEmail,
}: AdminCasesViewProps): ReactElement {
  const headingRef = useRef<HTMLHeadingElement>(null);

  const [stateFilter, setStateFilter] = useState<"open" | "resolved">("open");
  const [loadState, setLoadState] = useState<
    "loading" | "empty" | "error" | "full"
  >(accessStatus === "authorized" ? "loading" : "empty");
  const [loadError, setLoadError] = useState("");
  const [cases, setCases] = useState<AdminCaseItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [staleReloadNeeded, setStaleReloadNeeded] = useState(false);

  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolutionText, setResolutionText] = useState("");
  const [resolutionError, setResolutionError] = useState<string | undefined>();
  const [resolvePending, setResolvePending] = useState(false);

  const fetchCases = useCallback(
    async (filterValue: "open" | "resolved", cursor?: string) => {
      const query = new URLSearchParams({ state: filterValue });
      if (cursor) {
        query.set("cursor", cursor);
      }

      const res = await requestJson<AdminCaseItem[]>(
        `/api/v1/admin/cases?${query.toString()}`,
      );
      if (cursor) {
        setLoadingMore(false);
      }

      if (!res.ok) {
        if (cursor) {
          setBannerError(res.message);
        } else {
          setLoadError(res.message);
          setLoadState("error");
        }
        return;
      }

      if (cursor) {
        setCases((prev) => [...prev, ...res.data]);
        setNextCursor(res.nextCursor ?? null);
      } else {
        setCases(res.data);
        setNextCursor(res.nextCursor ?? null);
        setLoadState(res.data.length === 0 ? "empty" : "full");
      }
    },
    [],
  );

  useEffect(() => {
    headingRef.current?.focus();
    if (accessStatus !== "authorized") {
      return;
    }
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void fetchCases("open");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [accessStatus, fetchCases]);

  if (accessStatus === "unauthenticated") {
    return (
      <section className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title text-[var(--text)]"
          >
            Kasus tinjauan
          </h1>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            Masuk dengan akun admin platform untuk meninjau dan mencatat
            keputusan atas pembatalan transaksi yang terkendala saldo.
          </p>
        </div>

        <div className="rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6">
          <Action asChild fullWidth>
            <Link href="/account?next=/admin/cases" prefetch={false}>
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
            Kasus tinjauan
          </h1>
          <p className="type-caption text-[var(--secondary)]">
            Masuk sebagai {userEmail ?? "akun terverifikasi"}.
          </p>
        </div>

        <AsyncRegion
          status="empty"
          emptyTitle="Akses terbatas untuk admin platform"
          emptyDescription="Akun ini tidak memiliki hak untuk menyelesaikan kasus tinjauan."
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

  async function handleResolveSubmit(
    event: FormEvent<HTMLFormElement>,
    item: AdminCaseItem,
  ): Promise<void> {
    event.preventDefault();
    if (resolvePending) return;

    const trimmed = resolutionText.trim();
    setResolutionError(undefined);
    setBannerError(null);
    setBannerSuccess(null);
    setStaleReloadNeeded(false);

    if (trimmed.length < 3) {
      setResolutionError("Catatan keputusan minimal 3 karakter.");
      return;
    }

    setResolvePending(true);
    const res = await requestJson<AdminCaseItem>(
      `/api/v1/admin/cases/${encodeURIComponent(item.id)}/resolve`,
      {
        method: "POST",
        body: {
          resolution: trimmed,
          version: item.version,
        },
        idempotencyKey: createIdempotencyKey(),
      },
    );
    setResolvePending(false);

    if (!res.ok) {
      if (res.code === "STALE_VERSION" || res.status === 409) {
        setStaleReloadNeeded(true);
        setBannerError(
          "Data kasus telah berubah di sesi lain. Muat ulang daftar sebelum menyimpan keputusan.",
        );
        return;
      }
      if (res.fields?.resolution) {
        setResolutionError(res.fields.resolution);
      } else {
        setBannerError(res.message);
      }
      return;
    }

    setResolvingId(null);
    setResolutionText("");
    setBannerSuccess(
      `Kasus struk ${item.receipt ?? item.id.slice(0, 8)} ditandai selesai. Saldo kartu tidak diubah.`,
    );
    await fetchCases(stateFilter);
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
            Kasus tinjauan
          </h1>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            Tinjau permintaan pembatalan yang terhenti karena saldo tidak cukup
            dan catat keputusan koordinasi dengan pemilik.
          </p>
        </div>

        <div className="w-full max-w-[260px]">
          <SelectField
            id="admin-cases-filter"
            label="Status kasus"
            value={stateFilter}
            options={CASE_FILTER_OPTIONS}
            onChange={(event) => {
              const next = event.target.value as "open" | "resolved";
              setStateFilter(next);
              setLoadState("loading");
              setBannerError(null);
              setStaleReloadNeeded(false);
              void fetchCases(next);
            }}
          />
        </div>
      </div>

      <div className="flex items-start gap-2.5 rounded-[16px] border border-[var(--divider)] bg-[var(--surface)] p-4">
        <ShieldCheckIcon
          size={20}
          weight="regular"
          aria-hidden="true"
          className="mt-0.5 shrink-0 text-[var(--text)]"
        />
        <p className="type-caption text-[var(--secondary)]">
          Catatan keputusan admin hanya mendokumentasikan kesepakatan bersama
          pemilik dan tidak mengubah saldo kartu pelanggan secara otomatis.
        </p>
      </div>

      {bannerError ? (
        <StatusBanner
          tone="error"
          message={bannerError}
          action={
            staleReloadNeeded ? (
              <Action
                variant="secondary"
                size="compact"
                onClick={() => {
                  setStaleReloadNeeded(false);
                  setBannerError(null);
                  setResolvingId(null);
                  setLoadState("loading");
                  void fetchCases(stateFilter);
                }}
              >
                <span>Muat ulang</span>
              </Action>
            ) : undefined
          }
        />
      ) : null}

      {bannerSuccess ? (
        <StatusBanner tone="success" message={bannerSuccess} />
      ) : null}

      <AsyncRegion
        status={loadState}
        loadingLabel="Memuat daftar kasus tinjauan"
        errorMessage={loadError}
        errorAction={
          <Action
            variant="secondary"
            size="compact"
            onClick={() => {
              setLoadState("loading");
              void fetchCases(stateFilter);
            }}
          >
            <span>Muat ulang</span>
          </Action>
        }
        emptyTitle={
          stateFilter === "open"
            ? "Tidak ada kasus terbuka"
            : "Belum ada kasus selesai"
        }
        emptyDescription={
          stateFilter === "open"
            ? "Seluruh pembatalan transaksi sudah diselesaikan atau belum ada kasus yang memerlukan tinjauan."
            : "Kasus yang telah dicatat keputusannya akan muncul di daftar ini."
        }
      >
        <div className="flex flex-col gap-4">
          {cases.map((item) => {
            const isOpen = item.state === "open";
            const isResolving = resolvingId === item.id;

            return (
              <article
                key={item.id}
                className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 sm:p-6"
              >
                <div className="flex flex-col gap-2 border-b border-[var(--divider)] pb-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="type-section-title font-mono text-[var(--text)]">
                        {item.receipt ?? item.transaction_id.slice(0, 8)}
                      </h2>
                      <span
                        className={[
                          "type-caption inline-flex rounded-full border px-2.5 py-0.5 font-semibold",
                          badgeToneClasses(isOpen ? "warning" : "success"),
                        ].join(" ")}
                      >
                        {isOpen ? "Terbuka" : "Selesai"}
                      </span>
                    </div>
                    <p className="type-caption text-[var(--secondary)]">
                      {item.merchant_name} ({item.outlet_name}) ·{" "}
                      {describeTransactionKind(item.transaction_kind)} ·{" "}
                      {formatDateTimeId(item.created_at)}
                    </p>
                  </div>

                  <div className="tabular-nums text-[15px] font-bold text-[var(--text)]">
                    {item.spent > 0 ? `−${item.spent} ` : ""}
                    {item.earned > 0 || item.spent === 0
                      ? `+${item.earned}`
                      : ""}
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <p className="type-caption font-semibold text-[var(--secondary)]">
                    Alasan koreksi pemilik
                  </p>
                  <p className="text-[15px] leading-[22px] text-[var(--text)]">
                    {item.reason}
                  </p>
                </div>

                {item.resolution ? (
                  <div className="flex flex-col gap-1 rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-4">
                    <span className="type-caption font-semibold text-[var(--secondary)]">
                      Catatan keputusan
                      {item.resolved_at
                        ? ` (${formatDateTimeId(item.resolved_at)})`
                        : ""}
                    </span>
                    <p className="text-[15px] leading-[22px] text-[var(--text)]">
                      {item.resolution}
                    </p>
                  </div>
                ) : null}

                {isOpen ? (
                  isResolving ? (
                    <form
                      noValidate
                      onSubmit={(event) => void handleResolveSubmit(event, item)}
                      className="flex flex-col gap-4 rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-4"
                    >
                      <Field
                        id={`resolve-note-${item.id}`}
                        label="Catatan keputusan"
                        placeholder="Contoh: Disepakati dengan pemilik untuk mempertahankan transaksi."
                        value={resolutionText}
                        error={resolutionError}
                        onChange={(event) => {
                          setResolutionText(event.target.value);
                          if (resolutionError) setResolutionError(undefined);
                        }}
                      />

                      <div className="flex flex-wrap gap-3">
                        <Action
                          type="submit"
                          variant="primary"
                          size="compact"
                          pending={resolvePending}
                          pendingLabel="Menyimpan…"
                        >
                          <CheckCircleIcon
                            size={18}
                            weight="regular"
                            aria-hidden="true"
                          />
                          <span>Selesaikan kasus</span>
                        </Action>

                        <Action
                          variant="secondary"
                          size="compact"
                          disabled={resolvePending}
                          onClick={() => setResolvingId(null)}
                        >
                          <span>Batal</span>
                        </Action>
                      </div>
                    </form>
                  ) : (
                    <div className="flex justify-end">
                      <Action
                        variant="primary"
                        size="compact"
                        onClick={() => {
                          setResolvingId(item.id);
                          setResolutionText("");
                          setResolutionError(undefined);
                        }}
                      >
                        <CheckCircleIcon
                          size={18}
                          weight="regular"
                          aria-hidden="true"
                        />
                        <span>Selesaikan kasus</span>
                      </Action>
                    </div>
                  )
                ) : null}
              </article>
            );
          })}

          {nextCursor ? (
            <div className="flex justify-center pt-2">
              <Action
                variant="secondary"
                pending={loadingMore}
                pendingLabel="Memuat…"
                onClick={() => {
                  setLoadingMore(true);
                  void fetchCases(stateFilter, nextCursor);
                }}
              >
                <span>Muat lebih banyak</span>
              </Action>
            </div>
          ) : null}
        </div>
      </AsyncRegion>
    </div>
  );
}
