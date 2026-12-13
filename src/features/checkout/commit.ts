import "server-only";
import { z } from "zod";
import { requireVerified, type Actor } from "@/features/identity/session";
import type { RpcExecutionContext } from "@/features/merchants/staff";
import { readScan } from "@/features/checkout/scan";
import type {
  TransactionDetail,
  TransactionKind,
  TransactionPurchaseInput,
  TransactionResult,
} from "@/shared/client/checkout-types";
import { AppHttpError, type ErrorCode } from "@/shared/server/http";
import {
  hashCanonicalRequest,
  parseRpcError,
} from "@/shared/server/idempotency";
import type { Json } from "@/shared/supabase/database.types";
import { createSupabaseServerClient } from "@/shared/supabase/server";

export { readScan };

const uuidSchema = z.string().uuid("ID tidak valid.");

const RECEIPT_REGEX = /^[A-Z0-9._/-]{1,64}$/;

const purchaseSchema = z.union([
  z
    .object({
      eligible_receipt: z.literal(true),
    })
    .strict(),
  z
    .object({
      eligible_items: z
        .number()
        .int("Jumlah item memenuhi syarat harus bilangan bulat.")
        .min(1, "Jumlah item minimal 1.")
        .max(1000, "Jumlah item maksimal 1000."),
    })
    .strict(),
  z
    .object({
      eligible_idr: z
        .number()
        .int("Nominal rupiah memenuhi syarat harus bilangan bulat.")
        .min(1, "Nominal rupiah minimal 1.")
        .max(100000000, "Nominal rupiah maksimal 100.000.000."),
    })
    .strict(),
]);

export const createSaleSchema = z
  .object({
    scan_id: z.string().uuid("ID sesi scan tidak valid."),
    receipt: z
      .string({ error: "Nomor struk wajib diisi." })
      .transform((value) => value.trim().toUpperCase())
      .refine(
        (value) => RECEIPT_REGEX.test(value),
        "Nomor struk harus 1 hingga 64 karakter huruf, angka, titik, garis bawah, garis miring, atau tanda hubung tanpa spasi.",
      ),
    purchase: purchaseSchema,
  })
  .strict();

export type SaleInput = z.infer<typeof createSaleSchema>;

const VALID_ERROR_CODES = new Set<ErrorCode>([
  "INVALID_INPUT",
  "INVALID_PURCHASE",
  "AUTH_REQUIRED",
  "VERIFICATION_REQUIRED",
  "FORBIDDEN",
  "NOT_FOUND",
  "SCAN_INVALID",
  "SCAN_USED",
  "SCAN_BUSY",
  "STALE_VERSION",
  "REWARD_CHANGED",
  "RECEIPT_DUPLICATE",
  "ALREADY_REVERSED",
  "IDEMPOTENCY_CONFLICT",
  "INSUFFICIENT_BALANCE",
  "PROGRAM_LOCKED",
  "OUTLET_INACTIVE",
  "REDEMPTION_ONLY",
  "SCAN_EXPIRED",
  "INVITE_EXPIRED",
  "MERGE_EXPIRED",
  "PROGRAM_ARCHIVED",
  "RATE_LIMITED",
  "STATUS_UNKNOWN",
  "INTERNAL_ERROR",
]);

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

function parseTransactionResult(raw: unknown): TransactionResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      "Format hasil transaksi tidak valid.",
    );
  }
  const obj = raw as Record<string, unknown>;
  const kind = obj.kind as TransactionKind;
  return {
    transaction_id: String(obj.transaction_id),
    kind,
    state: "committed",
    earned: assertSafeInteger(obj.earned, "earned"),
    spent: assertSafeInteger(obj.spent, "spent"),
    balance_before: assertSafeInteger(obj.balance_before, "balance_before"),
    balance_after: assertSafeInteger(obj.balance_after, "balance_after"),
    occurred_at: String(obj.occurred_at),
    outlet_name: String(obj.outlet_name),
    reward_name:
      typeof obj.reward_name === "string" ? obj.reward_name : null,
  };
}

interface RpcEnvelope {
  replayed?: boolean;
  status?: number;
  data?: unknown;
  error?: {
    code?: string;
    message?: string;
    field?: string;
  };
}

export async function commitSale(
  actor: Actor,
  input: SaleInput,
  idempotencyKey: string,
  context: RpcExecutionContext = {},
): Promise<TransactionResult> {
  requireVerified(actor);

  const normalizedInput: {
    scan_id: string;
    receipt: string;
    purchase: Exclude<TransactionPurchaseInput, null>;
  } = createSaleSchema.parse(input);

  const parsedKey = uuidSchema.parse(idempotencyKey);
  const supabase = context.supabase ?? (await createSupabaseServerClient());
  const requestId = context.requestId ?? crypto.randomUUID();
  const requestHash = hashCanonicalRequest("tx.commit_sale", normalizedInput);

  const { data, error } = await supabase.rpc("rpc_tx_commit_sale", {
    p_scan_id: normalizedInput.scan_id,
    p_receipt: normalizedInput.receipt,
    p_purchase: normalizedInput.purchase as unknown as Json,
    p_idempotency_key: parsedKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as RpcEnvelope | null;
  if (!envelope || typeof envelope !== "object") {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      "Respons server transaksi tidak valid.",
    );
  }

  if (envelope.error) {
    const rawCode = envelope.error.code as ErrorCode | undefined;
    const code: ErrorCode =
      rawCode && VALID_ERROR_CODES.has(rawCode) ? rawCode : "INTERNAL_ERROR";
    const status = typeof envelope.status === "number" ? envelope.status : 409;
    const message =
      envelope.error.message ?? "Transaksi tidak dapat diproses.";
    throw new AppHttpError(status, code, message, {
      fields: envelope.error.field
        ? { [envelope.error.field]: message }
        : undefined,
    });
  }

  return parseTransactionResult(envelope.data);
}

export async function getTransactionDetail(
  actor: Actor,
  transactionId: string,
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<TransactionDetail> {
  requireVerified(actor);

  const parsedId = uuidSchema.safeParse(transactionId);
  if (!parsedId.success) {
    throw new AppHttpError(404, "NOT_FOUND", "Transaksi tidak ditemukan.");
  }

  const supabase = context.supabase ?? (await createSupabaseServerClient());
  const { data, error } = await supabase.rpc("rpc_tx_get_detail", {
    p_transaction_id: parsedId.data,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const obj = data as Record<string, unknown> | null;
  if (!obj || typeof obj !== "object") {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      "Format rincian transaksi tidak valid.",
    );
  }

  const base = parseTransactionResult(obj);
  const rawSnapshot = obj.snapshot;
  const snapshot =
    rawSnapshot && typeof rawSnapshot === "object" && !Array.isArray(rawSnapshot)
      ? (rawSnapshot as Record<string, unknown>)
      : {};

  return {
    ...base,
    receipt: typeof obj.receipt === "string" ? obj.receipt : null,
    business_date: String(obj.business_date),
    reversed: Boolean(obj.reversed),
    snapshot,
  };
}
