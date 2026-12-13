import { cleanup, render, screen } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  animationFor,
  ResultCard,
  type ResultCardProps,
} from "@/features/card3d/result-card";
import type { TransactionResult } from "@/shared/client/checkout-types";
import type { ProgramBrand } from "@/shared/client/program-types";

const mockCardSceneTriggerContextLoss = vi.hoisted(() => ({
  trigger: null as null | (() => void),
}));

vi.mock("@/features/card3d/card-scene", () => ({
  CardScene: ({
    onContextLost,
    motionPlan,
  }: {
    onContextLost: () => void;
    motionPlan: { durationMs: number };
  }) => {
    mockCardSceneTriggerContextLoss.trigger = onContextLost;
    return (
      <div
        data-testid="mock-card-scene"
        data-duration-ms={String(motionPlan.durationMs)}
      >
        <canvas aria-hidden="true" />
      </div>
    );
  },
}));

const sampleBrand: ProgramBrand = {
  logo_path: null,
  logo_url: null,
  card_color: "#263A2E",
  foil: "sweep",
  stamp_icon: "cup",
};

function makeResult(
  overrides: Partial<TransactionResult> = {},
): TransactionResult {
  return {
    transaction_id: "tx-t71-001",
    kind: "sale",
    state: "committed",
    earned: 3,
    spent: 0,
    balance_before: 9,
    balance_after: 12,
    occurred_at: "2026-12-13T10:00:00Z",
    outlet_name: "Kemang",
    reward_name: null,
    ...overrides,
  };
}

function mockMatchMedia(reduced: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("prefers-reduced-motion") ? reduced : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function mockWebglSupport(supported: boolean) {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    (contextId: string) => {
      if (!supported) {
        return null;
      }
      if (contextId === "webgl2" || contextId === "webgl") {
        return {} as unknown as RenderingContext;
      }
      return null;
    },
  );
}

describe("T7.1 ResultCard & animationFor", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    mockCardSceneTriggerContextLoss.trigger = null;
    mockMatchMedia(false);
    mockWebglSupport(true);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("oncePerTransaction: plays motion at most once per transaction_id and stays within 760ms", () => {
    const result = makeResult({ transaction_id: "tx-once-123", earned: 3 });
    const plan = animationFor(result, false);
    expect(plan.durationMs).toBeGreaterThan(0);
    expect(plan.durationMs).toBeLessThanOrEqual(760);
    expect(plan.stampDrop).toBe(true);
    expect(plan.foilSweep).toBe(true);
    expect(plan.interactiveTilt).toBe(true);

    const props: ResultCardProps = {
      merchantName: "Kopi Sela",
      mode: "stamp_item",
      brand: sampleBrand,
      result,
      actions: <button type="button">Selesai</button>,
    };

    const { unmount } = render(<ResultCard {...props} />);
    const firstRoot = screen.getByTestId("result-card");
    expect(firstRoot.getAttribute("data-animated")).toBe("true");
    unmount();

    // Refresh / polling / sinyal duplikat untuk transaction_id sama tidak mengulang animasi
    render(<ResultCard {...props} />);
    const secondRoot = screen.getByTestId("result-card");
    expect(secondRoot.getAttribute("data-animated")).toBe("false");
  });

  it("noStampAtZero: earned === 0 disables stampDrop while keeping duration <= 760ms", () => {
    const zeroEarn = makeResult({
      transaction_id: "tx-zero-001",
      kind: "claim",
      earned: 0,
      spent: 10,
      balance_before: 12,
      balance_after: 2,
      reward_name: "Es Kopi Susu",
    });

    const plan = animationFor(zeroEarn, false);
    expect(plan.durationMs).toBeLessThanOrEqual(760);
    expect(plan.stampDrop).toBe(false);
    expect(plan.highlightUnits).toBe(0);
  });

  it("reduceMotionStatic: returns static 0ms plan and renders fallback without 3D canvas", () => {
    const result = makeResult({ transaction_id: "tx-reduce-001", earned: 2 });
    const reducedPlan = animationFor(result, true);
    expect(reducedPlan).toEqual({
      durationMs: 0,
      liftFromDeg: 0,
      stampDrop: false,
      foilSweep: false,
      interactiveTilt: false,
      highlightUnits: 2,
    });

    mockMatchMedia(true);
    render(
      <ResultCard
        merchantName="Kopi Sela"
        mode="stamp_item"
        brand={sampleBrand}
        result={result}
        actions={<button type="button">Selesai</button>}
      />,
    );

    const root = screen.getByTestId("result-card");
    expect(root.getAttribute("data-renderer")).toBe("fallback");
    expect(root.getAttribute("data-animated")).toBe("false");
    expect(screen.queryByTestId("mock-card-scene")).toBeNull();
    expect(screen.getByText(/12 stamp/i)).toBeVisible();
    expect(screen.getByRole("button", { name: "Selesai" })).toBeVisible();
  });

  it("contextLossKeepsActions: falls back cleanly on WebGL context loss while keeping balance and action buttons", async () => {
    render(
      <ResultCard
        merchantName="Kopi Sela"
        mode="stamp_item"
        brand={sampleBrand}
        result={makeResult({ transaction_id: "tx-ctx-001", earned: 3 })}
        announcement="Saldo bertambah 3 stamp menjadi 12 stamp."
        actions={
          <div>
            <button type="button">Selesai</button>
            <button type="button">Riwayat</button>
          </div>
        }
      />,
    );

    expect(await screen.findByTestId("mock-card-scene")).toBeVisible();
    expect(mockCardSceneTriggerContextLoss.trigger).not.toBeNull();
    mockCardSceneTriggerContextLoss.trigger?.();

    const root = await screen.findByTestId("result-card");
    expect(root.getAttribute("data-renderer")).toBe("fallback");
    expect(screen.getByText(/12 stamp/i)).toBeVisible();
    expect(screen.getByRole("button", { name: "Selesai" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Riwayat" })).toBeEnabled();
  });

  it("noCanvasOnCashier: cashier routes and checkout components contain zero three/r3f/card3d imports", () => {
    const cashierFiles = [
      "src/app/(staff)/cashier/page.tsx",
      "src/app/(staff)/cashier/[scan]/page.tsx",
      "src/app/(staff)/cashier/[scan]/done/page.tsx",
      "src/features/checkout/cashier-scanner-view.tsx",
      "src/features/checkout/cashier-checkout-view.tsx",
      "src/features/checkout/cashier-done-view.tsx",
    ];

    for (const relPath of cashierFiles) {
      const fullPath = path.resolve(process.cwd(), relPath);
      const source = fs.readFileSync(fullPath, "utf8");
      expect(source).not.toMatch(
        /from\s+["'](?:three|@react-three\/|@\/features\/card3d)/,
      );
      expect(source).not.toMatch(/<canvas/i);
    }
  });
});
