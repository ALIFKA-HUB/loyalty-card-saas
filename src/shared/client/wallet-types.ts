import type {
  ProgramBrand,
  ProgramMode,
  ProgramReward,
  RewardKind,
} from "@/shared/client/program-types";

export type CardState = "active" | "closing" | "archived";

export interface CardNextReward {
  id: string;
  name: string;
  kind: RewardKind;
  cost: number;
  discount_idr: number | null;
}

export interface Card {
  id: string;
  merchant_id: string;
  merchant_name: string;
  brand: ProgramBrand;
  mode: ProgramMode;
  balance: number;
  state: CardState;
  last_activity_at: string;
  next_reward: CardNextReward | null;
  redeem_until: string | null;
  closing_outlet?: { id: string; name: string } | null;
}

export interface WalletResponse {
  is_guest: boolean;
  cards: Card[];
  archived: Card[];
}

export interface CardDetailResponse {
  card: Card;
  rewards: Omit<ProgramReward, "program_id">[];
  terms: string;
  closing_outlet: { id: string; name: string } | null;
  redeem_until: string | null;
}

export interface PublicProgramProfile {
  merchant_id: string;
  merchant_name: string;
  slug: string;
  state: CardState;
  brand: ProgramBrand;
  mode: ProgramMode;
  step_idr: number | null;
  terms: string;
  rewards: Omit<ProgramReward, "program_id">[];
  redeem_until?: string | null;
  closing_outlet_name?: string | null;
}

export function getCardInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return "KS";
  }
  const first = words[0]?.[0] ?? "K";
  const second = words[1]?.[0] ?? words[0]?.[1] ?? "";
  return `${first}${second}`.toUpperCase();
}

export interface MergeIntentCreated {
  id: string;
  expires_at: string;
}

export interface MergePreviewCard {
  merchant_id: string;
  merchant_name: string;
  mode: ProgramMode;
  source: number;
  target: number;
  result: number;
}

export interface MergePreview {
  id: string;
  version: number;
  expires_at: string;
  target_email: string | null;
  cards: MergePreviewCard[];
}

export interface MergeConfirmResult {
  merged_count: number;
  cards: Card[];
}

export interface MergeCancelResult {
  state: "cancelled";
}

export interface WalletHistoryItem {
  transaction_id: string;
  occurred_at: string;
  outlet_name: string;
  earned: number;
  spent: number;
  kind: "sale" | "claim" | "reversal";
  reward_name: string | null;
  reversed: boolean;
}
