"use client";

import {
  ArchiveBoxIcon,
  ClockCounterClockwiseIcon,
  CoffeeIcon,
  GiftIcon,
  MagnifyingGlassIcon,
  QrCodeIcon,
  SparkleIcon,
  StarIcon,
  UserIcon,
} from "@phosphor-icons/react";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { formatDateId } from "@/shared/client/format";
import {
  evaluateCardColorContrast,
  unitLabelForMode,
  type BrandFoil,
  type StampIcon,
} from "@/shared/client/program-types";
import {
  getCardInitials,
  type Card,
  type WalletResponse,
} from "@/shared/client/wallet-types";
import { Action } from "@/shared/ui/action";
import { StatusBanner } from "@/shared/ui/status-banner";

export interface WalletViewProps {
  isAuthenticated: boolean;
  mergedWallet: boolean;
  wallet: WalletResponse;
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

function safeCardColor(hex: string): string {
  return /^#[0-9a-f]{6}$/i.test(hex) ? hex : "#263A2E";
}

function HeroWalletCard({
  card,
  failedLogos,
  onLogoError,
}: {
  card: Card;
  failedLogos: Record<string, boolean>;
  onLogoError: (url: string) => void;
}): ReactElement {
  const color = safeCardColor(card.brand.card_color);
  const contrast = evaluateCardColorContrast(color);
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
  const edgeBorderColor = isLightText
    ? "rgba(255, 252, 244, 0.16)"
    : "rgba(33, 31, 27, 0.18)";

  const unitLabel = unitLabelForMode(card.mode);
  const nextReward = card.next_reward;
  const targetCost = nextReward?.cost ?? 10;
  const useCompactProgress = card.mode !== "points" && targetCost > 12;
  const stampSlots = useCompactProgress
    ? 0
    : Math.min(Math.max(targetCost, 1), 12);
  const progressPercent = Math.min(
    100,
    Math.round((card.balance / Math.max(targetCost, 1)) * 100),
  );
  const remaining = nextReward ? Math.max(0, nextReward.cost - card.balance) : 0;
  const showLogo = Boolean(
    card.brand.logo_url && !failedLogos[card.brand.logo_url],
  );

  return (
    <div className="flex flex-col gap-3 rounded-[22px] border border-[var(--divider)] bg-[var(--surface)] p-3 shadow-[0_14px_30px_rgba(0,0,0,0.28)]">
      <article
        aria-label={`Kartu utama ${card.merchant_name}`}
        style={{
          backgroundColor: color,
          color: contrast.textColor,
          borderColor: edgeBorderColor,
        }}
        className="relative flex aspect-[1.586/1] w-full flex-col justify-between overflow-hidden rounded-[20px] border p-4 sm:p-5"
      >
        <div
          aria-hidden="true"
          style={{ backgroundImage: foilStyle(card.brand.foil, isLightText) }}
          className="pointer-events-none absolute inset-0"
        />

        <div className="relative z-10 flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              style={{ backgroundColor: subtleBadgeBg }}
              className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[12px] text-[14px] font-extrabold"
            >
              {showLogo && card.brand.logo_url ? (
                <Image
                  src={card.brand.logo_url}
                  alt={`Logo ${card.merchant_name}`}
                  width={40}
                  height={40}
                  unoptimized
                  onError={() => {
                    if (card.brand.logo_url) {
                      onLogoError(card.brand.logo_url);
                    }
                  }}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span aria-hidden="true">
                  {getCardInitials(card.merchant_name)}
                </span>
              )}
            </div>
            <div className="min-w-0">
              <p className="truncate text-[16px] leading-[22px] font-bold">
                {card.merchant_name}
              </p>
              {card.state === "closing" ? (
                <span
                  style={{ backgroundColor: subtleBadgeBg }}
                  className="mt-0.5 inline-block rounded-full px-2 py-0.5 text-[11px] leading-[14px] font-bold"
                >
                  Tutup segera
                </span>
              ) : null}
            </div>
          </div>

          <p className="shrink-0 tabular-nums text-[15px] leading-[22px] font-extrabold">
            {card.balance} {unitLabel}
          </p>
        </div>

        <div className="relative z-10 flex flex-col gap-2">
          {card.mode === "points" ? (
            <div className="flex flex-col gap-1">
              <span
                style={{ color: mutedTextColor }}
                className="text-[12px] leading-[16px] font-semibold"
              >
                Saldo saat ini
              </span>
              <p className="tabular-nums text-[28px] leading-[34px] font-extrabold">
                {card.balance} poin
              </p>
            </div>
          ) : useCompactProgress ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2 text-[13px] font-semibold">
                <span className="truncate">Progres hadiah berikutnya</span>
                <span className="shrink-0 tabular-nums">
                  {card.balance} / {targetCost} stamp
                </span>
              </div>
              <div
                style={{ backgroundColor: subtleBadgeBg }}
                className="h-2.5 w-full overflow-hidden rounded-full"
              >
                <div
                  style={{
                    width: `${progressPercent}%`,
                    backgroundColor: contrast.textColor,
                  }}
                  className="h-full rounded-full"
                />
              </div>
            </div>
          ) : (
            <div
              role="img"
              aria-label={`${Math.min(card.balance, stampSlots)} dari ${stampSlots} stamp terisi`}
              className="grid grid-cols-6 gap-1.5"
            >
              {Array.from({ length: stampSlots }, (_, index) => {
                const filled = index < card.balance;
                return (
                  <span
                    key={index}
                    style={{
                      backgroundColor: filled ? subtleBadgeBg : "transparent",
                      borderColor: slotBorderColor,
                    }}
                    className="flex aspect-square items-center justify-center rounded-full border"
                  >
                    <StampGlyph
                      icon={card.brand.stamp_icon}
                      filled={filled}
                      size={15}
                    />
                  </span>
                );
              })}
            </div>
          )}
        </div>

        <div className="relative z-10 flex items-center justify-between gap-2 text-[13px] leading-[18px] font-semibold">
          <span className="truncate">
            {nextReward
              ? `${remaining} ${unitLabel} lagi untuk ${nextReward.name}`
              : "Semua hadiah tersedia"}
          </span>
          {nextReward ? (
            <span
              style={{ color: mutedTextColor }}
              className="shrink-0 tabular-nums"
            >
              {nextReward.cost} {unitLabel}
            </span>
          ) : null}
        </div>
      </article>

      {card.state === "closing" ? (
        <div className="rounded-[12px] border border-[var(--focus)] bg-[var(--canvas)] px-3.5 py-2.5 text-[13px] leading-[19px] text-[var(--text)]">
          <p className="font-semibold">
            Masa penutupan: kumpulkan saldo baru sudah ditutup.
            {card.redeem_until
              ? ` Tukar saldo sebelum ${formatDateId(card.redeem_until)}.`
              : ""}
            {card.closing_outlet?.name
              ? ` Lokasi penukaran: ${card.closing_outlet.name}.`
              : ""}
          </p>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-3 px-1">
        {card.state === "closing" ? (
          <>
            <Link
              href={`/wallet/${card.id}/rewards`}
              prefetch={false}
              tabIndex={0}
              aria-label={`Lihat hadiah ${card.merchant_name}`}
              className="saffron-press inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[12px] bg-[var(--primary)] px-4 py-2.5 text-[15px] leading-[22px] font-bold text-[var(--on-primary)] hover:opacity-95"
            >
              <GiftIcon size={20} weight="regular" aria-hidden="true" />
              <span>Lihat hadiah</span>
            </Link>

            <Link
              href={`/wallet/${card.id}/history`}
              prefetch={false}
              tabIndex={0}
              aria-label={`Riwayat ${card.merchant_name}`}
              className="saffron-press inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[12px] border border-[var(--secondary)] bg-[var(--surface)] px-4 py-2.5 text-[15px] leading-[22px] font-bold text-[var(--text)] hover:border-[var(--text)]"
            >
              <ClockCounterClockwiseIcon
                size={18}
                weight="regular"
                aria-hidden="true"
              />
              <span>Riwayat</span>
            </Link>
          </>
        ) : (
          <>
            <Link
              href={`/wallet/${card.id}/qr`}
              prefetch={false}
              tabIndex={0}
              aria-label={`Tampilkan QR ${card.merchant_name}`}
              className="saffron-press inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[12px] bg-[var(--primary)] px-4 py-2.5 text-[15px] leading-[22px] font-bold text-[var(--on-primary)] hover:opacity-95"
            >
              <QrCodeIcon size={20} weight="regular" aria-hidden="true" />
              <span>Tampilkan QR</span>
            </Link>

            <Link
              href={`/wallet/${card.id}/rewards`}
              prefetch={false}
              tabIndex={0}
              aria-label={`Hadiah ${card.merchant_name}`}
              className="saffron-press inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[12px] border border-[var(--secondary)] bg-[var(--surface)] px-4 py-2.5 text-[15px] leading-[22px] font-bold text-[var(--text)] hover:border-[var(--text)]"
            >
              <GiftIcon size={18} weight="regular" aria-hidden="true" />
              <span>Hadiah</span>
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

function StackedCardEdge({
  card,
  stackIndex,
  failedLogos,
  onLogoError,
}: {
  card: Card;
  stackIndex: number;
  failedLogos: Record<string, boolean>;
  onLogoError: (url: string) => void;
}): ReactElement {
  const color = safeCardColor(card.brand.card_color);
  const contrast = evaluateCardColorContrast(color);
  const isLightText = contrast.textColor === "#FFFCF4";
  const subtleBadgeBg = isLightText
    ? "rgba(255, 252, 244, 0.14)"
    : "rgba(33, 31, 27, 0.12)";
  const edgeBorderColor = isLightText
    ? "rgba(255, 252, 244, 0.18)"
    : "rgba(33, 31, 27, 0.18)";
  const unitLabel = unitLabelForMode(card.mode);
  const showLogo = Boolean(
    card.brand.logo_url && !failedLogos[card.brand.logo_url],
  );

  return (
    <li
      style={{ zIndex: stackIndex + 1 }}
      className={stackIndex === 1 ? "relative mt-3" : "relative -mt-4"}
    >
      <Link
        href={
          card.state === "closing"
            ? `/wallet/${card.id}/rewards`
            : `/wallet/${card.id}/qr`
        }
        prefetch={false}
        tabIndex={0}
        aria-label={
          card.state === "closing"
            ? `Lihat hadiah ${card.merchant_name}`
            : `Tampilkan QR ${card.merchant_name}`
        }
        style={{
          backgroundColor: color,
          color: contrast.textColor,
          borderColor: edgeBorderColor,
        }}
        className="saffron-press relative flex min-h-[76px] w-full items-start justify-between gap-3 overflow-hidden rounded-[20px] border px-4 pt-3.5 pb-6 shadow-[0_-4px_14px_rgba(0,0,0,0.28)] sm:px-5"
      >
        <div
          aria-hidden="true"
          style={{ backgroundImage: foilStyle(card.brand.foil, isLightText) }}
          className="pointer-events-none absolute inset-0 opacity-75"
        />

        <div className="relative z-10 flex min-w-0 items-center gap-2.5">
          <div
            style={{ backgroundColor: subtleBadgeBg }}
            className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-[10px] text-[12px] font-extrabold"
          >
            {showLogo && card.brand.logo_url ? (
              <Image
                src={card.brand.logo_url}
                alt={`Logo ${card.merchant_name}`}
                width={32}
                height={32}
                unoptimized
                onError={() => {
                  if (card.brand.logo_url) {
                    onLogoError(card.brand.logo_url);
                  }
                }}
                className="h-full w-full object-cover"
              />
            ) : (
              <span aria-hidden="true">
                {getCardInitials(card.merchant_name)}
              </span>
            )}
          </div>
          <span className="truncate text-[16px] leading-[22px] font-bold">
            {card.merchant_name}
          </span>
          {card.state === "closing" ? (
            <span
              style={{ backgroundColor: subtleBadgeBg }}
              className="shrink-0 rounded-full px-2 py-0.5 text-[11px] leading-[14px] font-bold"
            >
              {card.redeem_until
                ? `Tutup · ${formatDateId(card.redeem_until)}`
                : "Tutup"}
            </span>
          ) : null}
        </div>

        <span className="relative z-10 shrink-0 tabular-nums text-[15px] leading-[22px] font-extrabold">
          {card.balance} {unitLabel}
        </span>
      </Link>
    </li>
  );
}

export function WalletView({
  isAuthenticated,
  mergedWallet,
  wallet,
}: WalletViewProps): ReactElement {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState("");
  const [failedLogos, setFailedLogos] = useState<Record<string, boolean>>({});

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const totalCards = wallet.cards.length + wallet.archived.length;
  const normalizedQuery = query.trim().toLowerCase();

  const activeMatches = useMemo(() => {
    if (!normalizedQuery) {
      return wallet.cards;
    }
    return wallet.cards.filter((card) =>
      card.merchant_name.toLowerCase().includes(normalizedQuery),
    );
  }, [normalizedQuery, wallet.cards]);

  const archivedMatches = useMemo(() => {
    if (!normalizedQuery) {
      return wallet.archived;
    }
    return wallet.archived.filter((card) =>
      card.merchant_name.toLowerCase().includes(normalizedQuery),
    );
  }, [normalizedQuery, wallet.archived]);

  function handleLogoError(url: string): void {
    setFailedLogos((prev) => (prev[url] ? prev : { ...prev, [url]: true }));
  }

  function handleClearSearch(): void {
    setQuery("");
    searchInputRef.current?.focus();
  }

  return (
    <div className="min-h-dvh bg-[var(--canvas)] text-[var(--text)]">
      <main className="mx-auto flex w-full max-w-[480px] flex-col gap-6 px-4 pt-6 pb-12 sm:px-6">
        <header className="flex items-center justify-between gap-3">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="type-screen-title min-w-0 truncate text-[var(--text)]"
          >
            Dompet saya
          </h1>

          <Link
            href="/account"
            prefetch={false}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-[var(--divider)] bg-[var(--surface)] px-3.5 text-[15px] font-bold text-[var(--text)] hover:border-[var(--text)]"
          >
            <UserIcon size={18} weight="regular" aria-hidden="true" />
            <span>Akun</span>
          </Link>
        </header>

        {!isAuthenticated ? (
          <section className="flex flex-col gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5">
            <div className="flex items-start gap-3">
              <QrCodeIcon
                size={24}
                weight="regular"
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-[var(--primary)]"
              />
              <div className="flex flex-col gap-1">
                <p className="text-[16px] leading-[24px] font-bold text-[var(--text)]">
                  Pindai QR pendaftaran di kedai dengan kamera HP
                </p>
                <p className="type-caption text-[var(--secondary)]">
                  Atau masuk terlebih dahulu untuk membuka kartu yang sudah
                  tersimpan di akun Anda.
                </p>
              </div>
            </div>

            <Link
              href="/account?next=/wallet"
              prefetch={false}
              className="saffron-press inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[12px] border border-[var(--primary-border)] bg-[var(--primary)] px-5 py-3 text-center text-[16px] leading-[22px] font-bold text-[var(--on-primary)] hover:opacity-95"
            >
              Masuk atau lanjutkan sebagai tamu
            </Link>
          </section>
        ) : mergedWallet ? (
          <StatusBanner
            tone="warning"
            message="Dompet tamu di browser ini sudah digabungkan ke akun tetap. Masuk ke akun tersebut untuk mengakses kartu Anda."
            action={
              <Action asChild variant="primary" size="compact">
                <Link href="/account?next=/wallet" prefetch={false}>
                  Buka akun
                </Link>
              </Action>
            }
          />
        ) : (
          <>
            {wallet.is_guest && totalCards > 0 ? (
              <StatusBanner
                tone="warning"
                message="Kartu tamu hanya tersimpan di browser ini. Jika data browser terhapus, kartu dan saldo Anda dapat hilang permanen."
                action={
                  <Action asChild variant="primary" size="compact">
                    <Link href="/account?next=/wallet" prefetch={false}>
                      Simpan dompet
                    </Link>
                  </Action>
                }
              />
            ) : null}

            {totalCards === 0 ? (
              <section className="flex flex-col gap-3 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5">
                <div className="flex items-start gap-3">
                  <QrCodeIcon
                    size={24}
                    weight="regular"
                    aria-hidden="true"
                    className="mt-0.5 shrink-0 text-[var(--primary)]"
                  />
                  <div className="flex flex-col gap-1">
                    <p className="text-[16px] leading-[24px] font-bold text-[var(--text)]">
                      Pindai QR pendaftaran di kedai dengan kamera HP
                    </p>
                    <p className="type-caption text-[var(--secondary)]">
                      Kartu loyalty Anda akan muncul di sini setelah mendaftar
                      dari QR di kedai.
                    </p>
                  </div>
                </div>
              </section>
            ) : (
              <>
                <div className="relative">
                  <label htmlFor="wallet-search" className="sr-only">
                    Cari nama kedai
                  </label>
                  <MagnifyingGlassIcon
                    size={20}
                    weight="regular"
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[var(--secondary)]"
                  />
                  <input
                    id="wallet-search"
                    ref={searchInputRef}
                    type="search"
                    aria-label="Cari nama kedai"
                    placeholder="Cari nama kedai"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    className="min-h-[48px] w-full rounded-[10px] border border-[var(--secondary)] bg-[var(--surface)] py-3 pr-4 pl-11 text-[16px] leading-[24px] font-medium text-[var(--text)] placeholder:text-[var(--secondary)]/80 focus:border-[var(--text)]"
                  />
                </div>

                {activeMatches.length === 0 && archivedMatches.length === 0 ? (
                  <section className="flex flex-col items-start gap-4 rounded-[20px] border border-[var(--divider)] bg-[var(--surface)] p-5">
                    <p className="text-[16px] leading-[24px] font-semibold text-[var(--text)]">
                      Tidak ada kedai yang cocok dengan pencarian Anda.
                    </p>
                    <Action variant="secondary" onClick={handleClearSearch}>
                      Hapus pencarian
                    </Action>
                  </section>
                ) : (
                  <div className="flex flex-col gap-8">
                    {activeMatches.length > 0 ? (
                      <section aria-label="Daftar kartu aktif">
                        {activeMatches[0] ? (
                          <HeroWalletCard
                            card={activeMatches[0]}
                            failedLogos={failedLogos}
                            onLogoError={handleLogoError}
                          />
                        ) : null}

                        {activeMatches.length > 1 ? (
                          <ul className="flex flex-col">
                            {activeMatches.slice(1).map((card, offset) => (
                              <StackedCardEdge
                                key={card.id}
                                card={card}
                                stackIndex={offset + 1}
                                failedLogos={failedLogos}
                                onLogoError={handleLogoError}
                              />
                            ))}
                          </ul>
                        ) : null}
                      </section>
                    ) : null}

                    {archivedMatches.length > 0 ? (
                      <section
                        aria-labelledby="wallet-archived-heading"
                        className="flex flex-col gap-3"
                      >
                        <div className="flex items-center gap-2">
                          <ArchiveBoxIcon
                            size={20}
                            weight="regular"
                            aria-hidden="true"
                            className="text-[var(--secondary)]"
                          />
                          <h2
                            id="wallet-archived-heading"
                            className="type-section-title text-[var(--text)]"
                          >
                            Arsip
                          </h2>
                        </div>

                        <ul className="flex flex-col gap-3">
                          {archivedMatches.map((card) => {
                            const unitLabel = unitLabelForMode(card.mode);
                            return (
                              <li key={card.id}>
                                <Link
                                  href={`/wallet/${card.id}/history`}
                                  prefetch={false}
                                  tabIndex={0}
                                  aria-label={`Lihat riwayat ${card.merchant_name}`}
                                  className="saffron-press flex min-h-[64px] items-center justify-between gap-3 rounded-[16px] border border-[var(--divider)] bg-[var(--surface)] px-4 py-3 text-[var(--text)] hover:border-[var(--secondary)]"
                                >
                                  <div className="min-w-0">
                                    <p className="truncate text-[16px] leading-[22px] font-bold">
                                      {card.merchant_name}
                                    </p>
                                    <p className="type-caption text-[var(--secondary)]">
                                      Program diarsipkan ·{" "}
                                      <span className="tabular-nums font-semibold">
                                        {card.balance} {unitLabel}
                                      </span>
                                    </p>
                                  </div>
                                  <span className="inline-flex shrink-0 items-center gap-1.5 text-[14px] leading-[20px] font-bold text-[var(--primary)]">
                                    <ClockCounterClockwiseIcon
                                      size={16}
                                      weight="regular"
                                      aria-hidden="true"
                                    />
                                    <span>Lihat riwayat</span>
                                  </span>
                                </Link>
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    ) : null}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
