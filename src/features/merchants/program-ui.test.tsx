import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CardPreview } from "@/features/merchants/card-preview";
import { RulesEditorSection } from "@/features/merchants/program-editors";
import {
  evaluateCardColorContrast,
  simulateProgramEarn,
  type ProgramDetail,
} from "@/shared/client/program-types";

const BASE_PROGRAM: ProgramDetail = {
  id: "11111111-1111-4111-8111-111111111111",
  merchant_id: "22222222-2222-4222-8222-222222222222",
  merchant_name: "Kopi Sela",
  merchant_slug: "kopi-sela",
  merchant_state: "draft",
  mode: "stamp_item",
  step_idr: null,
  terms: "Berlaku untuk pembelian langsung.",
  brand: {
    logo_path: null,
    logo_url: null,
    card_color: "#263A2E",
    foil: "sweep",
    stamp_icon: "cup",
  },
  published_at: null,
  locked_at: null,
  version: 1,
  rewards: [
    {
      id: "33333333-3333-4333-8333-333333333333",
      program_id: "11111111-1111-4111-8111-111111111111",
      name: "Es kopi susu",
      kind: "product",
      cost: 10,
      discount_idr: null,
      active: true,
      version: 1,
    },
  ],
  active_outlet_count: 1,
  join_url: null,
};

describe("T3.2 UI M2-M5 & M8", () => {
  it("simulateProgramEarn: menghitung simulasi receipt, item, dan kelipatan poin", () => {
    expect(simulateProgramEarn("stamp_receipt", null, 3)).toBe(1);
    expect(simulateProgramEarn("stamp_item", null, 3)).toBe(3);
    expect(simulateProgramEarn("points", 5000, 27000)).toBe(5);
    expect(simulateProgramEarn("points", 0, 27000)).toBe(0);
  });

  it("evaluateCardColorContrast: memeriksa rasio kontras 4.5:1 dengan teks putih atau arang", () => {
    const forest = evaluateCardColorContrast("#263A2E");
    expect(forest.readable).toBe(true);
    expect(forest.textColor).toBe("#FFFCF4");

    const saffron = evaluateCardColorContrast("#FFCB50");
    expect(saffron.readable).toBe(true);
    expect(saffron.textColor).toBe("#211F1B");

    const unreadable = evaluateCardColorContrast("#777777");
    expect(unreadable.readable).toBe(false);
  });

  it("CardPreview: merender inisial fallback dan beralih ke progres angka saat target > 12", () => {
    const firstReward = BASE_PROGRAM.rewards[0];
    render(
      <CardPreview
        merchantName="Kopi Sela"
        mode="stamp_item"
        brand={BASE_PROGRAM.brand}
        rewards={
          firstReward
            ? [
                {
                  ...firstReward,
                  cost: 15,
                },
              ]
            : []
        }
        sampleBalance={4}
      />,
    );

    expect(screen.getByText("KS")).toBeInTheDocument();
    expect(screen.getByText("4 / 15 stamp")).toBeInTheDocument();
  });

  it("RulesEditorSection: menampilkan simulasi langsung dan mengunci mode saat locked_at terisi", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();

    const { rerender } = render(
      <RulesEditorSection
        merchantId={BASE_PROGRAM.merchant_id}
        program={BASE_PROGRAM}
        onSaved={onSaved}
      />,
    );

    expect(screen.getByText("Coba 3 item → 3 stamp")).toBeInTheDocument();

    await user.click(screen.getByLabelText(/Poin per kelipatan/i));
    expect(screen.getByText("Rp27.000 → 5 poin")).toBeInTheDocument();

    rerender(
      <RulesEditorSection
        merchantId={BASE_PROGRAM.merchant_id}
        program={{ ...BASE_PROGRAM, locked_at: "2026-12-13T04:00:00Z" }}
        onSaved={onSaved}
      />,
    );

    expect(screen.getByText("Aturan terkunci")).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });
});
