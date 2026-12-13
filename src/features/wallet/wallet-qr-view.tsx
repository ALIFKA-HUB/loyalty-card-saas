"use client";

import {
  ArrowClockwiseIcon,
  ArrowLeftIcon,
  CheckCircleIcon,
  ClockCounterClockwiseIcon,
  ClockCountdownIcon,
  GiftIcon,
  ProhibitIcon,
  StorefrontIcon,
} from "@phosphor-icons/react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import {
  createIdempotencyKey,
  requestJson,
  type ApiResult,
} from "@/shared/client/api";
import type {
  ActiveCardScan,
  CancelledScan,
  IssuedScan,
  ScanPurpose,
  ScanStatus,
} from "@/shared/client/checkout-types";
import { formatDateId, formatRupiah } from "@/shared/client/format";
import {
  formatRuleSummary,
  unitLabelForMode,
} from "@/shared/client/program-types";
import type { CardDetailResponse } from "@/shared/client/wallet-types";
import { createSupabaseBrowserClient } from "@/shared/supabase/browser";
import { Action } from "@/shared/ui/action";
import { StatusBanner } from "@/shared/ui/status-banner";

export interface RedeemQrTarget {
  rewardId: string;
  rewardVersion: number;
  rewardName: string;
  rewardCost: number;
}

export interface WalletQrViewProps {
  detail: CardDetailResponse;
  initialActiveScan: ActiveCardScan | null;
  redeemTarget?: RedeemQrTarget | null;
}

type UiScanState =
  | "loading"
  | "open"
  | "claimed"
  | "expired"
  | "cancelled"
  | "committed"
  | "closing_only"
  | "archived"
  | "error";

