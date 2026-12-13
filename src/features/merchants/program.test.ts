import { describe, expect, it } from "vitest";
import {
  brandSchema,
  contrastRatio,
  pickReadableTextColor,
  validateBrandColorReadability,
} from "./brand";
import { createProgramSchema, previewEarn } from "./program";

describe("T3.2 program rules & brand validation", () => {
  it("receiptThreeIsOne: mode stamp_receipt selalu menghasilkan 1 terlepas dari nilai transaksi", () => {
    expect(
      previewEarn(
        { mode: "stamp_receipt", step_idr: null },
        { eligible_receipt: true },
      ),
    ).toBe(1);
  });

  it("itemsThreeIsThree: mode stamp_item menghasilkan jumlah item yang memenuhi syarat", () => {
    expect(
      previewEarn(
        { mode: "stamp_item", step_idr: null },
        { eligible_items: 3 },
      ),
    ).toBe(3);
  });

  it("points27000IsFive: mode points dengan kelipatan Rp5.000 atas Rp27.000 menghasilkan 5 poin", () => {
    expect(
      previewEarn(
        { mode: "points", step_idr: 5000 },
        { eligible_idr: 27000 },
      ),
    ).toBe(5);
  });

  it("zeroStepRejected: kelipatan 0 atau negatif ditolak untuk mode points", () => {
    const zeroResult = createProgramSchema.safeParse({
      merchant_id: "20000000-0000-4000-8000-000000000001",
      mode: "points",
      step_idr: 0,
      terms: "Belanja Rp5.000 dapat 1 poin.",
    });
    expect(zeroResult.success).toBe(false);

    const negativeResult = createProgramSchema.safeParse({
      merchant_id: "20000000-0000-4000-8000-000000000001",
      mode: "points",
      step_idr: -1000,
      terms: "Belanja kelipatan rupiah.",
    });
    expect(negativeResult.success).toBe(false);

    expect(() =>
      previewEarn({ mode: "points", step_idr: 0 }, { eligible_idr: 27000 }),
    ).toThrow();
  });

  it("validates brand hex 6 digit, kontras 4.5:1, foil, dan stamp_icon", () => {
    expect(contrastRatio("#211F1B", "#FFFCF4")).toBeGreaterThan(10);
    expect(pickReadableTextColor("#211F1B")).toBe("#FFFCF4");
    expect(pickReadableTextColor("#FFCB50")).toBe("#211F1B");

    // Warna abu-abu tengah gagal kontras 4.5:1 baik terhadap #FFFCF4 maupun #211F1B
    expect(validateBrandColorReadability("#808080")).toBe(false);
    expect(
      brandSchema.safeParse({
        logo_path: null,
        card_color: "#808080",
        foil: "sweep",
        stamp_icon: "cup",
      }).success,
    ).toBe(false);

    // Hex invalid (3 digit) atau foil/icon invalid ditolak
    expect(
      brandSchema.safeParse({
        logo_path: null,
        card_color: "#FFF",
        foil: "sweep",
        stamp_icon: "cup",
      }).success,
    ).toBe(false);

    expect(
      brandSchema.safeParse({
        logo_path: null,
        card_color: "#1B4332",
        foil: "glitter",
        stamp_icon: "cup",
      }).success,
    ).toBe(false);

    expect(
      brandSchema.safeParse({
        logo_path: null,
        card_color: "#1B4332",
        foil: "fine_lines",
        stamp_icon: "leaf",
      }).success,
    ).toBe(false);

    // Kombinasi valid diterima
    expect(
      brandSchema.safeParse({
        logo_path: null,
        card_color: "#1B4332",
        foil: "fine_lines",
        stamp_icon: "bean",
      }).success,
    ).toBe(true);
  });
});
