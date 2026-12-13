import "server-only";
import { z } from "zod";
import type { Actor } from "@/features/identity/session";
import type { RpcExecutionContext } from "@/features/merchants/staff";
import type { TransactionKind } from "@/shared/client/checkout-types";
import { AppHttpError } from "@/shared/server/http";
import {
  decodeCursor,
  encodeCursor,
  parsePageLimit,
  parseRpcError,
} from "@/shared/server/idempotency";
import { createSupabaseServerClient } from "@/shared/supabase/server";

const uuidSchema = z.string().uuid("ID kartu tidak valid.");

export interface WalletHistoryItem {
  transaction_id: string;
  occurred_at: string;
  outlet_name: string;
  earned: number;
  spent: number;
  kind: TransactionKind;
  reward_name: string | null;
  reversed: boolean;
}

export interface WalletHistoryPage {
  items: WalletHistoryItem[];
  nextCursor: string | null;
}

function assertSafeInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      `Nilai ${label} melebihi batas bilangan aman.`,
    );
  }
  return value;
}

export async function listCardHistory(
  actor: Actor,
  membershipId: string,
  options: {
    cursor?: string | null;
    limit?: string | null;
  } = {},
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<WalletHistoryPage> {
  if (!actor.user_id) {
    throw new AppHttpError(
      401,
      "AUTH_REQUIRED",
      "Silakan masuk untuk melihat riwayat kartu.",
    );
  }

  const parsedId = uuidSchema.safeParse(membershipId);
  if (!parsedId.success) {
    throw new AppHttpError(404, "NOT_FOUND", "Kartu tidak ditemukan.");
  }

  const decodedCursor = decodeCursor(options.cursor ?? null);
  const limit = parsePageLimit(options.limit ?? null);
  const supabase = context.supabase ?? (await createSupabaseServerClient());

  const { data, error } = await supabase.rpc("rpc_wallet_card_history", {
    p_membership_id: parsedId.data,
    p_cursor_occurred_at: decodedCursor?.created_at ?? undefined,
    p_cursor_id: decodedCursor?.id ?? undefined,
    p_limit: limit,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const payload = data as {
    items?: unknown[];
    has_more?: boolean;
    last_occurred_at?: string | null;
    last_id?: string | null;
  } | null;

  const rawItems = Array.isArray(payload?.items) ? payload.items : [];
  const items: WalletHistoryItem[] = rawItems.map((entry) => {
    const row = entry as Record<string, unknown>;
    return {
      transaction_id: String(row.transaction_id),
      occurred_at: String(row.occurred_at),
      outlet_name: String(row.outlet_name),
      earned: assertSafeInteger(row.earned, "earned"),
      spent: assertSafeInteger(row.spent, "spent"),
      kind: row.kind as TransactionKind,
      reward_name:
        typeof row.reward_name === "string" ? row.reward_name : null,
      reversed: Boolean(row.reversed),
    };
  });

  const nextCursor =
    payload?.has_more && payload.last_occurred_at && payload.last_id
      ? encodeCursor({
          created_at: payload.last_occurred_at,
          id: payload.last_id,
        })
      : null;

  return { items, nextCursor };
}
