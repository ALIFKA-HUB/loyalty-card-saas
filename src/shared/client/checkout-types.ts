import type { ProgramMode, RewardKind } from "@/shared/client/program-types";

export type ScanPurpose = "earn" | "redeem";
export type ScanState =
  | "open"
  | "claimed"
  | "committed"
  | "cancelled"
  | "expired";

export interface IssuedScan {
  id: string;
  qr_payload: string | null;
  backup_code: string | null;
  expires_at: string;
  purpose: ScanPurpose;
  cost: number | null;
}

export interface ClaimedScanReward {
  id: string;
  name: string;
  kind: RewardKind;
  cost: number;
  discount_idr: number | null;
}

export interface ClaimedScan {
  id: string;
  purpose: ScanPurpose;
  mode: ProgramMode;
  step_idr: number | null;
  reward: ClaimedScanReward | null;
  balance: number;
  claim_until: string;
}

export interface CashierClaimedScanDetail extends ClaimedScan {
  state: "claimed" | "committed";
  outlet_id: string;
  outlet_name: string;
  merchant_id: string;
  merchant_name: string;
}

export interface ActiveCardScan {
  id: string;
  state: "claimed";
  expires_at: string;
  claim_until: string;
}

export type TransactionKind = "sale" | "claim" | "reversal";

export interface TransactionResult {
  transaction_id: string;
  kind: TransactionKind;
  state: "committed";
  earned: number;
  spent: number;
  balance_before: number;
  balance_after: number;
  occurred_at: string;
  outlet_name: string;
  reward_name: string | null;
}

export interface TransactionDetail extends TransactionResult {
  receipt: string | null;
  business_date: string;
  reversed: boolean;
  snapshot: Record<string, unknown>;
}

export type TransactionPurchaseInput =
  | { eligible_receipt: true }
  | { eligible_items: number }
  | { eligible_idr: number }
  | null;

export interface ScanStatus {
  id: string;
  state: ScanState;
  expires_at: string;
  claim_until: string | null;
  result: TransactionResult | null;
}

export interface CancelledScan {
  id: string;
  state: "cancelled";
}

export interface CashierOutletOption {
  id: string;
  merchant_id: string;
  merchant_name: string;
  name: string;
  timezone: "Asia/Jakarta" | "Asia/Makassar" | "Asia/Jayapura";
  state: "draft" | "active" | "stopped" | "redemption_only";
}
