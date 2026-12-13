"use client";

import { CoffeeIcon, SparkleIcon, StarIcon } from "@phosphor-icons/react";
import Image from "next/image";
import { useState, type ReactElement } from "react";
import {
  evaluateCardColorContrast,
  type BrandFoil,
  type ProgramBrand,
  type ProgramMode,
  type StampIcon,
} from "@/shared/client/program-types";
import { getCardInitials } from "@/shared/client/wallet-types";

export interface CardFallbackProps {
  merchantName: string;
  mode: ProgramMode;
  brand: ProgramBrand;
  balance: number;
  animateFoil?: boolean;
  stampDrop?: boolean;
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

function foilGradient(foil: BrandFoil, isLightText: boolean): string {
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

// ponytail: kartu fallback HTML/CSS ringan berasio 1.586:1 tanpa lapisan animasi kompleks
export function CardFallback({
  merchantName,
  mode,
  brand,
  balance,
  animateFoil = false,
  stampDrop = false,
}: CardFallbackProps): ReactElement {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const safeColor = /^#[0-9a-f]{6}$/i.test(brand.card_color)
    ? brand.card_color
    : "#263A2E";
  const contrast = evaluateCardColorContrast(safeColor);
  const isLightText = contrast.textColor === "#FFFCF4";
  const subtleBadgeBg = isLightText
    ? "rgba(255, 252, 244, 0.14)"
    : "rgba(33, 31, 27, 0.12)";
  const slotBorderColor = isLightText
    ? "rgba(255, 252, 244, 0.36)"
    : "rgba(33, 31, 27, 0.34)";

  const displayName = merchantName.trim() || "Nama Kedai";
  const showLogo = Boolean(brand.logo_url && failedUrl !== brand.logo_url);
  const stampSlots = 10;

  return (
    <article
      aria-label={`Kartu ${displayName}`}
      style={{
        backgroundColor: safeColor,
        color: contrast.textColor,
        transition: animateFoil ? "transform 320ms ease-out" : undefined,
      }}
      className="relative flex aspect-[1.586/1] w-full flex-col justify-between overflow-hidden rounded-[20px] p-4 shadow-[0_14px_30px_rgba(0,0,0,0.28)] sm:p-5"
    >
      <div
        aria-hidden="true"
        style={{ backgroundImage: foilGradient(brand.foil, isLightText) }}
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
              <span aria-hidden="true">{getCardInitials(displayName)}</span>
            )}
          </div>
          <p className="truncate text-[16px] leading-[22px] font-bold">
            {displayName}
          </p>
        </div>

        <p
          aria-hidden="true"
          className="shrink-0 tabular-nums text-[15px] leading-[22px] font-extrabold"
        >
          {balance}
        </p>
      </div>

      <div className="relative z-10 flex flex-col gap-2">
        {mode === "points" ? (
          <p
            aria-hidden="true"
            className="tabular-nums text-[28px] leading-[34px] font-extrabold"
          >
            {balance}
          </p>
        ) : balance > 12 ? (
          <div
            aria-hidden="true"
            className="flex items-center justify-between text-[14px] font-bold"
          >
            <span>Progres kartu</span>
            <span className="tabular-nums">{balance}</span>
          </div>
        ) : (
          <div
            role="img"
            aria-label={`${Math.min(balance, stampSlots)} dari ${stampSlots} stamp terisi`}
            className="grid grid-cols-5 gap-1.5"
          >
            {Array.from({ length: stampSlots }, (_, index) => {
              const filled = index < balance;
              const isLatest = stampDrop && index === balance - 1;
              return (
                <span
                  key={index}
                  style={{
                    backgroundColor: filled ? subtleBadgeBg : "transparent",
                    borderColor: slotBorderColor,
                  }}
                  className={[
                    "flex aspect-square items-center justify-center rounded-full border",
                    isLatest ? "scale-105" : "",
                  ].join(" ")}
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
    </article>
  );
}
