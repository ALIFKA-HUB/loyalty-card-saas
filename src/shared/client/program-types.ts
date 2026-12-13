import { formatRupiah } from "@/shared/client/format";

export type ProgramMode = "stamp_receipt" | "stamp_item" | "points";
export type RewardKind = "product" | "upgrade" | "discount";
export type BrandFoil = "sweep" | "fine_lines";
export type StampIcon = "cup" | "bean" | "star";

export interface ProgramBrand {
  logo_path: string | null;
  logo_url: string | null;
  card_color: string;
  foil: BrandFoil;
  stamp_icon: StampIcon;
}

export interface ProgramReward {
  id: string;
  program_id: string;
  name: string;
  kind: RewardKind;
  cost: number;
  discount_idr: number | null;
  active: boolean;
  version: number;
}

export interface ProgramDetail {
  id: string;
  merchant_id: string;
  merchant_name: string;
  merchant_slug: string;
  merchant_state: string;
  mode: ProgramMode;
  step_idr: number | null;
  terms: string;
  brand: ProgramBrand;
  published_at: string | null;
  locked_at: string | null;
  version: number;
  rewards: ProgramReward[];
  active_outlet_count: number;
  join_url: string | null;
}

export interface PublishProgramResult {
  state: "active";
  join_url: string;
  published_at: string;
  version: number;
}

export interface UploadLogoResult {
  logo_path: string;
  logo_url: string;
}

export const MODE_OPTIONS: ReadonlyArray<{
  value: ProgramMode;
  label: string;
  description: string;
}> = [
  {
    value: "stamp_receipt",
    label: "Satu stamp per struk",
    description:
      "Pelanggan mendapat 1 stamp untuk setiap struk pembelian berbayar.",
  },
  {
    value: "stamp_item",
    label: "Satu stamp per item",
    description:
      "Pelanggan mendapat 1 stamp untuk setiap item minuman atau produk memenuhi syarat.",
  },
  {
    value: "points",
    label: "Poin per kelipatan",
    description:
      "Pelanggan mendapat poin berdasarkan kelipatan nominal rupiah belanja.",
  },
];

export const REWARD_KIND_OPTIONS: ReadonlyArray<{
  value: RewardKind;
  label: string;
}> = [
  { value: "product", label: "Produk gratis" },
  { value: "upgrade", label: "Naik ukuran / varian" },
  { value: "discount", label: "Potongan harga (Rp)" },
];

export const FOIL_OPTIONS: ReadonlyArray<{
  value: BrandFoil;
  label: string;
  hint: string;
}> = [
  {
    value: "sweep",
    label: "Sapuan kilau",
    hint: "Gradasi kilau diagonal lembut pada permukaan kartu.",
  },
  {
    value: "fine_lines",
    label: "Garis halus",
    hint: "Tekstur garis diagonal tipis pada permukaan kartu.",
  },
];

export const STAMP_ICON_OPTIONS: ReadonlyArray<{
  value: StampIcon;
  label: string;
}> = [
  { value: "cup", label: "Cangkir" },
  { value: "bean", label: "Biji kopi" },
  { value: "star", label: "Bintang" },
];

export const BRAND_COLOR_PRESETS: ReadonlyArray<{
  hex: string;
  label: string;
}> = [
  { hex: "#263A2E", label: "Hijau Hutan" },
  { hex: "#5A3320", label: "Kopi Panggang" },
  { hex: "#1F2E46", label: "Biru Malam" },
  { hex: "#6B2430", label: "Merah Marun" },
  { hex: "#2E2A26", label: "Arang Hangat" },
  { hex: "#E8B744", label: "Kuning Saffron" },
];

export function describeProgramMode(mode: ProgramMode): string {
  switch (mode) {
    case "stamp_receipt":
      return "Satu stamp per struk";
    case "stamp_item":
      return "Satu stamp per item";
    case "points":
      return "Poin per kelipatan";
  }
}

export function unitLabelForMode(mode: ProgramMode): "stamp" | "poin" {
  return mode === "points" ? "poin" : "stamp";
}

export function describeRewardKind(kind: RewardKind): string {
  switch (kind) {
    case "product":
      return "Produk gratis";
    case "upgrade":
      return "Naik ukuran / varian";
    case "discount":
      return "Potongan harga";
  }
}

export function simulateProgramEarn(
  mode: ProgramMode,
  stepIdr: number | null,
  inputValue: number,
): number {
  if (!Number.isFinite(inputValue) || inputValue <= 0) {
    return 0;
  }
  const integerInput = Math.trunc(inputValue);
  if (mode === "stamp_receipt") {
    return 1;
  }
  if (mode === "stamp_item") {
    return integerInput;
  }
  if (!stepIdr || !Number.isFinite(stepIdr) || stepIdr <= 0) {
    return 0;
  }
  return Math.floor(integerInput / Math.trunc(stepIdr));
}

export function formatRuleSummary(
  mode: ProgramMode,
  stepIdr: number | null,
): string {
  switch (mode) {
    case "stamp_receipt":
      return "1 transaksi berbayar = 1 stamp";
    case "stamp_item":
      return "1 item berbayar = 1 stamp";
    case "points":
      return stepIdr && stepIdr > 0
        ? `Setiap kelipatan ${formatRupiah(stepIdr)} = 1 poin`
        : "Tentukan kelipatan rupiah untuk 1 poin";
  }
}

function linearizeChannel(channel255: number): number {
  const srgb = channel255 / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match?.[1]) {
    return null;
  }
  const value = Number.parseInt(match[1], 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  );
}

function contrastRatio(lumA: number, lumB: number): number {
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

const LIGHT_TEXT_LUM = relativeLuminance("#FFFCF4") ?? 0.97;
const DARK_TEXT_LUM = relativeLuminance("#211F1B") ?? 0.015;

export interface CardContrastEvaluation {
  validHex: boolean;
  textColor: "#FFFCF4" | "#211F1B";
  contrastRatio: number;
  readable: boolean;
}

export function evaluateCardColorContrast(hex: string): CardContrastEvaluation {
  const lum = relativeLuminance(hex);
  if (lum === null) {
    return {
      validHex: false,
      textColor: "#FFFCF4",
      contrastRatio: 0,
      readable: false,
    };
  }

  const lightRatio = contrastRatio(lum, LIGHT_TEXT_LUM);
  const darkRatio = contrastRatio(lum, DARK_TEXT_LUM);
  const useLight = lightRatio >= darkRatio;
  const bestRatio = useLight ? lightRatio : darkRatio;

  return {
    validHex: true,
    textColor: useLight ? "#FFFCF4" : "#211F1B",
    contrastRatio: Math.round(bestRatio * 10) / 10,
    readable: bestRatio >= 4.5,
  };
}
