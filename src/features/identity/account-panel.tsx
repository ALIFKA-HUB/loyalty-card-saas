"use client";

import {
  ArrowLeftIcon,
  CheckCircleIcon,
  EnvelopeSimpleIcon,
  GoogleLogoIcon,
  ShieldCheckIcon,
  SignOutIcon,
  UserIcon,
  WalletIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
} from "react";
import {
  createIdempotencyKey,
  requestJson,
} from "@/shared/client/api";
import type {
  MergeIntentCreated,
  WalletResponse,
} from "@/shared/client/wallet-types";
import {
  createSupabaseBrowserClient,
  createSupabaseMergeTargetBrowserClient,
} from "@/shared/supabase/browser";
import { Action } from "@/shared/ui/action";
import { Field } from "@/shared/ui/field";

export interface AccountPanelProps {
  initialAuthenticated: boolean;
  initialGuest: boolean;
  initialVerified: boolean;
  initialEmail: string | null;
  safeNext: string;
  callbackError: boolean;
}

const OTP_COOLDOWN_SECONDS = 60;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function mapAuthErrorToIndonesian(
  message: string | undefined,
  fallback: string,
): string {
  const normalized = (message ?? "").toLowerCase();
  if (
    normalized.includes("expired") ||
    normalized.includes("invalid") ||
    normalized.includes("otp") ||
    normalized.includes("token")
  ) {
    return "Kode verifikasi salah atau sudah kedaluwarsa. Periksa kode atau kirim ulang.";
  }
  if (
    normalized.includes("rate limit") ||
    normalized.includes("too many") ||
    normalized.includes("after") ||
    normalized.includes("security purposes")
  ) {
    return "Permintaan terlalu sering. Tunggu beberapa saat sebelum mencoba lagi.";
  }
  if (normalized.includes("provider") || normalized.includes("oauth")) {
    return "Masuk dengan Google sedang tidak tersedia. Silakan gunakan kode OTP email.";
  }
  if (normalized.includes("anonymous")) {
    return "Sesi tamu sementara tidak tersedia saat ini. Silakan masuk dengan email.";
  }
  return fallback;
}

