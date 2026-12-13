"use client";

import {
  ArrowLeftIcon,
  CoffeeIcon,
  GiftIcon,
  MapPinIcon,
  SparkleIcon,
  StarIcon,
} from "@phosphor-icons/react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { createIdempotencyKey, requestJson } from "@/shared/client/api";
import { formatDateId, formatRupiah } from "@/shared/client/format";
import {
  evaluateCardColorContrast,
  formatRuleSummary,
  unitLabelForMode,
  type BrandFoil,
  type StampIcon,
} from "@/shared/client/program-types";
import {
  getCardInitials,
  type Card,
  type PublicProgramProfile,
} from "@/shared/client/wallet-types";
import { createSupabaseBrowserClient } from "@/shared/supabase/browser";
import { Action } from "@/shared/ui/action";
import { StatusBanner } from "@/shared/ui/status-banner";

export interface JoinCardViewProps {
  program: PublicProgramProfile;
  hasSession: boolean;
  existingCardId: string | null;
  mergedWallet: boolean;
}

function StampGlyph({
  icon,
  filled,
  size,
}: {
  icon: StampIcon;
  filled: boolean;
  size: number;
}): ReactElement {
  const weight = filled ? "fill" : "regular";
  if (icon === "star") {
    return <StarIcon size={size} weight={weight} aria-hidden="true" />;
  }
  if (icon === "bean") {
    return <SparkleIcon size={size} weight={weight} aria-hidden="true" />;
  }
  return <CoffeeIcon size={size} weight={weight} aria-hidden="true" />;
}

function foilStyle(foil: BrandFoil, isLightText: boolean): string {
  if (foil === "fine_lines") {
    const lineColor = isLightText
      ? "rgba(255, 252, 244, 0.09)"
      : "rgba(33, 31, 27, 0.08)";
    return `repeating-linear-gradient(135deg, ${lineColor} 0px, ${lineColor} 1px, transparent 1px, transparent 9px)`;
  }

  const highlight = isLightText
    ? "rgba(255, 252, 244, 0.16)"
    : "rgba(255, 255, 255, 0.35)";
  return `linear-gradient(125deg, transparent 18%, ${highlight} 45%, transparent 72%)`;
}

