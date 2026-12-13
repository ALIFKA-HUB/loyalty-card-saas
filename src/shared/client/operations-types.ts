import type { TransactionKind, TransactionResult } from "@/shared/client/checkout-types";

export interface MerchantTransactionRow {
  transaction_id: string;
  kind: TransactionKind;
  occurred_at: string;
  business_date: string;
  outlet_id: string;
  outlet_name: string;
  receipt: string | null;
  paid: boolean;
  earned: number;
  spent: number;
  reward_name: string | null;
  actor_label: string;
  reason: string | null;
  reversal_of: string | null;
  reversed: boolean;
}

export interface ReviewCaseOpened {
  case_id: string;
  state: "open" | "resolved";
}

export type ReverseTransactionResult = TransactionResult | ReviewCaseOpened;

export interface AdminCaseItem {
  id: string;
  transaction_id: string;
  merchant_id: string;
  merchant_name: string;
  outlet_name: string;
  receipt: string | null;
  transaction_kind: TransactionKind;
  earned: number;
  spent: number;
  reason: string;
  state: "open" | "resolved";
  resolution: string | null;
  resolved_at: string | null;
  version: number;
  created_at: string;
}

export function isReviewCaseOpened(
  value: ReverseTransactionResult,
): value is ReviewCaseOpened {
  return "case_id" in value;
}

export function describeTransactionKind(kind: TransactionKind): string {
  switch (kind) {
    case "sale":
      return "Penjualan";
    case "claim":
      return "Klaim susulan";
    case "reversal":
      return "Pembatalan";
  }
}
