"use client";

import {
  CoffeeIcon,
  CubeIcon,
  EyeIcon,
  EyeSlashIcon,
  SparkleIcon,
  StarIcon,
} from "@phosphor-icons/react";
import Image from "next/image";
import { useState, type ReactElement } from "react";
import { ResultCard } from "@/features/card3d/result-card";
import {
  evaluateCardColorContrast,
  unitLabelForMode,
  type BrandFoil,
  type ProgramBrand,
  type ProgramMode,
  type ProgramReward,
  type StampIcon,
} from "@/shared/client/program-types";
import { Action } from "@/shared/ui/action";

export interface CardPreviewProps {
  merchantName: string;
  mode: ProgramMode;
  brand: ProgramBrand;
  rewards: ProgramReward[];
  sampleBalance?: number;
}

export interface DualCardPreviewProps extends CardPreviewProps {
  collapsibleOnMobile?: boolean;
  defaultOpenOnMobile?: boolean;
}

function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return "KS";
  }
  const first = words[0]?.[0] ?? "K";
  const second = words[1]?.[0] ?? words[0]?.[1] ?? "";
  return `${first}${second}`.toUpperCase();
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

export function CardPreview({
  merchantName,
  mode,
  brand,
  rewards,
  sampleBalance = 3,
}: CardPreviewProps): ReactElement {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const safeColor = /^#[0-9a-f]{6}$/i.test(brand.card_color)
    ? brand.card_color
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

  const activeRewards = [...rewards]
    .filter((reward) => reward.active)
    .sort((a, b) => a.cost - b.cost);
  const nextReward = activeRewards[0] ?? null;
  const targetCost = nextReward?.cost ?? 10;
  const unitLabel = unitLabelForMode(mode);
  const displayBalance =
    mode === "points" ? Math.max(sampleBalance, 18) : sampleBalance;

  const showLogo = Boolean(brand.logo_url && failedUrl !== brand.logo_url);
  const displayName = merchantName.trim() || "Nama Kedai";
  const useCompactStampProgress = mode !== "points" && targetCost > 12;
  const stampSlots = useCompactStampProgress
    ? 0
    : Math.min(Math.max(targetCost, 1), 12);
  const progressPercent = Math.min(
    100,
    Math.round((displayBalance / Math.max(targetCost, 1)) * 100),
  );

  return (
    <article
      aria-label={`Pratinjau kartu ${displayName}`}
      style={{
        backgroundColor: safeColor,
        color: contrast.textColor,
      }}
      className="relative flex aspect-[1.586/1] w-full flex-col justify-between overflow-hidden rounded-[20px] p-4 shadow-[0_14px_30px_rgba(33,31,27,0.22)] sm:p-5"
    >
      <div
        aria-hidden="true"
        style={{ backgroundImage: foilStyle(brand.foil, isLightText) }}
        className="pointer-events-none absolute inset-0"
      />

      <div className="relative z-10 flex min-h-[56px] items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div
            style={{ backgroundColor: subtleBadgeBg }}
            className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[12px] text-[14px] font-extrabold"
          >
            {showLogo && brand.logo_url ? (
              <Image
                src={brand.logo_url}
                alt={`Logo ${displayName}`}
                width={40}
                height={40}
                unoptimized
                onError={() => setFailedUrl(brand.logo_url)}
                className="h-full w-full object-cover"
              />
            ) : (
              <span aria-hidden="true">{getInitials(displayName)}</span>
            )}
          </div>
          <p className="truncate text-[16px] leading-[22px] font-bold">
            {displayName}
          </p>
        </div>

        <p className="shrink-0 tabular-nums text-[15px] leading-[22px] font-extrabold">
          {displayBalance} {unitLabel}
        </p>
      </div>

      <div className="relative z-10 flex flex-col gap-2">
        {mode === "points" ? (
          <div className="flex flex-col gap-1">
            <span
              style={{ color: mutedTextColor }}
              className="text-[12px] leading-[16px] font-semibold"
            >
              Saldo pratinjau
            </span>
            <p className="tabular-nums text-[28px] leading-[34px] font-extrabold">
              {displayBalance} poin
            </p>
          </div>
        ) : useCompactStampProgress ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between text-[13px] font-semibold">
              <span>Progres hadiah berikutnya</span>
              <span className="tabular-nums">
                {displayBalance} / {targetCost} stamp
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
            aria-label={`${Math.min(displayBalance, stampSlots)} dari ${stampSlots} stamp terisi`}
            className="grid grid-cols-6 gap-1.5"
          >
            {Array.from({ length: stampSlots }, (_, index) => {
              const filled = index < displayBalance;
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
                    icon={brand.stamp_icon}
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
          {nextReward ? nextReward.name : "Contoh hadiah pertama"}
        </span>
        <span style={{ color: mutedTextColor }} className="shrink-0 tabular-nums">
          {nextReward
            ? `${nextReward.cost} ${unitLabel}`
            : `${targetCost} ${unitLabel}`}
        </span>
      </div>
    </article>
  );
}

export function DualCardPreview({
  collapsibleOnMobile = false,
  defaultOpenOnMobile = false,
  ...cardProps
}: DualCardPreviewProps): ReactElement {
  const [mobileOpen, setMobileOpen] = useState(defaultOpenOnMobile);
  const [show3d, setShow3d] = useState(false);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {collapsibleOnMobile ? (
          <div className="md:hidden">
            <Action
              variant="secondary"
              size="compact"
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? (
                <>
                  <EyeSlashIcon size={18} weight="regular" aria-hidden="true" />
                  <span>Sembunyikan pratinjau</span>
                </>
              ) : (
                <>
                  <EyeIcon size={18} weight="regular" aria-hidden="true" />
                  <span>Lihat pratinjau</span>
                </>
              )}
            </Action>
          </div>
        ) : null}

        <Action
          variant="secondary"
          size="compact"
          onClick={() => setShow3d((prev) => !prev)}
          aria-pressed={show3d}
        >
          <CubeIcon size={18} weight="regular" aria-hidden="true" />
          <span>{show3d ? "Tutup pratinjau 3D" : "Pratinjau 3D"}</span>
        </Action>
      </div>

      {show3d ? (
        <div className="rounded-[20px] border border-[#33312D] bg-[#211F1B] p-4">
          <p className="type-caption mb-2 font-semibold text-[#D4CEC1]">
            Pratinjau kartu 3D (geser untuk memiringkan)
          </p>
          <div className="mx-auto max-w-[360px]">
            <ResultCard
              merchantName={cardProps.merchantName}
              mode={cardProps.mode}
              brand={cardProps.brand}
              preview
              result={{
                transaction_id: "m4-preview",
                kind: "sale",
                state: "committed",
                earned: 3,
                spent: 0,
                balance_before: 0,
                balance_after: cardProps.sampleBalance ?? 3,
                occurred_at: "2026-12-13T10:00:00Z",
                outlet_name: "Pratinjau",
                reward_name: null,
              }}
              announcement="Pratinjau saldo kartu"
            />
          </div>
        </div>
      ) : null}

      <div
        className={[
          "grid grid-cols-1 gap-4 md:grid md:grid-cols-2",
          collapsibleOnMobile && !mobileOpen ? "hidden md:grid" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <div className="flex flex-col gap-2 rounded-[20px] border border-[#33312D] bg-[#211F1B] p-4">
          <span className="type-caption font-semibold text-[#D4CEC1]">
            Di dompet pelanggan (gelap)
          </span>
          <CardPreview {...cardProps} />
        </div>

        <div className="flex flex-col gap-2 rounded-[20px] border border-[var(--divider)] bg-[#FFFCF4] p-4">
          <span className="type-caption font-semibold text-[#58544B]">
            Di layar kedai (terang)
          </span>
          <CardPreview {...cardProps} />
        </div>
      </div>
    </div>
  );
}
