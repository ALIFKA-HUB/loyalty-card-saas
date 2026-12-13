"use client";

import {
  ArrowRightIcon,
  CheckCircleIcon,
  EnvelopeSimpleIcon,
  ShieldCheckIcon,
  StorefrontIcon,
  UserCircleIcon,
  WarningCircleIcon,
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
import type { AcceptInviteResult } from "@/shared/client/onboarding-types";
import { Action } from "@/shared/ui/action";
import { AsyncRegion } from "@/shared/ui/async-region";

export interface InviteViewProps {
  isVerified: boolean;
  userEmail: string | null;
}

type InvitePhase = "checking" | "idle" | "submitting" | "error" | "success";

interface InviteErrorState {
  status: number;
  code: string;
  message: string;
  retryable: boolean;
}

export function InviteView({
  isVerified,
  userEmail,
}: InviteViewProps): ReactElement {
  const router = useRouter();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const mountedRef = useRef(true);
  const tokenRef = useRef<string>("");
  const idempotencyKeyRef = useRef<string>("");
  const submittedTokenRef = useRef<string>("");

  const [phase, setPhase] = useState<InvitePhase>("checking");
  const [hasToken, setHasToken] = useState(false);
  const [errorState, setErrorState] = useState<InviteErrorState | null>(null);
  const [accepted, setAccepted] = useState<AcceptInviteResult | null>(null);

  const submitAcceptance = useCallback(
    async (token: string, idempotencyKey: string): Promise<void> => {
      setPhase("submitting");
      setErrorState(null);

      const res = await requestJson<AcceptInviteResult>(
        "/api/v1/merchants/invitations/accept",
        {
          method: "POST",
          body: { token },
          idempotencyKey,
        },
      );

      if (!mountedRef.current) {
        return;
      }

      if (!res.ok) {
        setErrorState({
          status: res.status,
          code: res.code,
          message: res.message,
          retryable: res.retryable,
        });
        setPhase("error");
        return;
      }

      setAccepted(res.data);
      setPhase("success");
      const destination =
        res.data.role === "owner" ? "/owner/outlets" : "/cashier";
      router.push(destination);
      router.refresh();
    },
    [router],
  );

  useEffect(() => {
    mountedRef.current = true;

    const rawHash = window.location.hash;
    if (rawHash) {
      const normalized = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash;
      const params = new URLSearchParams(normalized);
      const parsedToken = params.get("token")?.trim() ?? "";
      if (parsedToken) {
        tokenRef.current = parsedToken;
        if (!idempotencyKeyRef.current) {
          idempotencyKeyRef.current = createIdempotencyKey();
        }
      }

      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
    }

    const activeToken = tokenRef.current;
    queueMicrotask(() => {
      if (!mountedRef.current) {
        return;
      }
      if (activeToken) {
        setHasToken(true);
      }
      if (!isVerified || !activeToken) {
        setPhase("idle");
        return;
      }
      if (submittedTokenRef.current !== activeToken) {
        submittedTokenRef.current = activeToken;
        void submitAcceptance(activeToken, idempotencyKeyRef.current);
      }
    });

    return () => {
      mountedRef.current = false;
    };
  }, [isVerified, submitAcceptance]);

  useEffect(() => {
    if (phase !== "checking") {
      headingRef.current?.focus();
    }
  }, [phase]);

  function handleRetry(): void {
    const activeToken = tokenRef.current;
    if (!activeToken || phase === "submitting") {
      return;
    }
    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = createIdempotencyKey();
    }
    void submitAcceptance(activeToken, idempotencyKeyRef.current);
  }

  if (phase === "checking") {
    return (
      <div className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
        <AsyncRegion
          status="loading"
          loadingLabel="Memeriksa tautan undangan"
        />
      </div>
    );
  }

  if (!isVerified) {
    return (
      <section className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title text-[var(--text)]"
          >
            Terima undangan staf
          </h1>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            Masuk terlebih dahulu menggunakan akun Google atau OTP email yang
            sesuai dengan alamat email undangan Anda.
          </p>
        </div>

        <div className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5">
          <div className="flex items-start gap-3">
            <ShieldCheckIcon
              size={22}
              weight="regular"
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-[var(--text)]"
            />
            <div className="flex flex-col gap-1.5">
              <p className="text-[15px] leading-[22px] font-semibold text-[var(--text)]">
                {hasToken
                  ? "Tautan undangan telah dibaca dan dihapus dari bilah alamat."
                  : "Perlu verifikasi akun sebelum membuka undangan."}
              </p>
              <p className="type-caption text-[var(--secondary)]">
                Demi keamanan, token undangan tidak disimpan di browser. Setelah
                berhasil masuk di halaman akun, buka kembali tautan undangan
                asli yang Anda terima.
              </p>
            </div>
          </div>

          <Action asChild fullWidth>
            <Link href="/account?next=/invite" prefetch={false}>
              <UserCircleIcon size={20} weight="regular" aria-hidden="true" />
              <span>Masuk ke akun</span>
            </Link>
          </Action>
        </div>
      </section>
    );
  }

  if (phase === "submitting") {
    return (
      <div className="mx-auto flex w-full max-w-[560px] flex-col gap-4">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="type-screen-title text-[var(--text)]"
        >
          Memproses undangan
        </h1>
        <p className="type-caption text-[var(--secondary)]">
          Memeriksa undangan untuk {userEmail ?? "akun Anda"}…
        </p>
        <AsyncRegion
          status="loading"
          loadingLabel="Memproses penerimaan undangan staf"
        />
      </div>
    );
  }

  if (phase === "success" && accepted) {
    const isOwner = accepted.role === "owner";
    const destination = isOwner ? "/owner/outlets" : "/cashier";
    const destinationLabel = isOwner
      ? "Buka halaman outlet dan staf"
      : "Buka layar kasir";

    return (
      <section className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
        <div className="flex flex-col gap-3 rounded-[20px] border border-[var(--success)] bg-[var(--surface)] p-6">
          <div className="flex items-center gap-2.5 text-[var(--success)]">
            <CheckCircleIcon size={24} weight="regular" aria-hidden="true" />
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="type-screen-title text-[var(--text)]"
            >
              Undangan diterima
            </h1>
          </div>
          <p className="text-[16px] leading-[24px] text-[var(--text)]">
            Anda terdaftar sebagai{" "}
            <strong className="font-bold">
              {isOwner ? "pemilik kedai" : "kasir"}
            </strong>
            . Mengarahkan Anda ke halaman kerja…
          </p>
          <div className="pt-2">
            <Action asChild fullWidth>
              <Link href={destination} prefetch={false}>
                <span>{destinationLabel}</span>
                <ArrowRightIcon size={20} weight="regular" aria-hidden="true" />
              </Link>
            </Action>
          </div>
        </div>
      </section>
    );
  }

  if (phase === "error" && errorState) {
    const isExpired = errorState.code === "INVITE_EXPIRED" || errorState.status === 410;
    const isNeedsAuth =
      errorState.code === "AUTH_REQUIRED" ||
      errorState.code === "VERIFICATION_REQUIRED" ||
      errorState.status === 401;
    const isEmailMismatch =
      errorState.code === "FORBIDDEN" ||
      errorState.status === 403 ||
      errorState.message.toLowerCase().includes("email");

    return (
      <section className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="type-screen-title text-[var(--text)]"
        >
          {isExpired
            ? "Undangan kedaluwarsa"
            : isEmailMismatch
              ? "Email akun tidak cocok"
              : isNeedsAuth
                ? "Perlu masuk ke akun tetap"
                : "Undangan tidak dapat diproses"}
        </h1>

        <div
          role="alert"
          className="flex flex-col gap-4 rounded-[20px] border border-[var(--danger)] bg-[var(--surface)] p-6"
        >
          <div className="flex items-start gap-2.5 text-[var(--danger)]">
            <WarningCircleIcon
              size={22}
              weight="regular"
              aria-hidden="true"
              className="mt-0.5 shrink-0"
            />
            <p className="text-[16px] leading-[24px] font-semibold">
              {errorState.message}
            </p>
          </div>

          {isExpired ? (
            <p className="type-caption text-[var(--secondary)]">
              Minta admin platform (untuk undangan pemilik) atau pemilik kedai
              (untuk undangan kasir) menerbitkan ulang tautan undangan baru.
            </p>
          ) : isEmailMismatch ? (
            <p className="type-caption text-[var(--secondary)]">
              Anda sedang masuk sebagai{" "}
              <strong className="font-semibold text-[var(--text)]">
                {userEmail ?? "akun lain"}
              </strong>
              . Keluar lalu masuk menggunakan email yang diundang, kemudian buka
              kembali tautan undangan asli.
            </p>
          ) : null}

          <div className="flex flex-wrap gap-3 pt-1">
            {errorState.retryable || errorState.code === "STATUS_UNKNOWN" ? (
              <Action variant="primary" onClick={handleRetry}>
                <span>Coba lagi</span>
              </Action>
            ) : null}

            {isNeedsAuth || isEmailMismatch ? (
              <Action asChild variant="primary">
                <Link href="/account?next=/invite" prefetch={false}>
                  <EnvelopeSimpleIcon
                    size={20}
                    weight="regular"
                    aria-hidden="true"
                  />
                  <span>{isEmailMismatch ? "Ganti akun" : "Masuk ke akun"}</span>
                </Link>
              </Action>
            ) : null}

            <Action asChild variant="secondary">
              <Link href="/wallet" prefetch={false}>
                <span>Kembali ke dompet</span>
              </Link>
            </Action>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="type-screen-title text-[var(--text)]"
        >
          Terima undangan staf
        </h1>
        <p className="type-caption text-[var(--secondary)]">
          Masuk sebagai {userEmail ?? "akun terverifikasi"}.
        </p>
      </div>

      <AsyncRegion
        status="empty"
        emptyTitle="Belum ada token undangan"
        emptyDescription="Buka kembali tautan undangan asli (#token=...) yang dikirimkan oleh admin platform atau pemilik kedai untuk menerima akses."
        emptyAction={
          <div className="flex flex-wrap gap-3">
            <Action asChild variant="primary" size="compact">
              <Link href="/owner/outlets" prefetch={false}>
                <StorefrontIcon
                  size={18}
                  weight="regular"
                  aria-hidden="true"
                />
                <span>Halaman pemilik</span>
              </Link>
            </Action>
            <Action asChild variant="secondary" size="compact">
              <Link href="/account?next=/invite" prefetch={false}>
                <span>Periksa akun</span>
              </Link>
            </Action>
          </div>
        }
      />
    </section>
  );
}
