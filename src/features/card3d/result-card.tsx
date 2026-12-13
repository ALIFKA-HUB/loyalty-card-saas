"use client";

import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import { CardFallback } from "@/features/card3d/card-fallback";
import type { TransactionResult } from "@/shared/client/checkout-types";
import {
  unitLabelForMode,
  type ProgramBrand,
  type ProgramMode,
} from "@/shared/client/program-types";

export interface MotionPlan {
  durationMs: number;
  liftFromDeg: number;
  stampDrop: boolean;
  foilSweep: boolean;
  interactiveTilt: boolean;
  highlightUnits: number;
}

export interface ResultCardProps {
  merchantName: string;
  mode: ProgramMode;
  brand: ProgramBrand;
  result: TransactionResult;
  preview?: boolean;
  actions?: ReactNode;
  announcement?: string;
}

export function animationFor(
  result: Pick<TransactionResult, "earned" | "spent" | "kind">,
  reducedMotion: boolean,
): MotionPlan {
  if (reducedMotion) {
    return {
      durationMs: 0,
      liftFromDeg: 0,
      stampDrop: false,
      foilSweep: false,
      interactiveTilt: false,
      highlightUnits: result.earned,
    };
  }

  return {
    durationMs: 760,
    liftFromDeg: 6,
    stampDrop: result.earned > 0,
    foilSweep: true,
    interactiveTilt: true,
    highlightUnits: result.earned,
  };
}

const PLAYED_STORAGE_KEY = "lc_card3d_played_tx";
const playedInMemory = new Set<string>();

function hasPlayedTransaction(txId: string): boolean {
  if (!txId) {
    return true;
  }
  try {
    const raw = window.sessionStorage.getItem(PLAYED_STORAGE_KEY);
    if (!raw) {
      return false;
    }
    const list = JSON.parse(raw) as unknown;
    return Array.isArray(list) && list.includes(txId);
  } catch {
    return playedInMemory.has(txId);
  }
}

function markTransactionPlayed(txId: string): void {
  if (!txId) {
    return;
  }
  playedInMemory.add(txId);
  try {
    const raw = window.sessionStorage.getItem(PLAYED_STORAGE_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    const next = Array.isArray(list)
      ? Array.from(new Set([...list.map(String), txId])).slice(-50)
      : [txId];
    window.sessionStorage.setItem(PLAYED_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Abaikan kegagalan sessionStorage di mode privat.
  }
}

function detectWebglSupport(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(
      canvas.getContext("webgl2") || canvas.getContext("webgl"),
    );
  } catch {
    return false;
  }
}

function subscribeNoop(): () => void {
  return () => {};
}

function subscribeReducedMotion(onChange: () => void): () => void {
  if (typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
  mql.addEventListener("change", onChange);
  return () => {
    mql.removeEventListener("change", onChange);
  };
}

function getReducedMotionSnapshot(): boolean {
  if (typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const LazyCardScene = dynamic(
  () => import("@/features/card3d/card-scene").then((m) => m.CardScene),
  { ssr: false },
);

export function ResultCard({
  merchantName,
  mode,
  brand,
  result,
  preview = false,
  actions,
  announcement,
}: ResultCardProps): ReactElement {
  const isClient = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    () => false,
  );

  const [contextLost, setContextLost] = useState(false);

  const webglSupported = isClient ? detectWebglSupport() : false;
  const useWebgl = isClient && webglSupported && !reducedMotion && !contextLost;
  const motionPlan = animationFor(result, reducedMotion);

  // ponytail: simpan keputusan animasi per transaction_id agar refresh/signal duplikat tidak mengulang animasi
  const [alreadyPlayedAtMount] = useState<boolean>(() => {
    if (typeof window === "undefined") {
      return false;
    }
    return hasPlayedTransaction(result.transaction_id);
  });

  const shouldAnimate =
    isClient &&
    !reducedMotion &&
    !preview &&
    !alreadyPlayedAtMount &&
    motionPlan.durationMs > 0;

  useEffect(() => {
    if (shouldAnimate) {
      markTransactionPlayed(result.transaction_id);
    }
  }, [result.transaction_id, shouldAnimate]);

  const handleContextLost = useCallback(() => {
    setContextLost(true);
  }, []);

  const unitLabel = unitLabelForMode(mode);
  const hasBalanceInAnnouncement = Boolean(
    announcement &&
    announcement
      .toLowerCase()
      .includes(`${result.balance_after} ${unitLabel}`.toLowerCase()),
  );

  return (
    <div
      data-testid="result-card"
      data-renderer={useWebgl ? "3d" : "fallback"}
      data-animated={shouldAnimate ? "true" : "false"}
      data-duration-ms={String(motionPlan.durationMs)}
      className="flex flex-col gap-4"
    >
      <div className="relative">
        {useWebgl ? (
          <LazyCardScene
            merchantName={merchantName}
            mode={mode}
            brand={brand}
            balance={result.balance_after}
            motionPlan={motionPlan}
            animateOnce={shouldAnimate}
            onContextLost={handleContextLost}
          />
        ) : (
          <CardFallback
            merchantName={merchantName}
            mode={mode}
            brand={brand}
            balance={result.balance_after}
            animateFoil={shouldAnimate && motionPlan.foilSweep}
            stampDrop={shouldAnimate && motionPlan.stampDrop}
          />
        )}
      </div>

      <div
        aria-live="polite"
        className="flex items-center justify-between gap-3 rounded-[16px] border border-[var(--divider)] bg-[var(--surface)] px-4 py-3"
      >
        <span className="text-[15px] font-semibold text-[var(--secondary)]">
          {announcement ?? "Saldo kartu"}
        </span>
        {!hasBalanceInAnnouncement ? (
          <span className="shrink-0 tabular-nums text-[18px] font-extrabold text-[var(--text)]">
            {result.balance_after} {unitLabel}
          </span>
        ) : null}
      </div>

      {actions ? <div className="flex flex-col gap-3">{actions}</div> : null}
    </div>
  );
}