export function JoinCardView({
  program,
  hasSession,
  existingCardId,
  mergedWallet,
}: JoinCardViewProps): ReactElement {
  const router = useRouter();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);

  const [pending, setPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    idempotencyKeyRef.current = createIdempotencyKey();
  }, [program.slug]);

  const safeColor = /^#[0-9a-f]{6}$/i.test(program.brand.card_color)
    ? program.brand.card_color
    : "#263A2E";
  const contrast = evaluateCardColorContrast(safeColor);
  const isLightText = contrast.textColor === "#FFFCF4";
  const subtleBadgeBg = isLightText
    ? "rgba(255, 252, 244, 0.14)"
    : "rgba(33, 31, 27, 0.12)";
  const mutedTextColor = isLightText
    ? "rgba(255, 252, 244, 0.84)"
    : "rgba(33, 31, 27, 0.78)";
  const slotBorderColor = isLightText
    ? "rgba(255, 252, 244, 0.36)"
    : "rgba(33, 31, 27, 0.34)";

  const unitLabel = unitLabelForMode(program.mode);
  const sortedRewards = [...program.rewards]
    .filter((reward) => reward.active)
    .sort((a, b) => a.cost - b.cost);
  const firstReward = sortedRewards[0] ?? null;
  const targetCost = firstReward?.cost ?? 10;
  const useCompactProgress = program.mode !== "points" && targetCost > 12;
  const stampSlots = useCompactProgress
    ? 0
    : Math.min(Math.max(targetCost, 1), 12);
  const showLogo = Boolean(
    program.brand.logo_url && failedLogoUrl !== program.brand.logo_url,
  );
  const isClosedProgram =
    program.state === "closing" || program.state === "archived";

  async function handleJoin(): Promise<void> {
    if (pending || mergedWallet || existingCardId || isClosedProgram) {
      return;
    }

    setErrorMessage(null);
    setPending(true);

    try {
      if (!hasSession) {
        const { data: currentUserData } = await supabase.auth.getUser();
        if (!currentUserData.user) {
          const { error: anonError } = await supabase.auth.signInAnonymously();
          if (anonError) {
            setErrorMessage(
              "Tidak dapat memulai sesi tamu saat ini. Silakan masuk dengan akun atau coba lagi.",
            );
            setPending(false);
            return;
          }
        }
      }

      const result = await requestJson<Card>("/api/v1/wallet/cards", {
        method: "POST",
        body: { slug: program.slug },
        idempotencyKey: idempotencyKeyRef.current,
      });

      if (!result.ok) {
        setErrorMessage(result.message);
        setPending(false);
        return;
      }

      idempotencyKeyRef.current = createIdempotencyKey();
      router.push(`/wallet/${result.data.id}/qr`);
      router.refresh();
    } catch {
      setErrorMessage(
        "Terjadi gangguan saat menyiapkan kartu Anda. Silakan coba lagi.",
      );
      setPending(false);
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
            <span>Dompet saya</span>
          </Link>
        </div>

        <header className="flex flex-col gap-1">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title break-words text-[var(--text)]"
          >
            {program.merchant_name}
          </h1>
          <p className="type-caption text-[var(--secondary)]">
            {formatRuleSummary(program.mode, program.step_idr)}
          </p>
        </header>

        <article
          aria-label={`Kartu ${program.merchant_name}`}
          style={{
            backgroundColor: safeColor,
            color: contrast.textColor,
          }}
          className="relative flex aspect-[1.586/1] w-full flex-col justify-between overflow-hidden rounded-[20px] border border-white/15 p-4 shadow-[0_14px_30px_rgba(0,0,0,0.28)] sm:p-5"
        >
          <div
            aria-hidden="true"
            style={{ backgroundImage: foilStyle(program.brand.foil, isLightText) }}
            className="pointer-events-none absolute inset-0"
          />

          <div className="relative z-10 flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div
                style={{ backgroundColor: subtleBadgeBg }}
                className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[12px] text-[14px] font-extrabold"
              >
                {showLogo && program.brand.logo_url ? (
                  <Image
                    src={program.brand.logo_url}
                    alt={`Logo ${program.merchant_name}`}
                    width={40}
                    height={40}
                    unoptimized
                    onError={() => setFailedLogoUrl(program.brand.logo_url)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span aria-hidden="true">
                    {getCardInitials(program.merchant_name)}
                  </span>
                )}
              </div>
              <p className="truncate text-[16px] leading-[22px] font-bold">
                {program.merchant_name}
              </p>
            </div>

            <p className="shrink-0 tabular-nums text-[15px] leading-[22px] font-extrabold">
              0 {unitLabel}
            </p>
          </div>

          <div className="relative z-10 flex flex-col gap-2">
            {program.mode === "points" ? (
              <div className="flex flex-col gap-1">
                <span
                  style={{ color: mutedTextColor }}
                  className="text-[12px] leading-[16px] font-semibold"
                >
                  Target hadiah pertama
                </span>
                <p className="tabular-nums text-[26px] leading-[32px] font-extrabold">
                  {targetCost} poin
                </p>
              </div>
            ) : useCompactProgress ? (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2 text-[13px] font-semibold">
                  <span className="truncate">Target hadiah pertama</span>
                  <span className="shrink-0 tabular-nums">
                    0 / {targetCost} stamp
                  </span>
                </div>
                <div
                  style={{ backgroundColor: subtleBadgeBg }}
                  className="h-2.5 w-full overflow-hidden rounded-full"
                />
              </div>
            ) : (
              <div
                role="img"
                aria-label={`0 dari ${stampSlots} stamp terisi`}
                className="grid grid-cols-6 gap-1.5"
              >
                {Array.from({ length: stampSlots }, (_, index) => (
                  <span
                    key={index}
                    style={{ borderColor: slotBorderColor }}
                    className="flex aspect-square items-center justify-center rounded-full border"
                  >
                    <StampGlyph
                      icon={program.brand.stamp_icon}
                      filled={false}
                      size={15}
                    />
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="relative z-10 flex items-center justify-between gap-2 text-[13px] leading-[18px] font-semibold">
            <span className="truncate">
              {firstReward ? firstReward.name : "Hadiah pilihan kedai"}
            </span>
            <span
              style={{ color: mutedTextColor }}
              className="shrink-0 tabular-nums"
            >
              {targetCost} {unitLabel}
            </span>
          </div>
        </article>

        {mergedWallet ? (
          <StatusBanner
            tone="warning"
            message="Dompet tamu di browser ini sudah digabungkan ke akun tetap. Masuk ke akun Anda untuk membuka kartu."
            action={
              <Action asChild variant="primary" size="compact">
                <Link href="/account?next=/wallet" prefetch={false}>
                  Buka akun
                </Link>
              </Action>
            }
          />
        ) : null}

        {isClosedProgram && !existingCardId ? (
          <StatusBanner
            tone="warning"
            message={
              program.state === "archived"
                ? `Program ${program.merchant_name} sudah diarsipkan dan tidak menerima anggota baru.${
                    program.redeem_until
                      ? ` Batas penukaran terakhir: ${formatDateId(program.redeem_until)}.`
                      : ""
                  }${
                    program.closing_outlet_name
                      ? ` Outlet penukaran: ${program.closing_outlet_name}.`
                      : ""
                  }`
                : `Program ${program.merchant_name} sedang dalam masa penutupan dan tidak menerima anggota baru.${
                    program.redeem_until
                      ? ` Anggota lama dapat menukar saldo hingga ${formatDateId(program.redeem_until)}.`
                      : ""
                  }${
                    program.closing_outlet_name
                      ? ` Lokasi penukaran: ${program.closing_outlet_name}.`
                      : ""
                  }`
            }
            action={
              <Action asChild variant="secondary" size="compact">
                <Link href="/wallet" prefetch={false}>
                  Buka dompet
                </Link>
              </Action>
            }
          />
        ) : null}

        {errorMessage ? (
          <StatusBanner tone="error" message={errorMessage} />
        ) : null}

        {!mergedWallet ? (
          <div className="flex flex-col gap-3">
            {existingCardId ? (
              <Action asChild fullWidth>
                <Link
                  href={
                    program.state === "archived"
                      ? `/wallet/${existingCardId}/history`
                      : program.state === "closing"
                        ? `/wallet/${existingCardId}/rewards`
                        : `/wallet/${existingCardId}/qr`
                  }
                  prefetch={false}
                >
                  {program.state === "archived"
                    ? "Lihat riwayat"
                    : program.state === "closing"
                      ? "Lihat hadiah"
                      : "Buka kartu"}
                </Link>
              </Action>
            ) : !isClosedProgram ? (
              <Action
                variant="primary"
                fullWidth
                pending={pending}
                pendingLabel="Menyiapkan kartu…"
                onClick={() => void handleJoin()}
              >
                Ambil kartu
              </Action>
            ) : null}

            {!existingCardId ? (
              <p className="text-center text-[15px] leading-[22px] text-[var(--secondary)]">
                Sudah punya akun?{" "}
                <Link
                  href={`/account?next=${encodeURIComponent(`/join/${program.slug}`)}`}
                  prefetch={false}
                  className="inline-flex min-h-[44px] items-center font-bold text-[var(--primary)] underline-offset-4 hover:underline"
                >
                  Masuk
                </Link>
              </p>
            ) : null}
          </div>
        ) : null}

        <section
          aria-labelledby="join-rules-heading"
          className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5"
        >
          <h2
            id="join-rules-heading"
            className="type-section-title text-[var(--text)]"
          >
            Aturan &amp; berlaku
          </h2>

          <div className="flex items-start gap-2.5 text-[15px] leading-[22px] text-[var(--text)]">
            <MapPinIcon
              size={20}
              weight="regular"
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-[var(--primary)]"
            />
            <span>Berlaku di semua cabang</span>
          </div>

          <p className="whitespace-pre-line text-[15px] leading-[22px] text-[var(--secondary)]">
            {program.terms}
          </p>
        </section>

        <section
          aria-labelledby="join-rewards-heading"
          className="flex flex-col gap-3 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5"
        >
          <div className="flex items-center gap-2">
            <GiftIcon
              size={20}
              weight="regular"
              aria-hidden="true"
              className="shrink-0 text-[var(--primary)]"
            />
            <h2
              id="join-rewards-heading"
              className="type-section-title text-[var(--text)]"
            >
              Hadiah tersedia
            </h2>
          </div>

          {sortedRewards.length === 0 ? (
            <p className="type-caption text-[var(--secondary)]">
              Belum ada hadiah aktif yang ditampilkan.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-[var(--divider)]">
              {sortedRewards.map((reward) => (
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
        </section>
      </main>
    </div>
  );
}
