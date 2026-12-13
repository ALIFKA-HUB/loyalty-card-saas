"use client";

import {
  CameraIcon,
  CameraSlashIcon,
  KeyboardIcon,
  StorefrontIcon,
  UserCircleIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import type { IScannerControls } from "@zxing/browser";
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
import { requestJson } from "@/shared/client/api";
import type {
  CashierOutletOption,
  ClaimedScan,
} from "@/shared/client/checkout-types";
import { Action } from "@/shared/ui/action";
import { AsyncRegion } from "@/shared/ui/async-region";
import { Field } from "@/shared/ui/field";
import { SelectField } from "@/shared/ui/select-field";
import { StatusBanner } from "@/shared/ui/status-banner";

export type CashierAccessStatus = "unauthenticated" | "empty" | "authorized";

export interface CashierScannerViewProps {
  accessStatus: CashierAccessStatus;
  userEmail: string | null;
  outlets: CashierOutletOption[];
  initialOutletId?: string | null;
}

type CameraState =
  | "idle"
  | "starting"
  | "scanning"
  | "denied"
  | "unavailable"
  | "error";

const BACKUP_INPUT_ID = "cashier-backup-code-input";

export function CashierScannerView({
  accessStatus,
  userEmail,
  outlets,
  initialOutletId,
}: CashierScannerViewProps): ReactElement {
  const router = useRouter();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountedRef = useRef<boolean>(true);
  const claimingRef = useRef<boolean>(false);
  const cameraSessionRef = useRef<number>(0);

  const [selectedOutletId, setSelectedOutletId] = useState<string>(() => {
    if (
      initialOutletId &&
      outlets.some((item) => item.id === initialOutletId)
    ) {
      return initialOutletId;
    }
    return outlets[0]?.id ?? "";
  });

  const [cameraState, setCameraState] = useState<CameraState>("idle");
  const [showBackupInput, setShowBackupInput] = useState<boolean>(false);
  const [backupCode, setBackupCode] = useState<string>("");
  const [backupFieldError, setBackupFieldError] = useState<string | undefined>(
    undefined,
  );
  const [claimError, setClaimError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const focusBackupInput = useCallback(() => {
    window.requestAnimationFrame(() => {
      const input = document.getElementById(
        BACKUP_INPUT_ID,
      ) as HTMLInputElement | null;
      input?.focus();
    });
  }, []);

  const stopCamera = useCallback(() => {
    cameraSessionRef.current += 1;

    if (controlsRef.current) {
      try {
        controlsRef.current.stop();
      } catch {
        // Abaikan error saat menghentikan kontrol ZXing.
      }
      controlsRef.current = null;
    }

    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // Abaikan error saat menutup track kamera.
        }
      }
      streamRef.current = null;
    }

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    headingRef.current?.focus();

    const handlePageHide = (): void => {
      stopCamera();
      setCameraState((current) =>
        current === "scanning" || current === "starting" ? "idle" : current,
      );
    };

    const handleVisibilityChange = (): void => {
      if (document.visibilityState === "hidden") {
        stopCamera();
        setCameraState((current) =>
          current === "scanning" || current === "starting" ? "idle" : current,
        );
      }
    };

    window.addEventListener("pagehide", handlePageHide);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      mountedRef.current = false;
      window.removeEventListener("pagehide", handlePageHide);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      stopCamera();
    };
  }, [stopCamera]);

  const submitClaim = useCallback(
    async (
      payload:
        | { qr_payload: string; backup_code?: never }
        | { backup_code: string; qr_payload?: never },
    ) => {
      if (!selectedOutletId || claimingRef.current) {
        return;
      }

      claimingRef.current = true;
      setSubmitting(true);
      setClaimError(null);
      setBackupFieldError(undefined);

      try {
        const res = await requestJson<ClaimedScan>(
          "/api/v1/scan-sessions/claim",
          {
            method: "POST",
            body: {
              outlet_id: selectedOutletId,
              ...payload,
            },
          },
        );

        if (!mountedRef.current) {
          return;
        }

        if (!res.ok) {
          const retryNote =
            res.code === "RATE_LIMITED" && res.retryAfter
              ? ` Coba lagi dalam ${res.retryAfter} detik.`
              : "";
          setClaimError(`${res.message}${retryNote}`);
          if (payload.backup_code !== undefined) {
            focusBackupInput();
          }
          return;
        }

        stopCamera();
        router.push(
          `/cashier/${res.data.id}?outlet=${encodeURIComponent(selectedOutletId)}`,
        );
      } finally {
        claimingRef.current = false;
        if (mountedRef.current) {
          setSubmitting(false);
        }
      }
    },
    [focusBackupInput, router, selectedOutletId, stopCamera],
  );

  const handleStartCamera = useCallback(async () => {
    if (submitting) {
      return;
    }

    stopCamera();
    cameraSessionRef.current += 1;
    const sessionId = cameraSessionRef.current;
    setClaimError(null);
    setBackupFieldError(undefined);

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setCameraState("unavailable");
      setShowBackupInput(true);
      focusBackupInput();
      return;
    }

    setCameraState("starting");

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
        },
      });

      if (!mountedRef.current || cameraSessionRef.current !== sessionId) {
        for (const track of stream.getTracks()) {
          try {
            track.stop();
          } catch {
            // Abaikan error saat menutup track kamera.
          }
        }
        return;
      }

      streamRef.current = stream;
      const videoElement = videoRef.current;
      if (!videoElement) {
        stopCamera();
        setCameraState("error");
        setShowBackupInput(true);
        focusBackupInput();
        return;
      }

      const { BrowserQRCodeReader } = await import("@zxing/browser");
      if (!mountedRef.current || cameraSessionRef.current !== sessionId) {
        for (const track of stream.getTracks()) {
          try {
            track.stop();
          } catch {
            // Abaikan error saat menutup track kamera.
          }
        }
        streamRef.current = null;
        videoElement.srcObject = null;
        return;
      }

      const reader = new BrowserQRCodeReader();
      setCameraState("scanning");

      const controls = await reader.decodeFromStream(
        stream,
        videoElement,
        (result) => {
          if (
            !result ||
            claimingRef.current ||
            !mountedRef.current ||
            cameraSessionRef.current !== sessionId
          ) {
            return;
          }
          const decodedText = result.getText().trim();
          if (!decodedText) {
            return;
          }
          stopCamera();
          setCameraState("idle");
          void submitClaim({ qr_payload: decodedText });
        },
      );

      if (!mountedRef.current || cameraSessionRef.current !== sessionId) {
        try {
          controls.stop();
        } catch {
          // Abaikan error saat menghentikan kontrol ZXing.
        }
        for (const track of stream.getTracks()) {
          try {
            track.stop();
          } catch {
            // Abaikan error saat menutup track kamera.
          }
        }
        streamRef.current = null;
        videoElement.srcObject = null;
        return;
      }

      controlsRef.current = controls;
    } catch (error) {
      if (!mountedRef.current || cameraSessionRef.current !== sessionId) {
        return;
      }
      stopCamera();

      const errorName =
        error instanceof DOMException || error instanceof Error
          ? error.name
          : "";

      if (
        errorName === "NotAllowedError" ||
        errorName === "PermissionDeniedError"
      ) {
        setCameraState("denied");
      } else if (
        errorName === "NotFoundError" ||
        errorName === "DevicesNotFoundError" ||
        errorName === "NotReadableError" ||
        errorName === "OverconstrainedError"
      ) {
        setCameraState("unavailable");
      } else {
        setCameraState("error");
      }

      setShowBackupInput(true);
      focusBackupInput();
    }
  }, [focusBackupInput, stopCamera, submitClaim, submitting]);

  const handleStopCamera = useCallback(() => {
    stopCamera();
    setCameraState("idle");
  }, [stopCamera]);

  const handleOpenBackupCode = useCallback(() => {
    stopCamera();
    setCameraState((current) =>
      current === "scanning" || current === "starting" ? "idle" : current,
    );
    setShowBackupInput(true);
    focusBackupInput();
  }, [focusBackupInput, stopCamera]);

  const handleBackupSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const trimmed = backupCode.trim();
      if (!trimmed) {
        setBackupFieldError(
          "Masukkan kode cadangan 8 digit dari layar pelanggan.",
        );
        focusBackupInput();
        return;
      }
      void submitClaim({ backup_code: trimmed });
    },
    [backupCode, focusBackupInput, submitClaim],
  );

  if (accessStatus === "unauthenticated") {
    return (
      <div className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
        <section className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6">
          <div className="flex h-12 w-12 items-center justify-center rounded-[14px] bg-[var(--canvas)] text-[var(--text)]">
            <UserCircleIcon size={26} weight="regular" aria-hidden="true" />
          </div>
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title text-[var(--text)]"
          >
            Masuk sebagai kasir
          </h1>
          <p className="text-[16px] leading-[24px] text-[var(--secondary)]">
            Masuk dengan akun terverifikasi Anda untuk mulai memindai QR
            pelanggan di kasir.
          </p>
          <Action asChild fullWidth>
            <Link
              href={`/account?next=${encodeURIComponent("/cashier")}`}
              prefetch={false}
            >
              Masuk ke akun
            </Link>
          </Action>
        </section>
      </div>
    );
  }

  if (accessStatus === "empty" || outlets.length === 0) {
    return (
      <div className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title text-[var(--text)]"
          >
            Pemindai kasir
          </h1>
          {userEmail ? (
            <p className="type-caption text-[var(--secondary)]">
              Masuk sebagai {userEmail}
            </p>
          ) : null}
        </header>

        <AsyncRegion
          status="empty"
          emptyTitle="Belum ada akses kasir aktif"
          emptyDescription="Akun ini belum terdaftar pada outlet aktif mana pun. Minta pemilik merek mengirim undangan kasir atau aktifkan outlet terlebih dahulu."
          emptyAction={
            <div className="flex flex-wrap gap-3">
              <Action asChild variant="secondary" size="compact">
                <Link href="/owner/outlets" prefetch={false}>
                  Buka outlet pemilik
                </Link>
              </Action>
              <Action asChild variant="ghost" size="compact">
                <Link href="/account" prefetch={false}>
                  Periksa akun
                </Link>
              </Action>
            </div>
          }
        />
      </div>
    );
  }

  const activeOutlet =
    outlets.find((item) => item.id === selectedOutletId) ?? outlets[0];

  const outletOptions = outlets.map((outlet) => ({
    value: outlet.id,
    label: `${outlet.merchant_name} — ${outlet.name}`,
  }));

  const isCameraActive =
    cameraState === "starting" || cameraState === "scanning";

  return (
    <div className="mx-auto flex w-full max-w-[560px] flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="type-screen-title text-[var(--text)]"
        >
          Pindai QR pelanggan
        </h1>
        {activeOutlet ? (
          <div className="flex flex-wrap items-center gap-2 text-[15px] leading-[22px] text-[var(--secondary)]">
            <StorefrontIcon size={18} weight="regular" aria-hidden="true" />
            <span className="font-semibold text-[var(--text)]">
              {activeOutlet.merchant_name}
            </span>
            <span aria-hidden="true">·</span>
            <span>{activeOutlet.name}</span>
            {activeOutlet.state === "redemption_only" ? (
              <span className="type-caption rounded-full border border-[var(--focus)] px-2.5 py-0.5 text-[var(--text)]">
                Hanya penukaran
              </span>
            ) : null}
          </div>
        ) : null}
      </header>

      {outlets.length >= 2 ? (
        <section className="rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5">
          <SelectField
            id="cashier-outlet-select"
            label="Outlet aktif"
            options={outletOptions}
            value={selectedOutletId}
            disabled={submitting}
            onChange={(event) => {
              stopCamera();
              setCameraState("idle");
              setClaimError(null);
              setSelectedOutletId(event.target.value);
            }}
          />
        </section>
      ) : null}

      {claimError ? (
        <StatusBanner tone="error" message={claimError} />
      ) : null}

      {cameraState === "denied" ? (
        <section
          aria-live="polite"
          className="flex items-start gap-2.5 rounded-[16px] border border-[var(--focus)] bg-[var(--surface)] p-4 text-[var(--text)]"
        >
          <WarningCircleIcon
            size={22}
            weight="regular"
            aria-hidden="true"
            className="mt-0.5 shrink-0"
          />
          <p className="text-[15px] leading-[22px] font-semibold">
            Izin kamera ditolak. Buka pengaturan situs di ikon gembok browser,
            izinkan Kamera untuk situs ini, lalu muat ulang atau gunakan kode
            cadangan 8 digit di bawah.
          </p>
        </section>
      ) : null}

      {cameraState === "unavailable" ? (
        <section
          aria-live="polite"
          className="flex items-start gap-2.5 rounded-[16px] border border-[var(--focus)] bg-[var(--surface)] p-4 text-[var(--text)]"
        >
          <WarningCircleIcon
            size={22}
            weight="regular"
            aria-hidden="true"
            className="mt-0.5 shrink-0"
          />
          <p className="text-[15px] leading-[22px] font-semibold">
            Kamera tidak tersedia di perangkat ini. Gunakan kode cadangan 8
            digit dari layar pelanggan.
          </p>
        </section>
      ) : null}

      {cameraState === "error" ? (
        <StatusBanner
          tone="error"
          message="Gagal memulai kamera. Pastikan kamera tidak dipakai aplikasi lain atau gunakan kode cadangan 8 digit."
        />
      ) : null}

      <section
        aria-label="Pemindai kamera QR"
        className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5"
      >
        <div className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-[16px] border border-[var(--divider)] bg-[var(--canvas)]">
          <video
            ref={videoRef}
            muted
            playsInline
            autoPlay
            className={
              isCameraActive ? "h-full w-full object-cover" : "hidden"
            }
          />

          {isCameraActive ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
            >
              <div className="h-44 w-44 rounded-[16px] border-2 border-[var(--primary)] shadow-[0_0_0_9999px_rgba(33,31,27,0.35)]" />
            </div>
          ) : (
            <div className="flex max-w-[300px] flex-col items-center gap-2 px-4 text-center">
              {cameraState === "denied" || cameraState === "unavailable" ? (
                <CameraSlashIcon
                  size={32}
                  weight="regular"
                  aria-hidden="true"
                  className="text-[var(--secondary)]"
                />
              ) : (
                <CameraIcon
                  size={32}
                  weight="regular"
                  aria-hidden="true"
                  className="text-[var(--text)]"
                />
              )}
              <p className="text-[15px] leading-[22px] font-semibold text-[var(--text)]">
                {cameraState === "denied"
                  ? "Kamera tidak diizinkan"
                  : cameraState === "unavailable"
                    ? "Kamera tidak ditemukan"
                    : "Kamera belum aktif"}
              </p>
              <p className="type-caption text-[var(--secondary)]">
                Tekan Mulai kamera untuk memindai QR di HP pelanggan, atau
                masukkan kode 8 digit.
              </p>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {isCameraActive ? (
            <Action
              variant="secondary"
              fullWidth
              disabled={submitting}
              onClick={handleStopCamera}
            >
              <CameraSlashIcon size={20} weight="regular" aria-hidden="true" />
              <span>Hentikan kamera</span>
            </Action>
          ) : (
            <Action
              variant="primary"
              fullWidth
              pending={submitting}
              pendingLabel="Memproses…"
              onClick={() => {
                void handleStartCamera();
              }}
            >
              <CameraIcon size={20} weight="regular" aria-hidden="true" />
              <span>Mulai kamera</span>
            </Action>
          )}

          <Action
            variant="secondary"
            fullWidth
            disabled={submitting}
            onClick={handleOpenBackupCode}
          >
            <KeyboardIcon size={20} weight="regular" aria-hidden="true" />
            <span>Masukkan kode</span>
          </Action>
        </div>
      </section>

      {showBackupInput ? (
        <section
          aria-labelledby="backup-code-heading"
          className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5"
        >
          <div className="flex flex-col gap-1">
            <h2
              id="backup-code-heading"
              className="type-section-title text-[var(--text)]"
            >
              Input manual 8 digit
            </h2>
            <p className="type-caption text-[var(--secondary)]">
              Baca 8 angka di bawah QR pada layar pelanggan.
            </p>
          </div>

          <form
            onSubmit={handleBackupSubmit}
            noValidate
            className="flex flex-col gap-4"
          >
            <Field
              id={BACKUP_INPUT_ID}
              label="Kode cadangan 8 digit"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="Contoh: 0382 5160"
              value={backupCode}
              error={backupFieldError}
              disabled={submitting}
              onChange={(event) => {
                setBackupCode(event.target.value);
                if (backupFieldError) {
                  setBackupFieldError(undefined);
                }
              }}
            />

            <Action
              type="submit"
              variant="primary"
              fullWidth
              pending={submitting}
              pendingLabel="Mengklaim kode…"
            >
              <span>Klaim kode</span>
            </Action>
          </form>
        </section>
      ) : null}
    </div>
  );
}
