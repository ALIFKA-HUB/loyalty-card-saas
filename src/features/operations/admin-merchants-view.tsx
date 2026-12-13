"use client";

import {
  ArrowClockwiseIcon,
  ArrowRightIcon,
  EnvelopeSimpleIcon,
  PlusIcon,
  StorefrontIcon,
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
import { createIdempotencyKey, requestJson } from "@/shared/client/api";
import { formatDateId, formatDateTimeId } from "@/shared/client/format";
import {
  formatPercentId,
  type AdminPilotCohort,
} from "@/shared/client/reports-types";
import {
  badgeToneClasses,
  describeInvitationState,
  describeMerchantState,
  describeOutletState,
  type AdminMerchantItem,
  type CreateMerchantResult,
  type IssuedInvitation,
} from "@/shared/client/onboarding-types";
import { Action } from "@/shared/ui/action";
import { AsyncRegion } from "@/shared/ui/async-region";
import { CopyInviteBanner } from "@/shared/ui/copy-invite-banner";
import { Field } from "@/shared/ui/field";
import { SelectField } from "@/shared/ui/select-field";
import { StatusBanner } from "@/shared/ui/status-banner";

export type AdminAccessStatus = "unauthenticated" | "forbidden" | "authorized";

export interface AdminMerchantsViewProps {
  accessStatus: AdminAccessStatus;
  userEmail: string | null;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const STATE_FILTER_OPTIONS = [
  { value: "", label: "Semua status merek" },
  { value: "draft", label: "Draf" },
  { value: "active", label: "Aktif" },
  { value: "closing", label: "Menutup" },
  { value: "archived", label: "Diarsipkan" },
] as const;

function slugifyName(rawName: string): string {
  return rawName
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export function AdminMerchantsView({
  accessStatus,
  userEmail,
}: AdminMerchantsViewProps): ReactElement {
  const headingRef = useRef<HTMLHeadingElement>(null);

  const [loadState, setLoadState] = useState<
    "loading" | "empty" | "error" | "full"
  >(accessStatus === "authorized" ? "loading" : "empty");
  const [loadError, setLoadError] = useState("");
  const [merchants, setMerchants] = useState<AdminMerchantItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [stateFilter, setStateFilter] = useState("");

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerWarning, setBannerWarning] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [issuedInvite, setIssuedInvite] = useState<{
    title: string;
    recipient: string;
    inviteUrl: string;
    expiresAt: string;
  } | null>(null);

  // Formulir undang pemilik
  const [showInviteForm, setShowInviteForm] = useState(false);
  const [merchantName, setMerchantName] = useState("");
  const [merchantSlug, setMerchantSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [ownerEmail, setOwnerEmail] = useState("");
  const [nameError, setNameError] = useState<string | undefined>();
  const [slugError, setSlugError] = useState<string | undefined>();
  const [emailError, setEmailError] = useState<string | undefined>();
  const [createPending, setCreatePending] = useState(false);
  const createKeyRef = useRef<string>("");

  const [reissuingId, setReissuingId] = useState<string | null>(null);

  // ponytail: ringkasan kelompok pilot agregat langsung di A1 tanpa komponen terpisah
  const [pilotCohortNum, setPilotCohortNum] = useState(1);
  const [pilotState, setPilotState] = useState<"loading" | "error" | "full">(
    accessStatus === "authorized" ? "loading" : "full",
  );
  const [pilotError, setPilotError] = useState("");
  const [pilotData, setPilotData] = useState<AdminPilotCohort | null>(null);

  const fetchPilotCohort = useCallback(async (cohort: number) => {
    const res = await requestJson<AdminPilotCohort>(
      `/api/v1/admin/pilot?cohort=${encodeURIComponent(String(cohort))}`,
    );
    if (!res.ok) {
      setPilotError(res.message);
      setPilotState("error");
      return;
    }
    setPilotData(res.data);
    setPilotState("full");
  }, []);

  const fetchMerchants = useCallback(
    async (filterValue: string, cursor?: string) => {
      const query = new URLSearchParams();
      if (filterValue) {
        query.set("state", filterValue);
      }
      if (cursor) {
        query.set("cursor", cursor);
      }
      const queryString = query.toString();
      const url = queryString
        ? `/api/v1/admin/merchants?${queryString}`
        : "/api/v1/admin/merchants";

      const res = await requestJson<AdminMerchantItem[]>(url);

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
        setMerchants((prev) => [...prev, ...res.data]);
        setNextCursor(res.nextCursor ?? null);
      } else {
        setMerchants(res.data);
        setNextCursor(res.nextCursor ?? null);
        setLoadState(res.data.length === 0 ? "empty" : "full");
      }
    },
    [],
  );

  const loadMerchants = useCallback(
    async (filterValue: string, cursor?: string) => {
      if (cursor) {
        setLoadingMore(true);
      } else {
        setLoadState("loading");
        setLoadError("");
      }
      await fetchMerchants(filterValue, cursor);
    },
    [fetchMerchants],
  );

  useEffect(() => {
    headingRef.current?.focus();
    if (accessStatus !== "authorized") {
      return;
    }
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void fetchMerchants("");
        void fetchPilotCohort(1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [accessStatus, fetchMerchants, fetchPilotCohort]);

  function openInviteOwnerForm(): void {
    setShowInviteForm(true);
    setBannerError(null);
    setBannerWarning(null);
    window.setTimeout(
      () => document.getElementById("admin-merchant-name")?.focus(),
      0,
    );
  }

  async function handleCreateMerchant(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (createPending) {
      return;
    }

    const trimmedName = merchantName.trim();
    const normalizedSlug = merchantSlug.trim().toLowerCase();
    const normalizedEmail = ownerEmail.trim().toLowerCase();

    setNameError(undefined);
    setSlugError(undefined);
    setEmailError(undefined);
    setBannerError(null);
    setBannerWarning(null);
    setBannerSuccess(null);

    let hasClientError = false;
    if (trimmedName.length < 2) {
      setNameError("Nama merek minimal 2 karakter.");
      hasClientError = true;
    }
    if (!SLUG_PATTERN.test(normalizedSlug)) {
      setSlugError(
        "Slug hanya boleh huruf kecil, angka, dan tanda hubung (contoh: kopi-sela).",
      );
      hasClientError = true;
    }
    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      setEmailError("Masukkan alamat email pemilik yang valid.");
      hasClientError = true;
    }
    if (hasClientError) {
      return;
    }

    if (!createKeyRef.current) {
      createKeyRef.current = createIdempotencyKey();
    }

    setCreatePending(true);
    const res = await requestJson<CreateMerchantResult>(
      "/api/v1/admin/merchants",
      {
        method: "POST",
        body: {
          name: trimmedName,
          slug: normalizedSlug,
          owner_email: normalizedEmail,
        },
        idempotencyKey: createKeyRef.current,
      },
    );
    setCreatePending(false);

    if (!res.ok) {
      if (res.fields?.name) {
        setNameError(res.fields.name);
      }
      if (res.fields?.slug) {
        setSlugError(res.fields.slug);
      }
      if (res.fields?.owner_email) {
        setEmailError(res.fields.owner_email);
      }
      if (
        !res.fields?.name &&
        !res.fields?.slug &&
        !res.fields?.owner_email
      ) {
        setBannerError(res.message);
      }
      if (!res.retryable) {
        createKeyRef.current = "";
      }
      return;
    }

    createKeyRef.current = "";
    if (res.data.invite_url) {
      setIssuedInvite({
        title: `Undangan pemilik untuk ${trimmedName}`,
        recipient: normalizedEmail,
        inviteUrl: res.data.invite_url,
        expiresAt: res.data.expires_at,
      });
      setBannerSuccess(
        `Merek "${trimmedName}" dibuat dan undangan pemilik siap disalin.`,
      );
    } else {
      setIssuedInvite(null);
      setBannerWarning(
        `Merek "${trimmedName}" sudah tercatat sebelumnya, namun tautan undangan sekali tampil tidak dapat ditampilkan ulang. Gunakan tombol Terbitkan ulang undangan pada daftar merek di bawah untuk membuat tautan baru.`,
      );
    }
    setMerchantName("");
    setMerchantSlug("");
    setSlugTouched(false);
    setOwnerEmail("");
    setShowInviteForm(false);
    await loadMerchants(stateFilter);
  }

  async function handleReissueInvitation(
    invitationId: string,
    merchantLabel: string,
    emailLabel: string,
  ): Promise<void> {
    if (reissuingId) {
      return;
    }

    setBannerError(null);
    setBannerWarning(null);
    setBannerSuccess(null);
    setReissuingId(invitationId);

    const res = await requestJson<IssuedInvitation>(
      `/api/v1/admin/invitations/${encodeURIComponent(invitationId)}/reissue`,
      {
        method: "POST",
        body: {},
        idempotencyKey: createIdempotencyKey(),
      },
    );

    setReissuingId(null);

    if (!res.ok) {
      setBannerError(res.message);
      return;
    }

    if (res.data.invite_url) {
      setIssuedInvite({
        title: `Undangan baru diterbitkan untuk ${merchantLabel}`,
        recipient: emailLabel,
        inviteUrl: res.data.invite_url,
        expiresAt: res.data.expires_at,
      });
      setBannerSuccess(
        `Tautan undangan lama untuk ${emailLabel} dicabut dan diganti dengan tautan baru.`,
      );
    } else {
      setIssuedInvite(null);
      setBannerWarning(
        `Penerbitan ulang untuk ${emailLabel} sudah tercatat sebelumnya, namun tautan sekali tampil tidak dapat ditampilkan ulang. Tekan Terbitkan ulang undangan lagi untuk membuat tautan baru.`,
      );
    }
    await loadMerchants(stateFilter);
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
            Merek dan undangan pemilik
          </h1>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            Masuk dengan akun admin platform untuk mengundang pemilik kedai,
            memantau status merek, dan menerbitkan ulang undangan.
          </p>
        </div>

        <div className="rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6">
          <Action asChild fullWidth>
            <Link href="/account?next=/admin/merchants" prefetch={false}>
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
            Merek dan undangan pemilik
          </h1>
          <p className="type-caption text-[var(--secondary)]">
            Masuk sebagai {userEmail ?? "akun terverifikasi"}.
          </p>
        </div>

        <AsyncRegion
          status="empty"
          emptyTitle="Akses terbatas untuk admin platform"
          emptyDescription="Akun Anda tidak memiliki hak admin platform. Gunakan akun operator yang terdaftar atau kembali ke halaman kedai."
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

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-col gap-1.5">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title text-[var(--text)]"
          >
            Merek dan undangan pemilik
          </h1>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            Buat merek baru, kirim tautan undangan pemilik, dan pantau status
            aktivasi kedai.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Action
            variant="primary"
            size="compact"
            onClick={() => openInviteOwnerForm()}
          >
            <PlusIcon size={18} weight="regular" aria-hidden="true" />
            <span>Undang pemilik</span>
          </Action>

          <Action asChild variant="secondary" size="compact">
            <Link href="/admin/billing" prefetch={false}>
              <span>Kelola tagihan outlet</span>
              <ArrowRightIcon size={18} weight="regular" aria-hidden="true" />
            </Link>
          </Action>
        </div>
      </div>

      <section
        aria-labelledby="pilot-cohort-heading"
        className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 sm:p-6"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-1">
            <h2
              id="pilot-cohort-heading"
              className="type-section-title text-[var(--text)]"
            >
              Kelompok pilot (100 anggota)
            </h2>
            <p className="type-caption text-[var(--secondary)]">
              Ringkasan agregat kunjungan ulang 30 hari lintas kedai tanpa PII
              pelanggan.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Action
              variant="secondary"
              size="compact"
              disabled={pilotCohortNum <= 1 || pilotState === "loading"}
              onClick={() => {
                const next = Math.max(1, pilotCohortNum - 1);
                setPilotCohortNum(next);
                setPilotState("loading");
                void fetchPilotCohort(next);
              }}
            >
              <span>Sebelumnya</span>
            </Action>
            <span className="min-w-[96px] text-center tabular-nums text-[15px] font-bold text-[var(--text)]">
              Kelompok {pilotCohortNum}
            </span>
            <Action
              variant="secondary"
              size="compact"
              disabled={pilotState === "loading"}
              onClick={() => {
                const next = pilotCohortNum + 1;
                setPilotCohortNum(next);
                setPilotState("loading");
                void fetchPilotCohort(next);
              }}
            >
              <span>Berikutnya</span>
            </Action>
          </div>
        </div>

        <AsyncRegion
          status={pilotState}
          loadingLabel="Memuat ringkasan kelompok pilot"
          errorMessage={pilotError}
          errorAction={
            <Action
              variant="secondary"
              size="compact"
              onClick={() => {
                setPilotState("loading");
                void fetchPilotCohort(pilotCohortNum);
              }}
            >
              <span>Muat ulang</span>
            </Action>
          }
          emptyTitle="Belum ada data kelompok pilot"
        >
          {pilotData ? (
            <div className="flex flex-col gap-3">
              <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-3.5">
                  <dt className="type-caption text-[var(--secondary)]">
                    Anggota terkumpul
                  </dt>
                  <dd className="mt-1 tabular-nums text-[20px] leading-[26px] font-bold text-[var(--text)]">
                    {pilotData.size}/100
                  </dd>
                </div>
                <div className="rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-3.5">
                  <dt className="type-caption text-[var(--secondary)]">
                    Selesai diamati (30 hari)
                  </dt>
                  <dd className="mt-1 tabular-nums text-[20px] leading-[26px] font-bold text-[var(--text)]">
                    {pilotData.matured}
                  </dd>
                </div>
                <div className="rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-3.5">
                  <dt className="type-caption text-[var(--secondary)]">
                    Kembali membeli
                  </dt>
                  <dd className="mt-1 tabular-nums text-[20px] leading-[26px] font-bold text-[var(--text)]">
                    {pilotData.returned}
                  </dd>
                </div>
                <div className="rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-3.5">
                  <dt className="type-caption text-[var(--secondary)]">
                    Kunjungan ulang 30 hari
                  </dt>
                  <dd className="mt-1 tabular-nums text-[18px] leading-[24px] font-bold text-[var(--text)]">
                    {pilotData.return_rate !== null
                      ? `${formatPercentId(pilotData.return_rate)}%`
                      : pilotData.size < 100
                        ? `Menunggu (${pilotData.size}/100)`
                        : `Masih mengamati (${pilotData.matured}/100)`}
                  </dd>
                </div>
              </dl>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[14px] text-[var(--secondary)]">
                <span>
                  Siap lengkap:{" "}
                  <strong className="font-semibold text-[var(--text)]">
                    {pilotData.ready_at
                      ? formatDateId(pilotData.ready_at)
                      : "Menunggu 100 anggota terkumpul"}
                  </strong>
                </span>
                <span>Diperbarui {formatDateTimeId(pilotData.as_of)}</span>
              </div>
            </div>
          ) : null}
        </AsyncRegion>
      </section>

      {bannerError ? <StatusBanner tone="error" message={bannerError} /> : null}
      {bannerWarning ? (
        <StatusBanner tone="warning" message={bannerWarning} />
      ) : null}
      {bannerSuccess ? (
        <StatusBanner tone="success" message={bannerSuccess} />
      ) : null}

      {issuedInvite ? (
        <CopyInviteBanner
          title={issuedInvite.title}
          recipientLabel={issuedInvite.recipient}
          inviteUrl={issuedInvite.inviteUrl}
          expiresAt={issuedInvite.expiresAt}
          onDismiss={() => setIssuedInvite(null)}
        />
      ) : null}

      {showInviteForm ? (
        <section
          aria-labelledby="invite-owner-heading"
          className="rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 sm:p-6"
        >
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2
              id="invite-owner-heading"
              className="type-section-title text-[var(--text)]"
            >
              Undang pemilik merek baru
            </h2>
            <Action
              variant="ghost"
              size="compact"
              onClick={() => setShowInviteForm(false)}
            >
              <span>Tutup</span>
            </Action>
          </div>

          <form
            noValidate
            onSubmit={(event) => void handleCreateMerchant(event)}
            className="grid grid-cols-1 gap-4 lg:grid-cols-12"
          >
            <div className="lg:col-span-4">
              <Field
                id="admin-merchant-name"
                label="Nama merek"
                placeholder="Contoh: Kopi Sela"
                value={merchantName}
                error={nameError}
                onChange={(event) => {
                  const nextName = event.target.value;
                  setMerchantName(nextName);
                  if (!slugTouched) {
                    setMerchantSlug(slugifyName(nextName));
                  }
                  if (nameError) {
                    setNameError(undefined);
                  }
                }}
              />
            </div>

            <div className="lg:col-span-4">
              <Field
                id="admin-merchant-slug"
                label="Slug tautan"
                placeholder="kopi-sela"
                hint="Dipakai pada alamat /join/slug."
                value={merchantSlug}
                error={slugError}
                onChange={(event) => {
                  setSlugTouched(true);
                  setMerchantSlug(event.target.value.toLowerCase());
                  if (slugError) {
                    setSlugError(undefined);
                  }
                }}
              />
            </div>

            <div className="lg:col-span-4">
              <Field
                id="admin-owner-email"
                label="Email pemilik"
                type="email"
                inputMode="email"
                placeholder="pemilik@contoh.id"
                value={ownerEmail}
                error={emailError}
                onChange={(event) => {
                  setOwnerEmail(event.target.value);
                  if (emailError) {
                    setEmailError(undefined);
                  }
                }}
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 lg:col-span-12">
              <Action
                type="submit"
                variant="primary"
                pending={createPending}
                pendingLabel="Membuat undangan…"
              >
                <EnvelopeSimpleIcon
                  size={20}
                  weight="regular"
                  aria-hidden="true"
                />
                <span>Buat merek dan tautan undangan</span>
              </Action>
            </div>
          </form>
        </section>
      ) : null}

      <div className="max-w-[300px]">
        <SelectField
          id="admin-merchant-filter"
          label="Filter status merek"
          value={stateFilter}
          options={STATE_FILTER_OPTIONS}
          onChange={(event) => {
            const nextFilter = event.target.value;
            setStateFilter(nextFilter);
            void loadMerchants(nextFilter);
          }}
        />
      </div>

      <AsyncRegion
        status={loadState}
        loadingLabel="Memuat daftar merek pilot"
        errorMessage={loadError}
        errorAction={
          <Action
            variant="secondary"
            size="compact"
            onClick={() => void loadMerchants(stateFilter)}
          >
            <span>Muat ulang</span>
          </Action>
        }
        emptyTitle="Belum ada merek sesuai filter"
        emptyDescription="Gunakan tombol Undang pemilik untuk mendaftarkan merek kedai pertama."
        emptyAction={
          <Action
            variant="primary"
            size="compact"
            onClick={() => openInviteOwnerForm()}
          >
            <PlusIcon size={18} weight="regular" aria-hidden="true" />
            <span>Undang pemilik</span>
          </Action>
        }
      >
        <div className="flex flex-col gap-4">
          {merchants.map((merchant) => {
            const merchantBadge = describeMerchantState(merchant.state);
            const ownerInvites = merchant.invitations.filter(
              (inv) => inv.role === "owner",
            );

            return (
              <article
                key={merchant.id}
                aria-labelledby={`merchant-heading-${merchant.id}`}
                className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 sm:p-6"
              >
                <div className="flex flex-col gap-2 border-b border-[var(--divider)] pb-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2
                        id={`merchant-heading-${merchant.id}`}
                        className="type-section-title text-[var(--text)]"
                      >
                        {merchant.name}
                      </h2>
                      <span
                        className={[
                          "type-caption inline-flex items-center rounded-full border px-2.5 py-0.5 font-semibold",
                          badgeToneClasses(merchantBadge.tone),
                        ].join(" ")}
                      >
                        {merchantBadge.label}
                      </span>
                    </div>
                    <p className="type-caption text-[var(--secondary)]">
                      Slug:{" "}
                      <span className="font-mono text-[var(--text)]">
                        {merchant.slug}
                      </span>{" "}
                      · Dibuat {formatDateId(merchant.created_at)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <StorefrontIcon
                      size={18}
                      weight="regular"
                      aria-hidden="true"
                      className="text-[var(--secondary)]"
                    />
                    <span className="type-caption tabular-nums font-semibold text-[var(--text)]">
                      {merchant.outlets.length} outlet
                    </span>
                  </div>
                </div>

                {merchant.outlets.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {merchant.outlets.map((outlet) => {
                      const outletBadge = describeOutletState(outlet.state);
                      return (
                        <span
                          key={outlet.id}
                          className="type-caption inline-flex items-center gap-2 rounded-[10px] border border-[var(--divider)] bg-[var(--canvas)] px-3 py-1.5 text-[var(--text)]"
                        >
                          <span className="font-semibold">{outlet.name}</span>
                          <span
                            className={[
                              "rounded-full border px-2 py-0.5 text-[12px] font-semibold",
                              badgeToneClasses(outletBadge.tone),
                            ].join(" ")}
                          >
                            {outletBadge.label}
                          </span>
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <p className="type-caption text-[var(--secondary)]">
                    Belum ada outlet terdaftar oleh pemilik.
                  </p>
                )}

                <div className="flex flex-col gap-2">
                  <h3 className="text-[14px] leading-[20px] font-bold text-[var(--secondary)]">
                    Undangan pemilik
                  </h3>
                  {ownerInvites.length === 0 ? (
                    <p className="type-caption text-[var(--secondary)]">
                      Belum ada catatan undangan pemilik.
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {ownerInvites.map((inv) => {
                        const invBadge = describeInvitationState(inv);
                        const canReissue = !inv.accepted_by && !inv.revoked_at;
                        const isReissuing = reissuingId === inv.id;

                        return (
                          <li
                            key={inv.id}
                            className="flex flex-col gap-3 rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-3.5 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="flex flex-col gap-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="break-all text-[15px] leading-[22px] font-bold text-[var(--text)]">
                                  {inv.email_normalized}
                                </span>
                                <span
                                  className={[
                                    "type-caption inline-flex items-center rounded-full border px-2.5 py-0.5 font-semibold",
                                    badgeToneClasses(invBadge.tone),
                                  ].join(" ")}
                                >
                                  {invBadge.label}
                                </span>
                              </div>
                              <p className="type-caption text-[var(--secondary)]">
                                Berlaku s.d. {formatDateTimeId(inv.expires_at)}
                              </p>
                            </div>

                            {canReissue ? (
                              <Action
                                variant="secondary"
                                size="compact"
                                pending={isReissuing}
                                pendingLabel="Menerbitkan…"
                                disabled={Boolean(reissuingId && !isReissuing)}
                                onClick={() =>
                                  void handleReissueInvitation(
                                    inv.id,
                                    merchant.name,
                                    inv.email_normalized,
                                  )
                                }
                              >
                                <ArrowClockwiseIcon
                                  size={18}
                                  weight="regular"
                                  aria-hidden="true"
                                />
                                <span>Terbitkan ulang undangan</span>
                              </Action>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </article>
            );
          })}

          {nextCursor ? (
            <div className="flex justify-center pt-2">
              <Action
                variant="secondary"
                pending={loadingMore}
                pendingLabel="Memuat…"
                onClick={() => void loadMerchants(stateFilter, nextCursor)}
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