function computeRemainingSeconds(isoDeadline: string | null): number {
  if (!isoDeadline) {
    return 0;
  }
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

function purposeHeading(
  mode: CardDetailResponse["card"]["mode"],
  purpose: ScanPurpose,
  redeemTarget: RedeemQrTarget | null,
): string {
  if (purpose === "redeem") {
    return redeemTarget
      ? `Tukar ${redeemTarget.rewardName}`
      : "Penukaran hadiah";
  }
  return mode === "points" ? "Kumpulkan poin" : "Kumpulkan stamp";
}

export function WalletQrView({
  detail,
  initialActiveScan,
  redeemTarget = null,
}: WalletQrViewProps): ReactElement {
  const router = useRouter();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const {
    card,
    rewards,
    terms,
    closing_outlet: closingOutlet,
    redeem_until: redeemUntil,
  } = detail;

  const isArchived = card.state === "archived";
  const isClosingEarnBlocked =
    card.state === "closing" && !redeemTarget && !initialActiveScan;

  const [scanId, setScanId] = useState<string | null>(
    initialActiveScan ? initialActiveScan.id : null,
  );
  const [scanState, setScanState] = useState<UiScanState>(() => {
    if (isArchived) {
      return "archived";
    }
    if (isClosingEarnBlocked) {
      return "closing_only";
    }
    if (initialActiveScan) {
      return "claimed";
    }
    return "loading";
  });
  const [purpose, setPurpose] = useState<ScanPurpose>(
    redeemTarget ? "redeem" : "earn",
  );
  const [issuedCost, setIssuedCost] = useState<number | null>(
    redeemTarget ? redeemTarget.rewardCost : null,
  );
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [backupCode, setBackupCode] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(
    initialActiveScan ? initialActiveScan.expires_at : null,
  );
  const [claimUntil, setClaimUntil] = useState<string | null>(
    initialActiveScan ? initialActiveScan.claim_until : null,
  );
  const [remainingSeconds, setRemainingSeconds] = useState<number>(() =>
    computeRemainingSeconds(
      initialActiveScan ? initialActiveScan.claim_until : null,
    ),
  );
  const [issueError, setIssueError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<boolean>(false);
  const [realtimeSubscribed, setRealtimeSubscribed] = useState<boolean>(false);

  // Single-flight promise ref agar React 19 Strict Mode double-mount tidak menerbitkan dua sesi.
  const issuingPromiseRef = useRef<Promise<ApiResult<IssuedScan>> | null>(null);
  const mountedRef = useRef<boolean>(true);
  const expiryCheckedForRef = useRef<string | null>(null);
  const pollingInFlightRef = useRef<boolean>(false);
  const initialLoadWasClaimedRef = useRef<boolean>(Boolean(initialActiveScan));
  const scanStateRef = useRef<UiScanState>(scanState);

  useEffect(() => {
    scanStateRef.current = scanState;
  }, [scanState]);

  const [syncedActiveScanId, setSyncedActiveScanId] = useState<string | null>(
    initialActiveScan?.id ?? null,
  );

  if (
    initialActiveScan &&
    initialActiveScan.id !== syncedActiveScanId &&
    (scanState === "loading" || scanState === "error")
  ) {
    setSyncedActiveScanId(initialActiveScan.id);
    setScanId(initialActiveScan.id);
    setScanState("claimed");
    setQrDataUrl(null);
    setBackupCode(null);
    setExpiresAt(initialActiveScan.expires_at);
    setClaimUntil(initialActiveScan.claim_until);
    setRemainingSeconds(computeRemainingSeconds(initialActiveScan.claim_until));
    setIssueError(null);
    setActionError(null);
  }

  useEffect(() => {
    mountedRef.current = true;
    headingRef.current?.focus();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const applyIssuedResult = useCallback(
    async (res: ApiResult<IssuedScan>, isEffectActive: () => boolean) => {
      if (!isEffectActive() || !mountedRef.current) {
        return;
      }

      if (!res.ok) {
        if (
          (res.code === "REWARD_CHANGED" || res.code === "INSUFFICIENT_BALANCE") &&
          redeemTarget
        ) {
          router.replace(
            `/wallet/${card.id}/rewards/${encodeURIComponent(redeemTarget.rewardId)}?changed=1`,
          );
          return;
        }
        if (res.status === 409 && res.code === "SCAN_BUSY") {
          setActionError(null);
          setIssueError(null);
          router.refresh();
          window.setTimeout(() => {
            if (!mountedRef.current) {
              return;
            }
            setScanState((current) => {
              if (current === "loading") {
                setIssueError(
                  "Sesi scan sedang diperiksa oleh kasir. Muat ulang atau coba beberapa saat lagi.",
                );
                return "error";
              }
              return current;
            });
          }, 2000);
          return;
        }

        const rateHint =
          res.code === "RATE_LIMITED" && res.retryAfter
            ? ` Coba lagi dalam ${res.retryAfter} detik.`
            : "";
        setIssueError(`${res.message}${rateHint}`);
        setScanState("error");
        return;
      }

      const issued = res.data;
      if (!issued.qr_payload) {
        setIssueError(
          "QR baru tidak dapat ditampilkan ulang. Ketuk Buat QR baru untuk menerbitkan kode baru.",
        );
        setScanState("error");
        return;
      }

      try {
        const dataUrl = await QRCode.toDataURL(issued.qr_payload, {
          margin: 4,
          width: 280,
          errorCorrectionLevel: "M",
          color: {
            dark: "#000000",
            light: "#FFFFFF",
          },
        });
        if (!isEffectActive() || !mountedRef.current) {
          return;
        }
        expiryCheckedForRef.current = null;
        setScanId(issued.id);
        setPurpose(issued.purpose);
        setIssuedCost(issued.cost);
        setQrDataUrl(dataUrl);
        setBackupCode(issued.backup_code);
        setExpiresAt(issued.expires_at);
        setClaimUntil(null);
        setRemainingSeconds(computeRemainingSeconds(issued.expires_at));
        setIssueError(null);
        setActionError(null);
        setScanState("open");
      } catch {
        if (!isEffectActive() || !mountedRef.current) {
          return;
        }
        setIssueError("Gagal menyiapkan gambar QR. Silakan coba lagi.");
        setScanState("error");
      }
    },
    [card.id, redeemTarget, router],
  );

  // Terbitkan sesi awal saat mount (tanpa memanggil dua kali di Strict Mode atau sesudah committed).
  useEffect(() => {
    if (
      isArchived ||
      isClosingEarnBlocked ||
      initialLoadWasClaimedRef.current ||
      scanStateRef.current !== "loading"
    ) {
      return;
    }

    let effectActive = true;

    if (!issuingPromiseRef.current) {
      const idempotencyKey = createIdempotencyKey();
      const body = redeemTarget
        ? {
            membership_id: card.id,
            purpose: "redeem" as const,
            reward_id: redeemTarget.rewardId,
            reward_version: redeemTarget.rewardVersion,
          }
        : {
            membership_id: card.id,
            purpose: "earn" as const,
          };
      issuingPromiseRef.current = requestJson<IssuedScan>(
        "/api/v1/scan-sessions",
        {
          method: "POST",
          idempotencyKey,
          body,
        },
      );
    }

    void issuingPromiseRef.current.then((res) =>
      applyIssuedResult(res, () => effectActive),
    );

    return () => {
      effectActive = false;
    };
  }, [
    applyIssuedResult,
    card.id,
    isArchived,
    isClosingEarnBlocked,
    redeemTarget,
  ]);

  const handleIssueNewQr = useCallback(async () => {
    if (isArchived || isClosingEarnBlocked) {
      return;
    }
    setScanState("loading");
    setQrDataUrl(null);
    setBackupCode(null);
    setIssueError(null);
    setActionError(null);
    setScanId(null);
    setClaimUntil(null);
    setExpiresAt(null);
    expiryCheckedForRef.current = null;

    const body = redeemTarget
      ? {
          membership_id: card.id,
          purpose: "redeem" as const,
          reward_id: redeemTarget.rewardId,
          reward_version: redeemTarget.rewardVersion,
        }
      : {
          membership_id: card.id,
          purpose: "earn" as const,
        };

    const promise = requestJson<IssuedScan>("/api/v1/scan-sessions", {
      method: "POST",
      idempotencyKey: createIdempotencyKey(),
      body,
    });
    issuingPromiseRef.current = promise;
    const res = await promise;
    await applyIssuedResult(res, () => true);
  }, [
    applyIssuedResult,
    card.id,
    isArchived,
    isClosingEarnBlocked,
    redeemTarget,
  ]);

  const refreshScanStatus = useCallback(async () => {
    if (!scanId || pollingInFlightRef.current) {
      return;
    }
    pollingInFlightRef.current = true;
    try {
      const res = await requestJson<ScanStatus>(
        `/api/v1/scan-sessions/${scanId}`,
      );
      if (!mountedRef.current || !res.ok) {
        return;
      }

      const status = res.data;
      if (status.state === "open") {
        setExpiresAt(status.expires_at);
        return;
      }

      // Untuk state selain open, selalu hapus QR dan kode cadangan dari state klien.
      setQrDataUrl(null);
      setBackupCode(null);
      setExpiresAt(status.expires_at);
      setClaimUntil(status.claim_until);

      if (status.state === "claimed") {
        setScanState("claimed");
        setRemainingSeconds(computeRemainingSeconds(status.claim_until));
      } else if (status.state === "expired") {
        setScanState("expired");
        setRemainingSeconds(0);
      } else if (status.state === "cancelled") {
        setScanState("cancelled");
        setRemainingSeconds(0);
      } else if (status.state === "committed") {
        setScanState("committed");
        setRemainingSeconds(0);
        router.push(`/wallet/${card.id}/result/${scanId}`);
        router.refresh();
      }
    } finally {
      pollingInFlightRef.current = false;
    }
  }, [card.id, router, scanId]);

  const isScanLive = Boolean(
    scanId && (scanState === "open" || scanState === "claimed"),
  );

  // Langganan Realtime privat scan:<id> (tetap tersambung saat transisi open -> claimed).
  useEffect(() => {
    if (!isScanLive || !scanId) {
      return;
    }

    let effectActive = true;
    const supabase = createSupabaseBrowserClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;

    async function subscribeChannel(): Promise<void> {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const accessToken = sessionData.session?.access_token;
        if (accessToken) {
          await supabase.realtime.setAuth(accessToken);
        } else {
          await supabase.realtime.setAuth();
        }
        if (!effectActive) {
          return;
        }

        channel = supabase
          .channel(`scan:${scanId}`, {
            config: { private: true },
          })
          .on("broadcast", { event: "scan_status" }, () => {
            if (effectActive) {
              void refreshScanStatus();
            }
          })
          .subscribe((status) => {
            if (!effectActive) {
              return;
            }
            if (status === "SUBSCRIBED") {
              setRealtimeSubscribed(true);
            } else if (
              status === "CHANNEL_ERROR" ||
              status === "TIMED_OUT" ||
              status === "CLOSED"
            ) {
              setRealtimeSubscribed(false);
            }
          });
      } catch {
        if (effectActive) {
          setRealtimeSubscribed(false);
        }
      }
    }

    void subscribeChannel();

    return () => {
      effectActive = false;
      setRealtimeSubscribed(false);
      if (channel) {
        void supabase.removeChannel(channel);
      }
    };
  }, [isScanLive, refreshScanStatus, scanId]);

  // Polling adaptif: 3 detik saat Realtime terputus, 10 detik saat tersambung, serta saat tab aktif kembali.
  useEffect(() => {
    if (!scanId || (scanState !== "open" && scanState !== "claimed")) {
      return;
    }

    const intervalMs = realtimeSubscribed ? 10_000 : 3_000;
    const timer = window.setInterval(() => {
      void refreshScanStatus();
    }, intervalMs);

    function handleFocusOrVisible(): void {
      if (document.visibilityState === "visible") {
        void refreshScanStatus();
      }
    }

    window.addEventListener("focus", handleFocusOrVisible);
    document.addEventListener("visibilitychange", handleFocusOrVisible);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", handleFocusOrVisible);
      document.removeEventListener("visibilitychange", handleFocusOrVisible);
    };
  }, [realtimeSubscribed, refreshScanStatus, scanId, scanState]);

  // Hitung mundur detik dari batas waktu server (tanpa aria-live).
  useEffect(() => {
    if (scanState !== "open" && scanState !== "claimed") {
      return;
    }
    const activeDeadline = scanState === "claimed" ? claimUntil : expiresAt;
    if (!activeDeadline) {
      return;
    }

    const updateTimer = (): void => {
      const next = computeRemainingSeconds(activeDeadline);
      setRemainingSeconds(next);
      if (
        next <= 0 &&
        scanId &&
        expiryCheckedForRef.current !== `${scanId}:${scanState}`
      ) {
        expiryCheckedForRef.current = `${scanId}:${scanState}`;
        void refreshScanStatus();
      }
    };

    updateTimer();
    const interval = window.setInterval(updateTimer, 1_000);
    return () => {
      window.clearInterval(interval);
    };
  }, [claimUntil, expiresAt, refreshScanStatus, scanId, scanState]);

  const handleCancelScan = useCallback(async () => {
    if (!scanId || cancelling) {
      return;
    }
    setCancelling(true);
    setActionError(null);

    const res = await requestJson<CancelledScan>(
      `/api/v1/scan-sessions/${scanId}/cancel`,
      {
        method: "POST",
      },
    );

    if (!mountedRef.current) {
      return;
    }
    setCancelling(false);

    if (!res.ok) {
      if (res.code === "SCAN_EXPIRED") {
        setQrDataUrl(null);
        setBackupCode(null);
        setScanState("expired");
        return;
      }
      if (res.code === "SCAN_USED") {
        void refreshScanStatus();
        setActionError(res.message);
        return;
      }
      setActionError(res.message);
      return;
    }

    setQrDataUrl(null);
    setBackupCode(null);
    setScanState("cancelled");
  }, [cancelling, refreshScanStatus, scanId]);

  const unitLabel = unitLabelForMode(card.mode);
  const nextReward = card.next_reward;
  const remaining = nextReward ? Math.max(0, nextReward.cost - card.balance) : 0;

  return (
    <div className="min-h-dvh bg-[var(--canvas)] text-[var(--text)]">
      <main className="mx-auto flex w-full max-w-[480px] flex-col gap-6 px-4 pt-6 pb-12 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/wallet"
            prefetch={false}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] pr-2 text-[15px] font-semibold text-[var(--secondary)] hover:text-[var(--text)]"
          >
            <ArrowLeftIcon size={20} weight="regular" aria-hidden="true" />
            <span>Dompet</span>
          </Link>
        </div>

        <header className="flex flex-col gap-2">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title break-words text-[var(--text)]"
          >
            {card.merchant_name}
          </h1>

          <p className="text-[16px] leading-[24px] font-semibold text-[var(--primary)]">
            {purposeHeading(card.mode, purpose, redeemTarget)}
            {purpose === "redeem" && issuedCost !== null
              ? ` · Biaya ${issuedCost} ${unitLabel}`
              : ""}
          </p>

          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="type-balance tabular-nums text-[var(--text)]">
              {card.balance} {unitLabel}
            </p>
            <p className="type-caption text-[var(--secondary)]">
              {nextReward
                ? `${remaining} ${unitLabel} lagi untuk ${nextReward.name}`
                : rewards.length > 0
                  ? "Semua hadiah tersedia"
                  : formatRuleSummary(card.mode, null)}
            </p>
          </div>
        </header>

        {card.state === "closing" || card.state === "archived" ? (
          <StatusBanner
            tone="warning"
            message={
              card.state === "archived"
                ? `Program ${card.merchant_name} sudah diarsipkan dan penukaran telah berakhir.${
                    redeemUntil ? ` Batas penukaran: ${formatDateId(redeemUntil)}.` : ""
                  }`
                : `Program ${card.merchant_name} sedang dalam masa penutupan.${
                    redeemUntil
                      ? ` Tukar sisa saldo sebelum ${formatDateId(redeemUntil)}.`
                      : ""
                  }${
                    closingOutlet
                      ? ` Lokasi penukaran: ${closingOutlet.name}.`
                      : ""
                  }`
            }
          />
        ) : null}

        {actionError ? (
          <StatusBanner tone="error" message={actionError} />
        ) : null}

        {scanState === "closing_only" ? (
          <section className="flex flex-col items-center gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6 text-center">
            <h2 className="type-section-title text-[var(--text)]">
              Perolehan saldo sudah ditutup
            </h2>
            <p className="text-[15px] leading-[22px] text-[var(--secondary)]">
              Program {card.merchant_name} sedang dalam masa penukaran. Anda
              hanya dapat menukar sisa saldo menjadi hadiah
              {redeemUntil ? ` hingga ${formatDateId(redeemUntil)}` : ""}
              {closingOutlet ? ` di ${closingOutlet.name}` : ""}.
            </p>
            <div className="flex w-full flex-col gap-2.5">
              <Action asChild fullWidth>
                <Link href={`/wallet/${card.id}/rewards`} prefetch={false}>
                  <GiftIcon size={20} weight="regular" aria-hidden="true" />
                  <span>Lihat hadiah</span>
                </Link>
              </Action>
              <Action asChild variant="secondary" fullWidth>
                <Link href={`/wallet/${card.id}/history`} prefetch={false}>
                  <ClockCounterClockwiseIcon
                    size={18}
                    weight="regular"
                    aria-hidden="true"
                  />
                  <span>Lihat riwayat</span>
                </Link>
              </Action>
            </div>
          </section>
        ) : null}

        {scanState === "archived" ? (
          <section className="flex flex-col items-center gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6 text-center">
            <h2 className="type-section-title text-[var(--text)]">
              Program telah diarsipkan
            </h2>
            <p className="text-[15px] leading-[22px] text-[var(--secondary)]">
              QR kasir tidak lagi tersedia karena program ini sudah berakhir.
            </p>
            <div className="flex w-full flex-col gap-2.5">
              <Action asChild variant="secondary" fullWidth>
                <Link href={`/wallet/${card.id}/history`} prefetch={false}>
                  <ClockCounterClockwiseIcon
                    size={18}
                    weight="regular"
                    aria-hidden="true"
                  />
                  <span>Lihat riwayat</span>
                </Link>
              </Action>
              <Action asChild variant="ghost" fullWidth>
                <Link href="/wallet" prefetch={false}>
                  Kembali ke dompet
                </Link>
              </Action>
            </div>
          </section>
        ) : null}

        {scanState === "loading" ? (
          <section
            aria-busy="true"
            aria-label="Menyiapkan kode QR kasir"
            className="flex flex-col items-center gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6 text-center"
          >
            <div className="saffron-skeleton aspect-square w-full max-w-[280px] rounded-[16px] bg-[var(--divider)]" />
            <div className="saffron-skeleton h-7 w-40 rounded-[8px] bg-[var(--divider)]" />
            <div className="saffron-skeleton h-5 w-28 rounded-[8px] bg-[var(--divider)]" />
          </section>
        ) : null}

        {scanState === "open" && qrDataUrl ? (
          <section
            aria-label="Kode QR untuk dipindai kasir"
            className="flex flex-col items-center gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5 text-center sm:p-6"
          >
            <div className="mx-auto flex w-full max-w-[320px] items-center justify-center rounded-[16px] bg-[#FFFFFF] p-3">
              <Image
                src={qrDataUrl}
                alt="Kode QR kartu loyalty"
                width={280}
                height={280}
                unoptimized
                className="aspect-square h-auto w-full max-w-[280px]"
              />
            </div>

            {backupCode ? (
              <p className="text-[22px] leading-[28px] font-bold tracking-[0.04em] tabular-nums text-[var(--text)]">
                Kode {backupCode}
              </p>
            ) : null}

            <p className="type-caption tabular-nums text-[var(--secondary)]">
              Berlaku {formatCountdown(remainingSeconds)}
            </p>

            {purpose === "redeem" ? (
              <Action
                variant="secondary"
                fullWidth
                pending={cancelling}
                pendingLabel="Membatalkan…"
                onClick={() => {
                  void handleCancelScan();
                }}
              >
                <ProhibitIcon size={20} weight="regular" aria-hidden="true" />
                <span>Batalkan</span>
              </Action>
            ) : null}
          </section>
        ) : null}

        {scanState === "claimed" ? (
          <section className="flex flex-col items-center gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-[16px] bg-[var(--canvas)] text-[var(--primary)]">
              <StorefrontIcon size={28} weight="regular" aria-hidden="true" />
            </div>
            <div aria-live="polite" className="flex flex-col gap-1.5">
              <h2 className="type-section-title text-[var(--text)]">
                Kasir sedang memeriksa struk
              </h2>
              <p className="text-[15px] leading-[22px] text-[var(--secondary)]">
                QR disembunyikan sementara kasir memproses transaksi Anda.
              </p>
            </div>
            <p className="type-caption tabular-nums text-[var(--secondary)]">
              Batas waktu pemeriksaan {formatCountdown(remainingSeconds)}
            </p>
            <Action
              variant="secondary"
              fullWidth
              pending={cancelling}
              pendingLabel="Membatalkan…"
              onClick={() => {
                void handleCancelScan();
              }}
            >
              <ProhibitIcon size={20} weight="regular" aria-hidden="true" />
              <span>Batalkan</span>
            </Action>
          </section>
        ) : null}

        {scanState === "expired" ? (
          <section
            aria-live="polite"
            className="flex flex-col items-center gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6 text-center"
          >
            <div className="flex h-14 w-14 items-center justify-center rounded-[16px] bg-[var(--canvas)] text-[var(--secondary)]">
              <ClockCountdownIcon
                size={28}
                weight="regular"
                aria-hidden="true"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <h2 className="type-section-title text-[var(--text)]">
                QR sudah kedaluwarsa
              </h2>
              <p className="text-[15px] leading-[22px] text-[var(--secondary)]">
                Kode sebelumnya tidak dapat dipakai lagi. Buat QR baru saat siap
                memindai di kasir.
              </p>
            </div>
            <Action
              variant="primary"
              fullWidth
              onClick={() => {
                void handleIssueNewQr();
              }}
            >
              <ArrowClockwiseIcon size={20} weight="regular" aria-hidden="true" />
              <span>Buat QR baru</span>
            </Action>
          </section>
        ) : null}

        {scanState === "cancelled" ? (
          <section
            aria-live="polite"
            className="flex flex-col items-center gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-6 text-center"
          >
            <div className="flex h-14 w-14 items-center justify-center rounded-[16px] bg-[var(--canvas)] text-[var(--secondary)]">
              <ProhibitIcon size={28} weight="regular" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-1.5">
              <h2 className="type-section-title text-[var(--text)]">
                QR dibatalkan
              </h2>
              <p className="text-[15px] leading-[22px] text-[var(--secondary)]">
                Saldo kartu Anda tetap {card.balance} {unitLabel}.
              </p>
            </div>
            <div className="flex w-full flex-col gap-3">
              <Action
                variant="primary"
                fullWidth
                onClick={() => {
                  void handleIssueNewQr();
                }}
              >
                <ArrowClockwiseIcon
                  size={20}
                  weight="regular"
                  aria-hidden="true"
                />
                <span>Buat QR baru</span>
              </Action>
              <Action asChild variant="secondary" fullWidth>
                <Link href="/wallet" prefetch={false}>
                  Kembali ke kartu
                </Link>
              </Action>
            </div>
          </section>
        ) : null}

        {scanState === "committed" ? (
          <section
            aria-live="polite"
            className="flex flex-col items-center gap-4 rounded-[20px] border border-[var(--success)] bg-[var(--surface)] p-6 text-center"
          >
            <div className="flex h-14 w-14 items-center justify-center rounded-[16px] bg-[var(--canvas)] text-[var(--success)]">
              <CheckCircleIcon size={28} weight="regular" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-1.5">
              <h2 className="type-section-title text-[var(--text)]">
                Transaksi selesai
              </h2>
              <p className="text-[15px] leading-[22px] text-[var(--secondary)]">
                Saldo terbaru tercatat di kartu Anda.
              </p>
            </div>
            <div className="flex w-full flex-col gap-3">
              {scanId ? (
                <Action asChild variant="primary" fullWidth>
                  <Link href={`/wallet/${card.id}/result/${scanId}`} prefetch={false}>
                    Lihat hasil transaksi
                  </Link>
                </Action>
              ) : (
                <Action asChild variant="primary" fullWidth>
                  <Link href="/wallet" prefetch={false}>
                    Kembali ke dompet
                  </Link>
                </Action>
              )}
              <Action
                variant="secondary"
                fullWidth
                onClick={() => {
                  void handleIssueNewQr();
                }}
              >
                Buat QR baru
              </Action>
            </div>
          </section>
        ) : null}

        {scanState === "error" ? (
          <section className="flex flex-col gap-4">
            <StatusBanner
              tone="error"
              message={
                issueError ?? "Gagal membuat kode QR. Silakan coba lagi."
              }
            />
            <Action
              variant="primary"
              fullWidth
              onClick={() => {
                void handleIssueNewQr();
              }}
            >
              <ArrowClockwiseIcon size={20} weight="regular" aria-hidden="true" />
              <span>Coba lagi</span>
            </Action>
          </section>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Action asChild variant="secondary" fullWidth>
            <Link href={`/wallet/${card.id}/rewards`} prefetch={false}>
              <GiftIcon size={20} weight="regular" aria-hidden="true" />
              <span>Lihat hadiah</span>
            </Link>
          </Action>

          <Action asChild variant="secondary" fullWidth>
            <Link href={`/wallet/${card.id}/history`} prefetch={false}>
              <ClockCounterClockwiseIcon
                size={20}
                weight="regular"
                aria-hidden="true"
              />
              <span>Riwayat</span>
            </Link>
          </Action>
        </div>

        <section
          aria-labelledby="card-detail-rewards-heading"
          className="flex flex-col gap-3 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5"
        >
          <h2
            id="card-detail-rewards-heading"
            className="type-section-title text-[var(--text)]"
          >
            Daftar hadiah
          </h2>

          {rewards.length === 0 ? (
            <p className="type-caption text-[var(--secondary)]">
              Belum ada hadiah aktif pada program ini.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-[var(--divider)]">
              {rewards.map((reward) => (
                <li
                  key={reward.id}
                  className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                >
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-[15px] leading-[22px] font-semibold text-[var(--text)]">
                      {reward.name}
                    </p>
                    {reward.kind === "discount" && reward.discount_idr ? (
                      <p className="type-caption text-[var(--secondary)]">
                        Potongan {formatRupiah(reward.discount_idr)}
                      </p>
                    ) : null}
                  </div>
                  <span className="shrink-0 tabular-nums text-[15px] leading-[22px] font-bold text-[var(--primary)]">
                    {reward.cost} {unitLabel}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <div className="border-t border-[var(--divider)] pt-3">
            <p className="type-caption whitespace-pre-line text-[var(--secondary)]">
              {terms}
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
