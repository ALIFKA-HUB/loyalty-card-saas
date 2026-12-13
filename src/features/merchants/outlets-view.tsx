"use client";

import {
  EnvelopeSimpleIcon,
  PencilSimpleIcon,
  PlusIcon,
  StorefrontIcon,
  UserCircleIcon,
  UserMinusIcon,
  UsersIcon,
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
import {
  ALLOWED_TIMEZONES,
  formatDateId,
  formatDateTimeId,
  formatRupiah,
  formatTimezoneLabel,
} from "@/shared/client/format";
import {
  badgeToneClasses,
  describeInvitationState,
  describeMerchantState,
  describeOutletState,
  describeSubscriptionState,
  type IssuedInvitation,
  type MerchantDetail,
  type MerchantListItem,
  type OutletSummary,
  type StaffMember,
} from "@/shared/client/onboarding-types";
import { Action } from "@/shared/ui/action";
import { AsyncRegion } from "@/shared/ui/async-region";
import { CopyInviteBanner } from "@/shared/ui/copy-invite-banner";
import { Field } from "@/shared/ui/field";
import { SelectField } from "@/shared/ui/select-field";
import { StatusBanner } from "@/shared/ui/status-banner";

export type OwnerAccessStatus = "unauthenticated" | "forbidden" | "authorized";

export interface OutletsViewProps {
  accessStatus: OwnerAccessStatus;
  userEmail: string | null;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function OutletsView({
  accessStatus,
  userEmail,
}: OutletsViewProps): ReactElement {
  const headingRef = useRef<HTMLHeadingElement>(null);

  const [loadState, setLoadState] = useState<
    "loading" | "empty" | "error" | "full"
  >(accessStatus === "authorized" ? "loading" : "empty");
  const [loadError, setLoadError] = useState<string>("");

  const [ownerMerchants, setOwnerMerchants] = useState<MerchantListItem[]>([]);
  const [selectedMerchantId, setSelectedMerchantId] = useState<string>("");
  const [merchantDetail, setMerchantDetail] = useState<MerchantDetail | null>(
    null,
  );

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerWarning, setBannerWarning] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [issuedInvite, setIssuedInvite] = useState<{
    recipient: string;
    inviteUrl: string;
    expiresAt: string;
  } | null>(null);

  // Formulir tambah outlet
  const [showAddOutlet, setShowAddOutlet] = useState(false);
  const [newOutletName, setNewOutletName] = useState("");
  const [newOutletTimezone, setNewOutletTimezone] =
    useState<string>("Asia/Jakarta");
  const [newOutletError, setNewOutletError] = useState<string | undefined>();
  const [addOutletPending, setAddOutletPending] = useState(false);
  const addOutletKeyRef = useRef<string>("");

  // Formulir ubah nama outlet
  const [editingOutletId, setEditingOutletId] = useState<string | null>(null);
  const [editOutletName, setEditOutletName] = useState("");
  const [editOutletError, setEditOutletError] = useState<string | undefined>();
  const [editOutletPending, setEditOutletPending] = useState(false);

  // Formulir undang kasir
  const [showInviteForm, setShowInviteForm] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteOutletId, setInviteOutletId] = useState("");
  const [inviteEmailError, setInviteEmailError] = useState<string | undefined>();
  const [inviteOutletError, setInviteOutletError] = useState<
    string | undefined
  >();
  const [invitePending, setInvitePending] = useState(false);
  const inviteKeyRef = useRef<string>("");

  // Konfirmasi cabut akses kasir
  const [revokingCashier, setRevokingCashier] = useState<{
    staff: StaffMember;
    outletName: string;
  } | null>(null);
  const [revokePending, setRevokePending] = useState(false);

  const fetchMerchantDetail = useCallback(async (merchantId: string) => {
    const detailRes = await requestJson<MerchantDetail>(
      `/api/v1/merchants/${encodeURIComponent(merchantId)}`,
    );

    if (!detailRes.ok) {
      setLoadError(detailRes.message);
      setLoadState("error");
      return;
    }

    setMerchantDetail(detailRes.data);
    setInviteOutletId((prev) => {
      if (prev && detailRes.data.outlets.some((o) => o.id === prev)) {
        return prev;
      }
      return detailRes.data.outlets[0]?.id ?? "";
    });
    setLoadState("full");
  }, []);

  const loadMerchantDetail = useCallback(
    async (merchantId: string) => {
      setLoadState("loading");
      setLoadError("");
      await fetchMerchantDetail(merchantId);
    },
    [fetchMerchantDetail],
  );

  const fetchInitialMerchants = useCallback(async () => {
    const listRes = await requestJson<MerchantListItem[]>("/api/v1/merchants");
    if (!listRes.ok) {
      setLoadError(listRes.message);
      setLoadState("error");
      return;
    }

    const owned = listRes.data.filter((item) => item.role === "owner");
    setOwnerMerchants(owned);

    const firstMerchant = owned[0];
    if (!firstMerchant) {
      setMerchantDetail(null);
      setLoadState("empty");
      return;
    }

    setSelectedMerchantId(firstMerchant.id);
    await fetchMerchantDetail(firstMerchant.id);
  }, [fetchMerchantDetail]);

  const loadInitialMerchants = useCallback(async () => {
    setLoadState("loading");
    setLoadError("");
    await fetchInitialMerchants();
  }, [fetchInitialMerchants]);

  useEffect(() => {
    headingRef.current?.focus();
    if (accessStatus !== "authorized") {
      return;
    }
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void fetchInitialMerchants();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [accessStatus, fetchInitialMerchants]);

  function openAddOutletForm(): void {
    setShowAddOutlet(true);
    setBannerError(null);
    setBannerWarning(null);
    window.setTimeout(
      () => document.getElementById("new-outlet-name")?.focus(),
      0,
    );
  }

  function openInviteFormForOutlet(outletId?: string): void {
    setShowInviteForm(true);
    setBannerError(null);
    setBannerWarning(null);
    setInviteEmailError(undefined);
    setInviteOutletError(undefined);
    if (outletId) {
      setInviteOutletId(outletId);
    } else if (!inviteOutletId && merchantDetail?.outlets[0]) {
      setInviteOutletId(merchantDetail.outlets[0].id);
    }
    window.setTimeout(
      () => document.getElementById("invite-cashier-email")?.focus(),
      0,
    );
  }

  async function handleAddOutlet(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (!merchantDetail || addOutletPending) {
      return;
    }

    const trimmedName = newOutletName.trim();
    setNewOutletError(undefined);
    setBannerError(null);
    setBannerWarning(null);
    setBannerSuccess(null);

    if (trimmedName.length < 2) {
      setNewOutletError("Nama outlet minimal 2 karakter.");
      return;
    }

    if (!addOutletKeyRef.current) {
      addOutletKeyRef.current = createIdempotencyKey();
    }

    setAddOutletPending(true);
    const res = await requestJson<OutletSummary>(
      `/api/v1/merchants/${encodeURIComponent(merchantDetail.id)}/outlets`,
      {
        method: "POST",
        body: {
          name: trimmedName,
          timezone: newOutletTimezone,
        },
        idempotencyKey: addOutletKeyRef.current,
      },
    );
    setAddOutletPending(false);

    if (!res.ok) {
      if (res.fields?.name) {
        setNewOutletError(res.fields.name);
      } else {
        setBannerError(res.message);
      }
      if (!res.retryable) {
        addOutletKeyRef.current = "";
      }
      return;
    }

    addOutletKeyRef.current = "";
    setNewOutletName("");
    setShowAddOutlet(false);
    setBannerSuccess(
      `Outlet "${res.data.name}" ditambahkan. Menunggu pengaturan langganan dari admin platform.`,
    );
    await loadMerchantDetail(merchantDetail.id);
  }

  async function handleSaveOutletName(
    event: FormEvent<HTMLFormElement>,
    outlet: OutletSummary,
  ): Promise<void> {
    event.preventDefault();
    if (!merchantDetail || editOutletPending) {
      return;
    }

    const trimmedName = editOutletName.trim();
    setEditOutletError(undefined);
    setBannerError(null);
    setBannerWarning(null);
    setBannerSuccess(null);

    if (trimmedName.length < 2) {
      setEditOutletError("Nama outlet minimal 2 karakter.");
      return;
    }

    setEditOutletPending(true);
    const res = await requestJson<OutletSummary>(
      `/api/v1/merchants/${encodeURIComponent(merchantDetail.id)}/outlets/${encodeURIComponent(outlet.id)}`,
      {
        method: "PATCH",
        body: {
          name: trimmedName,
          version: outlet.version,
        },
        idempotencyKey: createIdempotencyKey(),
      },
    );
    setEditOutletPending(false);

    if (!res.ok) {
      if (res.code === "STALE_VERSION") {
        setBannerError(
          "Data outlet telah berubah. Daftar diperbarui, silakan ulangi perubahan nama.",
        );
        setEditingOutletId(null);
        await loadMerchantDetail(merchantDetail.id);
        return;
      }
      if (res.fields?.name) {
        setEditOutletError(res.fields.name);
      } else {
        setBannerError(res.message);
      }
      return;
    }

    setEditingOutletId(null);
    setEditOutletName("");
    setBannerSuccess(`Nama outlet diperbarui menjadi "${res.data.name}".`);
    await loadMerchantDetail(merchantDetail.id);
  }

  async function handleInviteCashier(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (!merchantDetail || invitePending) {
      return;
    }

    const normalizedEmail = inviteEmail.trim().toLowerCase();
    setInviteEmailError(undefined);
    setInviteOutletError(undefined);
    setBannerError(null);
    setBannerWarning(null);
    setBannerSuccess(null);

    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      setInviteEmailError("Masukkan alamat email kasir yang valid.");
      return;
    }
    if (!inviteOutletId) {
      setInviteOutletError("Pilih outlet tugas untuk kasir.");
      return;
    }

    if (!inviteKeyRef.current) {
      inviteKeyRef.current = createIdempotencyKey();
    }

    setInvitePending(true);
    const res = await requestJson<IssuedInvitation>(
      `/api/v1/merchants/${encodeURIComponent(merchantDetail.id)}/invitations`,
      {
        method: "POST",
        body: {
          email: normalizedEmail,
          outlet_id: inviteOutletId,
        },
        idempotencyKey: inviteKeyRef.current,
      },
    );
    setInvitePending(false);

    if (!res.ok) {
      if (res.fields?.email) {
        setInviteEmailError(res.fields.email);
      } else if (res.fields?.outlet_id) {
        setInviteOutletError(res.fields.outlet_id);
      } else {
        setBannerError(res.message);
      }
      if (!res.retryable) {
        inviteKeyRef.current = "";
      }
      return;
    }

    inviteKeyRef.current = "";
    const outletName =
      merchantDetail.outlets.find((o) => o.id === inviteOutletId)?.name ??
      "outlet terpilih";
    if (res.data.invite_url) {
      setIssuedInvite({
        recipient: `${normalizedEmail} (${outletName})`,
        inviteUrl: res.data.invite_url,
        expiresAt: res.data.expires_at,
      });
      setInviteEmail("");
      setShowInviteForm(false);
    } else {
      setIssuedInvite(null);
      setBannerWarning(
        `Undangan kasir untuk ${normalizedEmail} di outlet ${outletName} sudah tercatat sebelumnya, namun tautan sekali tampil tidak dapat ditampilkan ulang. Kirim ulang undangan baru untuk membuat tautan pengganti.`,
      );
    }
    await loadMerchantDetail(merchantDetail.id);
  }

  async function handleConfirmRevoke(): Promise<void> {
    if (!merchantDetail || !revokingCashier || revokePending) {
      return;
    }

    setBannerError(null);
    setBannerWarning(null);
    setBannerSuccess(null);
    setRevokePending(true);

    const res = await requestJson<StaffMember>(
      `/api/v1/merchants/${encodeURIComponent(merchantDetail.id)}/staff/${encodeURIComponent(revokingCashier.staff.id)}`,
      {
        method: "PATCH",
        body: {
          active: false,
          version: revokingCashier.staff.version,
        },
        idempotencyKey: createIdempotencyKey(),
      },
    );

    setRevokePending(false);

    if (!res.ok) {
      if (res.code === "STALE_VERSION") {
        setBannerError(
          "Status kasir telah berubah di sesi lain. Daftar diperbarui.",
        );
      } else {
        setBannerError(res.message);
      }
      setRevokingCashier(null);
      await loadMerchantDetail(merchantDetail.id);
      return;
    }

    const cashierName = revokingCashier.staff.email ?? "Kasir";
    const outletName = revokingCashier.outletName;
    setRevokingCashier(null);
    setBannerSuccess(
      `Akses kasir ${cashierName} di outlet ${outletName} telah dicabut.`,
    );
    await loadMerchantDetail(merchantDetail.id);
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
            Outlet dan staf
          </h1>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            Masuk sebagai pemilik kedai untuk mengelola outlet, memantau status
            langganan, serta mengundang atau mencabut akses kasir.
          </p>
        </div>

        <div className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6">
          <Action asChild fullWidth>
            <Link href="/account?next=/owner/outlets" prefetch={false}>
              <UserCircleIcon size={20} weight="regular" aria-hidden="true" />
              <span>Masuk ke akun pemilik</span>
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
            Outlet dan staf
          </h1>
          <p className="type-caption text-[var(--secondary)]">
            Masuk sebagai {userEmail ?? "akun terverifikasi"}.
          </p>
        </div>

        <AsyncRegion
          status="empty"
          emptyTitle="Akses khusus pemilik kedai"
          emptyDescription="Akun ini belum terdaftar sebagai pemilik kedai aktif. Jika Anda menerima tautan undangan pemilik, buka tautan undangan tersebut."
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

  const merchantBadge = merchantDetail
    ? describeMerchantState(merchantDetail.state)
    : null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="type-screen-title text-[var(--text)]"
            >
              Outlet dan staf
            </h1>
            {merchantDetail && merchantBadge ? (
              <span
                className={[
                  "type-caption inline-flex items-center rounded-full border px-3 py-0.5 font-semibold",
                  badgeToneClasses(merchantBadge.tone),
                ].join(" ")}
              >
                {merchantBadge.label}
              </span>
            ) : null}
          </div>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            {merchantDetail
              ? `${merchantDetail.name} (${merchantDetail.slug}) — kelola cabang, status langganan, dan akses kasir.`
              : "Kelola outlet kedai, status langganan, dan daftar kasir aktif."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Action
            variant="secondary"
            size="compact"
            onClick={() => openAddOutletForm()}
            disabled={!merchantDetail}
          >
            <PlusIcon size={18} weight="regular" aria-hidden="true" />
            <span>Tambah outlet</span>
          </Action>

          <Action
            variant="primary"
            size="compact"
            onClick={() => openInviteFormForOutlet()}
            disabled={!merchantDetail || merchantDetail.outlets.length === 0}
            disabledReason={
              merchantDetail && merchantDetail.outlets.length === 0
                ? "Tambahkan outlet terlebih dahulu."
                : undefined
            }
          >
            <EnvelopeSimpleIcon
              size={18}
              weight="regular"
              aria-hidden="true"
            />
            <span>Undang kasir</span>
          </Action>
        </div>
      </div>

      {ownerMerchants.length > 1 ? (
        <div className="max-w-[360px]">
          <SelectField
            id="owner-merchant-select"
            label="Pilih merek kedai"
            value={selectedMerchantId}
            options={ownerMerchants.map((m) => ({
              value: m.id,
              label: `${m.name} (${m.slug})`,
            }))}
            onChange={(event) => {
              const nextId = event.target.value;
              setSelectedMerchantId(nextId);
              setIssuedInvite(null);
              setRevokingCashier(null);
              void loadMerchantDetail(nextId);
            }}
          />
        </div>
      ) : null}

      {bannerError ? <StatusBanner tone="error" message={bannerError} /> : null}
      {bannerWarning ? (
        <StatusBanner tone="warning" message={bannerWarning} />
      ) : null}
      {bannerSuccess ? (
        <StatusBanner tone="success" message={bannerSuccess} />
      ) : null}

      {issuedInvite ? (
        <CopyInviteBanner
          title="Tautan undangan kasir siap dikirim"
          recipientLabel={issuedInvite.recipient}
          inviteUrl={issuedInvite.inviteUrl}
          expiresAt={issuedInvite.expiresAt}
          onDismiss={() => setIssuedInvite(null)}
        />
      ) : null}

      {showAddOutlet && merchantDetail ? (
        <section
          aria-labelledby="add-outlet-heading"
          className="rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 sm:p-6"
        >
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2
              id="add-outlet-heading"
              className="type-section-title text-[var(--text)]"
            >
              Tambah outlet baru
            </h2>
            <Action
              variant="ghost"
              size="compact"
              onClick={() => setShowAddOutlet(false)}
            >
              <span>Tutup</span>
            </Action>
          </div>

          <form
            noValidate
            onSubmit={(event) => void handleAddOutlet(event)}
            className="grid grid-cols-1 gap-4 lg:grid-cols-12"
          >
            <div className="lg:col-span-5">
              <Field
                id="new-outlet-name"
                label="Nama outlet"
                placeholder="Contoh: Kemang"
                value={newOutletName}
                error={newOutletError}
                onChange={(event) => {
                  setNewOutletName(event.target.value);
                  if (newOutletError) {
                    setNewOutletError(undefined);
                  }
                }}
              />
            </div>

            <div className="lg:col-span-4">
              <SelectField
                id="new-outlet-timezone"
                label="Zona waktu operasional"
                value={newOutletTimezone}
                options={ALLOWED_TIMEZONES}
                hint="Menentukan tanggal tutup buku dan laporan harian outlet."
                onChange={(event) => setNewOutletTimezone(event.target.value)}
              />
            </div>

            <div className="flex items-start lg:col-span-3 lg:pt-8">
              <Action
                type="submit"
                variant="primary"
                fullWidth
                pending={addOutletPending}
                pendingLabel="Menyimpan…"
              >
                <StorefrontIcon
                  size={20}
                  weight="regular"
                  aria-hidden="true"
                />
                <span>Simpan outlet</span>
              </Action>
            </div>
          </form>
        </section>
      ) : null}

      {showInviteForm && merchantDetail && merchantDetail.outlets.length > 0 ? (
        <section
          aria-labelledby="invite-cashier-heading"
          className="rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 sm:p-6"
        >
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2
              id="invite-cashier-heading"
              className="type-section-title text-[var(--text)]"
            >
              Undang kasir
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
            onSubmit={(event) => void handleInviteCashier(event)}
            className="grid grid-cols-1 gap-4 lg:grid-cols-12"
          >
            <div className="lg:col-span-5">
              <Field
                id="invite-cashier-email"
                label="Alamat email kasir"
                type="email"
                inputMode="email"
                placeholder="kasir@contoh.id"
                value={inviteEmail}
                error={inviteEmailError}
                onChange={(event) => {
                  setInviteEmail(event.target.value);
                  if (inviteEmailError) {
                    setInviteEmailError(undefined);
                  }
                }}
              />
            </div>

            <div className="lg:col-span-4">
              <SelectField
                id="invite-cashier-outlet"
                label="Outlet tugas"
                value={inviteOutletId}
                options={merchantDetail.outlets.map((o) => ({
                  value: o.id,
                  label: o.name,
                }))}
                error={inviteOutletError}
                onChange={(event) => {
                  setInviteOutletId(event.target.value);
                  if (inviteOutletError) {
                    setInviteOutletError(undefined);
                  }
                }}
              />
            </div>

            <div className="flex items-start lg:col-span-3 lg:pt-8">
              <Action
                type="submit"
                variant="primary"
                fullWidth
                pending={invitePending}
                pendingLabel="Membuat tautan…"
              >
                <EnvelopeSimpleIcon
                  size={20}
                  weight="regular"
                  aria-hidden="true"
                />
                <span>Buat tautan undangan</span>
              </Action>
            </div>
          </form>
        </section>
      ) : null}

      <AsyncRegion
        status={loadState}
        loadingLabel="Memuat daftar outlet dan kasir"
        errorMessage={loadError}
        errorAction={
          <Action
            variant="secondary"
            size="compact"
            onClick={() => void loadInitialMerchants()}
          >
            <span>Muat ulang</span>
          </Action>
        }
        emptyTitle="Belum ada merek kedai terdaftar"
        emptyDescription="Akun Anda belum terhubung sebagai pemilik kedai."
      >
        {merchantDetail ? (
          merchantDetail.outlets.length === 0 ? (
            <AsyncRegion
              status="empty"
              emptyTitle="Belum ada outlet"
              emptyDescription="Tambahkan outlet pertama kedai Anda untuk mulai mengundang kasir."
              emptyAction={
                <Action
                  variant="primary"
                  size="compact"
                  onClick={() => openAddOutletForm()}
                >
                  <PlusIcon size={18} weight="regular" aria-hidden="true" />
                  <span>Tambah outlet</span>
                </Action>
              }
            />
          ) : (
            <div className="flex flex-col gap-6">
              {merchantDetail.outlets.map((outlet) => {
                const outletBadge = describeOutletState(outlet.state);
                const subBadge = describeSubscriptionState(outlet.subscription);
                const outletCashiers = merchantDetail.staff.filter(
                  (member) =>
                    member.outlet_id === outlet.id && member.role === "cashier",
                );
                const pendingInvites = merchantDetail.invitations.filter(
                  (inv) =>
                    inv.outlet_id === outlet.id &&
                    inv.role === "cashier" &&
                    !inv.accepted_by &&
                    !inv.revoked_at,
                );
                const isEditing = editingOutletId === outlet.id;

                return (
                  <section
                    key={outlet.id}
                    aria-labelledby={`outlet-title-${outlet.id}`}
                    className="flex flex-col gap-5 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 sm:p-6"
                  >
                    <div className="flex flex-col gap-4 border-b border-[var(--divider)] pb-4 lg:flex-row lg:items-start lg:justify-between">
                      <div className="flex flex-col gap-2">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <h2
                            id={`outlet-title-${outlet.id}`}
                            className="type-section-title text-[var(--text)]"
                          >
                            {outlet.name}
                          </h2>
                          <span
                            className={[
                              "type-caption inline-flex items-center rounded-full border px-2.5 py-0.5 font-semibold",
                              badgeToneClasses(outletBadge.tone),
                            ].join(" ")}
                          >
                            {outletBadge.label}
                          </span>
                          <span className="type-caption rounded-full border border-[var(--divider)] bg-[var(--canvas)] px-2.5 py-0.5 text-[var(--secondary)]">
                            {formatTimezoneLabel(outlet.timezone)} ·{" "}
                            {outlet.timezone}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[14px] leading-[20px]">
                          <span className="font-semibold text-[var(--secondary)]">
                            Langganan:
                          </span>
                          <span
                            className={[
                              "type-caption inline-flex items-center rounded-full border px-2.5 py-0.5 font-semibold",
                              badgeToneClasses(subBadge.tone),
                            ].join(" ")}
                          >
                            {subBadge.label}
                          </span>
                          {outlet.subscription ? (
                            <>
                              <span className="tabular-nums font-bold text-[var(--text)]">
                                {formatRupiah(outlet.subscription.monthly_idr)}
                                /bulan
                              </span>
                              <span className="text-[var(--secondary)]">
                                {outlet.subscription.paid_until
                                  ? `Aktif s.d. ${formatDateId(outlet.subscription.paid_until, outlet.timezone)}`
                                  : `Uji coba s.d. ${formatDateId(outlet.subscription.trial_ends_at, outlet.timezone)}`}
                              </span>
                            </>
                          ) : (
                            <span className="text-[var(--secondary)]">
                              Menunggu admin mengatur tarif dan masa uji coba.
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Action
                          variant="secondary"
                          size="compact"
                          onClick={() => {
                            if (isEditing) {
                              setEditingOutletId(null);
                            } else {
                              setEditingOutletId(outlet.id);
                              setEditOutletName(outlet.name);
                              setEditOutletError(undefined);
                            }
                          }}
                        >
                          <PencilSimpleIcon
                            size={18}
                            weight="regular"
                            aria-hidden="true"
                          />
                          <span>{isEditing ? "Batal ubah" : "Ubah nama"}</span>
                        </Action>

                        <Action
                          variant="secondary"
                          size="compact"
                          onClick={() => openInviteFormForOutlet(outlet.id)}
                        >
                          <EnvelopeSimpleIcon
                            size={18}
                            weight="regular"
                            aria-hidden="true"
                          />
                          <span>Undang kasir</span>
                        </Action>
                      </div>
                    </div>

                    {isEditing ? (
                      <form
                        noValidate
                        onSubmit={(event) =>
                          void handleSaveOutletName(event, outlet)
                        }
                        className="flex flex-col gap-3 rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-4 sm:flex-row sm:items-end"
                      >
                        <div className="flex-1">
                          <Field
                            id={`edit-outlet-${outlet.id}`}
                            label="Nama outlet baru"
                            value={editOutletName}
                            error={editOutletError}
                            onChange={(event) => {
                              setEditOutletName(event.target.value);
                              if (editOutletError) {
                                setEditOutletError(undefined);
                              }
                            }}
                          />
                        </div>
                        <Action
                          type="submit"
                          variant="primary"
                          size="compact"
                          pending={editOutletPending}
                          pendingLabel="Menyimpan…"
                        >
                          <span>Simpan nama</span>
                        </Action>
                      </form>
                    ) : null}

                    <div className="flex flex-col gap-3">
                      <div className="flex items-center gap-2">
                        <UsersIcon
                          size={20}
                          weight="regular"
                          aria-hidden="true"
                          className="text-[var(--secondary)]"
                        />
                        <h3 className="text-[16px] leading-[24px] font-bold text-[var(--text)]">
                          Daftar kasir ({outletCashiers.length})
                        </h3>
                      </div>

                      {outletCashiers.length === 0 ? (
                        <div className="flex flex-col items-start justify-between gap-3 rounded-[14px] border border-dashed border-[var(--divider)] bg-[var(--canvas)] p-4 sm:flex-row sm:items-center">
                          <div className="flex flex-col gap-0.5">
                            <p className="text-[15px] leading-[22px] font-semibold text-[var(--text)]">
                              Belum ada kasir di outlet {outlet.name}
                            </p>
                            <p className="type-caption text-[var(--secondary)]">
                              Undang kasir agar dapat memindai QR dan mencatat
                              transaksi kedai.
                            </p>
                          </div>
                          <Action
                            variant="primary"
                            size="compact"
                            onClick={() => openInviteFormForOutlet(outlet.id)}
                          >
                            <EnvelopeSimpleIcon
                              size={18}
                              weight="regular"
                              aria-hidden="true"
                            />
                            <span>Undang kasir</span>
                          </Action>
                        </div>
                      ) : (
                        <ul className="flex flex-col gap-2.5">
                          {outletCashiers.map((cashier) => {
                            const isConfirming =
                              revokingCashier?.staff.id === cashier.id;
                            const cashierLabel =
                              cashier.email ?? `Kasir (${cashier.user_id.slice(0, 8)})`;

                            return (
                              <li
                                key={cashier.id}
                                className="flex flex-col gap-3 rounded-[14px] border border-[var(--divider)] bg-[var(--canvas)] p-4"
                              >
                                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                  <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                                    <p className="truncate text-[15px] leading-[22px] font-bold text-[var(--text)]">
                                      {cashierLabel}
                                    </p>
                                    <span
                                      className={[
                                        "type-caption inline-flex items-center rounded-full border px-2.5 py-0.5 font-semibold",
                                        badgeToneClasses(
                                          cashier.active ? "success" : "danger",
                                        ),
                                      ].join(" ")}
                                    >
                                      {cashier.active
                                        ? "Aktif"
                                        : "Akses dicabut"}
                                    </span>
                                  </div>

                                  {cashier.active ? (
                                    <Action
                                      variant="danger"
                                      size="compact"
                                      onClick={() =>
                                        setRevokingCashier({
                                          staff: cashier,
                                          outletName: outlet.name,
                                        })
                                      }
                                    >
                                      <UserMinusIcon
                                        size={18}
                                        weight="regular"
                                        aria-hidden="true"
                                      />
                                      <span>Cabut akses</span>
                                    </Action>
                                  ) : null}
                                </div>

                                {isConfirming ? (
                                  <div
                                    role="alertdialog"
                                    aria-labelledby={`revoke-title-${cashier.id}`}
                                    className="flex flex-col gap-3 rounded-[12px] border border-[var(--danger)] bg-[var(--surface)] p-4"
                                  >
                                    <p
                                      id={`revoke-title-${cashier.id}`}
                                      className="text-[15px] leading-[22px] font-bold text-[var(--text)]"
                                    >
                                      Cabut akses kasir {cashierLabel} di outlet{" "}
                                      {outlet.name}?
                                    </p>
                                    <p className="type-caption text-[var(--secondary)]">
                                      Pencabutan berlaku segera. Kasir tidak
                                      dapat lagi mengakses layar kasir atau
                                      mencatat transaksi di outlet {outlet.name}.
                                    </p>
                                    <div className="flex flex-wrap gap-2.5">
                                      <Action
                                        variant="danger"
                                        size="compact"
                                        pending={revokePending}
                                        pendingLabel="Mencabut…"
                                        onClick={() =>
                                          void handleConfirmRevoke()
                                        }
                                      >
                                        <span>Konfirmasi cabut akses</span>
                                      </Action>
                                      <Action
                                        variant="secondary"
                                        size="compact"
                                        disabled={revokePending}
                                        onClick={() => setRevokingCashier(null)}
                                      >
                                        <span>Batal</span>
                                      </Action>
                                    </div>
                                  </div>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      )}

                      {pendingInvites.length > 0 ? (
                        <div className="flex flex-col gap-2 pt-1">
                          <p className="type-caption font-semibold text-[var(--secondary)]">
                            Undangan kasir tertunda
                          </p>
                          <ul className="flex flex-col gap-2">
                            {pendingInvites.map((inv) => {
                              const invBadge = describeInvitationState(inv);
                              return (
                                <li
                                  key={inv.id}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[var(--divider)] bg-[var(--surface)] px-3.5 py-2.5 text-[14px]"
                                >
                                  <span className="break-all font-medium text-[var(--text)]">
                                    {inv.email_normalized}
                                  </span>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span
                                      className={[
                                        "type-caption inline-flex items-center rounded-full border px-2.5 py-0.5 font-semibold",
                                        badgeToneClasses(invBadge.tone),
                                      ].join(" ")}
                                    >
                                      {invBadge.label}
                                    </span>
                                    <span className="type-caption text-[var(--secondary)]">
                                      Kedaluwarsa{" "}
                                      {formatDateTimeId(
                                        inv.expires_at,
                                        outlet.timezone,
                                      )}
                                    </span>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ) : null}
                    </div>
                  </section>
                );
              })}
            </div>
          )
        ) : null}
      </AsyncRegion>
    </div>
  );
}