export function AccountPanel({
  initialAuthenticated,
  initialGuest,
  initialVerified,
  initialEmail,
  safeNext,
  callbackError,
}: AccountPanelProps): ReactElement {
  const router = useRouter();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const mergeTargetSupabase = useMemo(
    () => createSupabaseMergeTargetBrowserClient(),
    [],
  );
  const mergeIntentIdRef = useRef<string | null>(null);
  const [guestCardCount, setGuestCardCount] = useState<number | null>(
    initialGuest ? null : 0,
  );

  const [emailInput, setEmailInput] = useState("");
  const [otpInput, setOtpInput] = useState("");
  const [emailFieldError, setEmailFieldError] = useState<string | undefined>();
  const [otpFieldError, setOtpFieldError] = useState<string | undefined>();

  const [alertMessage, setAlertMessage] = useState<string | null>(
    callbackError
      ? "Proses masuk gagal atau tautan sudah kedaluwarsa. Silakan coba masuk kembali."
      : null,
  );
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [oauthPending, setOauthPending] = useState(false);
  const [sendOtpPending, setSendOtpPending] = useState(false);
  const [verifyOtpPending, setVerifyOtpPending] = useState(false);
  const [guestPending, setGuestPending] = useState(false);
  const [signOutPending, setSignOutPending] = useState(false);

  const [otpSentOnce, setOtpSentOnce] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  useEffect(() => {
    headingRef.current?.focus();
  }, [initialVerified]);

  useEffect(() => {
    if (!initialGuest) {
      return;
    }
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) {
        return;
      }
      void requestJson<WalletResponse>("/api/v1/wallet").then((res) => {
        if (!cancelled && res.ok) {
          setGuestCardCount(
            res.data.cards.length + res.data.archived.length,
          );
        }
      });
    });
    return () => {
      cancelled = true;
    };
  }, [initialGuest]);

  useEffect(() => {
    if (cooldownSeconds <= 0) {
      return;
    }

    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [cooldownSeconds]);

  const anyAuthBusy =
    oauthPending ||
    sendOtpPending ||
    verifyOtpPending ||
    guestPending ||
    signOutPending;

  async function resolveGuestMergeIntent(): Promise<
    | { shouldMerge: false }
    | { shouldMerge: true; intentId: string }
    | { shouldMerge: true; error: string }
  > {
    if (!initialGuest) {
      return { shouldMerge: false };
    }

    let cardCount = guestCardCount;
    if (cardCount === null) {
      const walletRes = await requestJson<WalletResponse>("/api/v1/wallet");
      if (walletRes.ok) {
        cardCount =
          walletRes.data.cards.length + walletRes.data.archived.length;
        setGuestCardCount(cardCount);
      } else {
        cardCount = 0;
      }
    }

    if (cardCount <= 0) {
      return { shouldMerge: false };
    }

    if (mergeIntentIdRef.current) {
      return { shouldMerge: true, intentId: mergeIntentIdRef.current };
    }

    const intentRes = await requestJson<MergeIntentCreated>(
      "/api/v1/wallet/merge-intents",
      {
        method: "POST",
        body: {},
        idempotencyKey: createIdempotencyKey(),
      },
    );

    if (!intentRes.ok) {
      return { shouldMerge: true, error: intentRes.message };
    }

    mergeIntentIdRef.current = intentRes.data.id;
    return { shouldMerge: true, intentId: intentRes.data.id };
  }

  async function handleGoogleSignIn(): Promise<void> {
    if (anyAuthBusy) {
      return;
    }
    setAlertMessage(null);
    setStatusMessage(null);
    setOauthPending(true);

    try {
      const mergeResolution = await resolveGuestMergeIntent();
      if (mergeResolution.shouldMerge && "error" in mergeResolution) {
        setAlertMessage(mergeResolution.error);
        setOauthPending(false);
        return;
      }

      if (mergeResolution.shouldMerge) {
        const mergeNext = `/account/merge?intent=${encodeURIComponent(mergeResolution.intentId)}`;
        const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(mergeNext)}&merge_intent=${encodeURIComponent(mergeResolution.intentId)}`;
        const { error } = await mergeTargetSupabase.auth.signInWithOAuth({
          provider: "google",
          options: { redirectTo },
        });

        if (error) {
          setAlertMessage(
            mapAuthErrorToIndonesian(
              error.message,
              "Gagal memulai login Google. Silakan coba lagi atau gunakan kode email.",
            ),
          );
          setOauthPending(false);
        }
        return;
      }

      const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`;
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo },
      });

      if (error) {
        setAlertMessage(
          mapAuthErrorToIndonesian(
            error.message,
            "Gagal memulai login Google. Silakan coba lagi atau gunakan kode email.",
          ),
        );
        setOauthPending(false);
      }
    } catch {
      setAlertMessage(
        "Gagal menghubungi layanan login Google. Periksa koneksi Anda dan coba lagi.",
      );
      setOauthPending(false);
    }
  }

  async function handleSendOtp(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (anyAuthBusy || cooldownSeconds > 0) {
      return;
    }

    const normalizedEmail = emailInput.trim().toLowerCase();
    setEmailFieldError(undefined);
    setAlertMessage(null);
    setStatusMessage(null);

    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      setEmailFieldError("Masukkan alamat email yang valid.");
      return;
    }

    setSendOtpPending(true);
    try {
      const authClient =
        initialGuest && (guestCardCount ?? 0) > 0
          ? mergeTargetSupabase
          : supabase;
      const { error } = await authClient.auth.signInWithOtp({
        email: normalizedEmail,
        options: {
          shouldCreateUser: true,
        },
      });

      if (error) {
        setAlertMessage(
          mapAuthErrorToIndonesian(
            error.message,
            "Gagal mengirim kode verifikasi. Periksa alamat email lalu coba lagi.",
          ),
        );
        return;
      }

      setEmailInput(normalizedEmail);
      setOtpSentOnce(true);
      setCooldownSeconds(OTP_COOLDOWN_SECONDS);
      setStatusMessage(
        `Kode 6 digit telah dikirim ke ${normalizedEmail}. Periksa kotak masuk atau folder spam.`,
      );
    } catch {
      setAlertMessage(
        "Tidak dapat mengirim kode saat ini. Periksa koneksi internet Anda dan coba lagi.",
      );
    } finally {
      setSendOtpPending(false);
    }
  }

  async function handleVerifyOtp(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (anyAuthBusy) {
      return;
    }

    const normalizedEmail = emailInput.trim().toLowerCase();
    const cleanedOtp = otpInput.replace(/\s+/g, "");

    setEmailFieldError(undefined);
    setOtpFieldError(undefined);
    setAlertMessage(null);
    setStatusMessage(null);

    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      setEmailFieldError("Masukkan alamat email yang menerima kode.");
      return;
    }

    if (!/^\d{6}$/.test(cleanedOtp)) {
      setOtpFieldError("Masukkan 6 digit angka kode verifikasi dari email.");
      return;
    }

    setVerifyOtpPending(true);
    try {
      const mergeResolution = await resolveGuestMergeIntent();
      if (mergeResolution.shouldMerge && "error" in mergeResolution) {
        setAlertMessage(mergeResolution.error);
        return;
      }

      const authClient = mergeResolution.shouldMerge
        ? mergeTargetSupabase
        : supabase;

      const { error } = await authClient.auth.verifyOtp({
        email: normalizedEmail,
        token: cleanedOtp,
        type: "email",
      });

      if (error) {
        setOtpFieldError(
          mapAuthErrorToIndonesian(
            error.message,
            "Kode verifikasi salah atau sudah kedaluwarsa. Periksa kode atau kirim ulang.",
          ),
        );
        return;
      }

      if (mergeResolution.shouldMerge) {
        setStatusMessage(
          "Akun terverifikasi. Memuat pratinjau penggabungan kartu…",
        );
        router.push(
          `/account/merge?intent=${encodeURIComponent(mergeResolution.intentId)}`,
        );
        return;
      }

      setStatusMessage("Akun berhasil diverifikasi.");
      if (safeNext !== "/account") {
        router.push(safeNext);
      }
      router.refresh();
    } catch {
      setAlertMessage(
        "Gagal memverifikasi kode. Periksa koneksi internet Anda dan coba lagi.",
      );
    } finally {
      setVerifyOtpPending(false);
    }
  }

  async function handleGuestSignIn(): Promise<void> {
    if (anyAuthBusy) {
      return;
    }
    setAlertMessage(null);
    setStatusMessage(null);
    setGuestPending(true);

    try {
      const { error } = await supabase.auth.signInAnonymously();
      if (error) {
        setAlertMessage(
          mapAuthErrorToIndonesian(
            error.message,
            "Gagal membuat sesi tamu. Silakan masuk dengan Google atau email.",
          ),
        );
        return;
      }

      setStatusMessage("Sesi tamu aktif di browser ini.");
      if (safeNext !== "/account") {
        router.push(safeNext);
      }
      router.refresh();
    } catch {
      setAlertMessage(
        "Tidak dapat membuat sesi tamu saat ini. Coba lagi beberapa saat.",
      );
    } finally {
      setGuestPending(false);
    }
  }

  async function handleSignOut(): Promise<void> {
    if (anyAuthBusy) {
      return;
    }
    setAlertMessage(null);
    setStatusMessage(null);
    setSignOutPending(true);

    try {
      const { error } = await supabase.auth.signOut();
      if (error) {
        setAlertMessage("Gagal keluar dari akun. Silakan coba lagi.");
        return;
      }
      router.refresh();
    } catch {
      setAlertMessage("Gagal keluar dari akun. Periksa koneksi Anda.");
    } finally {
      setSignOutPending(false);
    }
  }

  return (
    <div className="min-h-dvh bg-[var(--canvas)] text-[var(--text)]">
      <main className="mx-auto flex w-full max-w-[480px] flex-col gap-6 px-4 pt-6 pb-10 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/wallet"
            prefetch={false}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] pr-2 text-[15px] font-semibold text-[var(--secondary)] hover:text-[var(--text)]"
          >
            <ArrowLeftIcon size={20} weight="regular" aria-hidden="true" />
            <span>Kembali ke dompet</span>
          </Link>

          {initialGuest ? (
            <span className="type-caption inline-flex items-center gap-1.5 rounded-full border border-[var(--divider)] bg-[var(--surface)] px-3 py-1 text-[var(--secondary)]">
              <UserIcon size={16} weight="regular" aria-hidden="true" />
              <span>Mode tamu aktif</span>
            </span>
          ) : null}
        </div>

        {alertMessage ? (
          <section
            role="alert"
            className="flex items-start gap-2.5 rounded-[14px] border border-[var(--danger)] bg-[var(--surface)] p-4 text-[var(--danger)]"
          >
            <WarningCircleIcon
              size={22}
              weight="regular"
              aria-hidden="true"
              className="mt-0.5 shrink-0"
            />
            <p className="text-[15px] leading-[22px] font-semibold">
              {alertMessage}
            </p>
          </section>
        ) : null}

        {statusMessage ? (
          <section
            aria-live="polite"
            className="flex items-start gap-2.5 rounded-[14px] border border-[var(--success)] bg-[var(--surface)] p-4 text-[var(--success)]"
          >
            <CheckCircleIcon
              size={22}
              weight="regular"
              aria-hidden="true"
              className="mt-0.5 shrink-0"
            />
            <p className="text-[15px] leading-[22px] font-semibold">
              {statusMessage}
            </p>
          </section>
        ) : null}

        {initialVerified ? (
          <section className="flex flex-col gap-6">
            <div className="flex flex-col gap-2">
              <h1
                ref={headingRef}
                tabIndex={-1}
                className="type-screen-title text-[var(--text)]"
              >
                Akun dompet
              </h1>
              <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
                Semua kartu loyalty Anda tersimpan aman pada akun ini dan dapat
                dipakai untuk menukar hadiah.
              </p>
            </div>

            <div className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5">
              <div className="flex items-center justify-between gap-3">
                <span className="type-caption text-[var(--secondary)]">
                  Status akun
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--canvas)] px-3 py-1 text-[14px] font-bold text-[var(--success)]">
                  <CheckCircleIcon
                    size={18}
                    weight="regular"
                    aria-hidden="true"
                  />
                  <span>Terverifikasi</span>
                </span>
              </div>

              <div className="flex flex-col gap-1 border-t border-[var(--divider)] pt-4">
                <span className="type-caption text-[var(--secondary)]">
                  Alamat email
                </span>
                <p className="break-all text-[16px] leading-[24px] font-bold text-[var(--text)]">
                  {initialEmail ?? "Email terverifikasi"}
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-3">
              <Action asChild fullWidth>
                <Link href="/wallet" prefetch={false}>
                  <WalletIcon size={20} weight="regular" aria-hidden="true" />
                  <span>Buka dompet</span>
                </Link>
              </Action>

              <Action
                variant="danger"
                fullWidth
                pending={signOutPending}
                pendingLabel="Keluar…"
                disabled={anyAuthBusy && !signOutPending}
                onClick={() => void handleSignOut()}
              >
                <SignOutIcon size={20} weight="regular" aria-hidden="true" />
                <span>Keluar</span>
              </Action>
            </div>
          </section>
        ) : (
          <section className="flex flex-col gap-6">
            <div className="flex flex-col gap-2">
              <h1
                ref={headingRef}
                tabIndex={-1}
                className="type-screen-title text-[var(--text)]"
              >
                Simpan dompet
              </h1>
              <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
                Masuk untuk menyimpan kartu antar perangkat dan membuka
                penukaran hadiah di kasir.
              </p>
            </div>

            <div className="flex items-start gap-3 rounded-[16px] border border-[var(--divider)] bg-[var(--surface)] p-4">
              <ShieldCheckIcon
                size={22}
                weight="regular"
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-[var(--primary)]"
              />
              <p className="type-caption text-[var(--secondary)]">
                {initialGuest && (guestCardCount ?? 0) > 0
                  ? `Dompet tamu ini menyimpan ${guestCardCount} kartu. Setelah masuk, Anda dapat meninjau saldo gabungan sebelum menyetujui pemindahan.`
                  : "Kartu tamu hanya terikat pada browser ini. Jika data browser dihapus atau HP berganti, saldo tamu bisa hilang permanen."}
              </p>
            </div>

            <Action
              variant="primary"
              fullWidth
              pending={oauthPending}
              pendingLabel="Menghubungkan…"
              disabled={anyAuthBusy && !oauthPending}
              onClick={() => void handleGoogleSignIn()}
            >
              <GoogleLogoIcon size={20} weight="regular" aria-hidden="true" />
              <span>Masuk dengan Google</span>
            </Action>

            <div
              role="separator"
              aria-label="atau masuk dengan email"
              className="flex items-center gap-3"
            >
              <span className="h-px flex-1 bg-[var(--divider)]" />
              <span className="type-caption text-[var(--secondary)]">atau</span>
              <span className="h-px flex-1 bg-[var(--divider)]" />
            </div>

            <div className="flex flex-col gap-6 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5">
              <form
                noValidate
                onSubmit={(event) => void handleSendOtp(event)}
                className="flex flex-col gap-4"
              >
                <Field
                  id="account-email"
                  label="Alamat email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="nama@contoh.id"
                  value={emailInput}
                  error={emailFieldError}
                  onChange={(event) => {
                    setEmailInput(event.target.value);
                    if (emailFieldError) {
                      setEmailFieldError(undefined);
                    }
                  }}
                />

                <Action
                  type="submit"
                  variant="secondary"
                  fullWidth
                  pending={sendOtpPending}
                  pendingLabel="Mengirim…"
                  disabled={
                    cooldownSeconds > 0 || (anyAuthBusy && !sendOtpPending)
                  }
                  disabledReason={
                    cooldownSeconds > 0
                      ? `Tunggu ${cooldownSeconds} detik untuk mengirim ulang kode.`
                      : undefined
                  }
                >
                  <EnvelopeSimpleIcon
                    size={20}
                    weight="regular"
                    aria-hidden="true"
                  />
                  <span>
                    {otpSentOnce ? "Kirim ulang kode" : "Kirim kode"}
                  </span>
                </Action>
              </form>

              <form
                noValidate
                onSubmit={(event) => void handleVerifyOtp(event)}
                className="flex flex-col gap-4 border-t border-[var(--divider)] pt-5"
              >
                <Field
                  id="account-otp"
                  label="Masukkan kode"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="123456"
                  hint="Masukkan 6 digit kode yang dikirim ke email Anda."
                  value={otpInput}
                  error={otpFieldError}
                  className="tabular-nums tracking-[0.18em]"
                  onChange={(event) => {
                    setOtpInput(event.target.value);
                    if (otpFieldError) {
                      setOtpFieldError(undefined);
                    }
                  }}
                />

                <Action
                  type="submit"
                  variant="primary"
                  fullWidth
                  pending={verifyOtpPending}
                  pendingLabel="Memverifikasi…"
                  disabled={anyAuthBusy && !verifyOtpPending}
                >
                  <span>Verifikasi</span>
                </Action>
              </form>
            </div>

            {!initialAuthenticated ? (
              <div className="flex flex-col gap-2">
                <Action
                  variant="ghost"
                  fullWidth
                  pending={guestPending}
                  pendingLabel="Menyiapkan…"
                  disabled={anyAuthBusy && !guestPending}
                  onClick={() => void handleGuestSignIn()}
                >
                  <UserIcon size={20} weight="regular" aria-hidden="true" />
                  <span>Lanjutkan sebagai tamu</span>
                </Action>
              </div>
            ) : null}
          </section>
        )}
      </main>
    </div>
  );
}
