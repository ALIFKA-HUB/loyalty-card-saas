import "server-only";
import { z } from "zod";
import { requireVerified, type Actor } from "@/features/identity/session";
import type { RpcExecutionContext } from "@/features/merchants/staff";
import type { TransactionKind, TransactionResult } from "@/shared/client/checkout-types";
import { AppHttpError, type ErrorCode } from "@/shared/server/http";
import {
  decodeCursor,
  encodeCursor,
  hashCanonicalRequest,
  parsePageLimit,
  parseRpcError,
} from "@/shared/server/idempotency";
import type { Json } from "@/shared/supabase/database.types";
import { createSupabaseServerClient } from "@/shared/supabase/server";

const uuidSchema = z.string().uuid("ID tidak valid.");
const dateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD.");

const purchaseSchema = z.union([
  z.object({ eligible_receipt: z.literal(true) }).strict(),
  z
    .object({
      eligible_items: z.number().int("Jumlah item harus bilangan bulat.").min(1).max(1000),
    })
    .strict(),
  z
    .object({
      eligible_idr: z
        .number()
        .int("Nominal rupiah harus bilangan bulat.")
        .min(1)
        .max(100000000),
    })
    .strict(),
]);

export const createLateClaimSchema = z
  .object({
    scan_id: z.string().uuid("ID sesi scan tidak valid."),
    outlet_id: z.string().uuid("ID outlet tidak valid.").optional(),
    receipt: z
      .string({ error: "Nomor struk wajib diisi." })
      .transform((v) => v.trim().toUpperCase())
      .refine(
        (v) => /^[A-Z0-9._/-]{1,64}$/.test(v),
        "Nomor struk harus 1 hingga 64 karakter huruf, angka, titik, garis bawah, garis miring, atau tanda hubung tanpa spasi.",
      ),
    purchase: purchaseSchema,
    occurred_at: z
      .string({ error: "Waktu transaksi asli wajib diisi." })
      .refine((v) => !Number.isNaN(Date.parse(v)), "Format waktu ISO-8601 tidak valid."),
    reason: z
      .string({ error: "Alasan klaim susulan wajib diisi." })
      .transform((v) => v.trim())
      .refine((v) => v.length >= 3 && v.length <= 500, "Alasan harus 3 hingga 500 karakter."),
  })
  .strict();

export const reverseTransactionSchema = z
  .object({
    reason: z
      .string({ error: "Alasan pembatalan wajib diisi." })
      .transform((v) => v.trim())
      .refine((v) => v.length >= 3 && v.length <= 500, "Alasan harus 3 hingga 500 karakter."),
  })
  .strict();

export const resolveCaseSchema = z
  .object({
    resolution: z
      .string({ error: "Catatan keputusan wajib diisi." })
      .transform((v) => v.trim())
      .refine(
        (v) => v.length >= 3 && v.length <= 1000,
        "Catatan keputusan harus 3 hingga 1000 karakter.",
      ),
    version: z
      .number({ error: "Versi kasus wajib disertakan." })
      .int("Versi kasus harus bilangan bulat.")
      .min(1, "Versi kasus minimal 1."),
  })
  .strict();

export type LateClaimInput = z.infer<typeof createLateClaimSchema>;
export type ResolveCaseInput = z.infer<typeof resolveCaseSchema>;

export interface ReviewCaseOpened {
  case_id: string;
  state: "open" | "resolved";
}

export interface ReviewCaseItem {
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

export interface MerchantTransactionItem {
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

export type ReverseOutcome =
  | { status: 200; data: TransactionResult }
  | { status: 202; data: ReviewCaseOpened };

interface RpcEnvelope {
  replayed?: boolean;
  status?: number;
  data?: unknown;
  error?: { code?: string; message?: string; field?: string };
}

const VALID_CODES = new Set<ErrorCode>([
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
  "PROGRAM_ARCHIVED",
  "INTERNAL_ERROR",
]);

function safeInt(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new AppHttpError(500, "INTERNAL_ERROR", `Nilai ${label} melebihi batas aman.`);
  }
  return value;
}

// ponytail: satu helper pembongkar amplop RPC dipakai bersama di modul koreksi
function unwrapEnvelope(raw: unknown): { status: number; data: unknown } {
  const env = raw as RpcEnvelope | null;
  if (!env || typeof env !== "object") {
    throw new AppHttpError(500, "INTERNAL_ERROR", "Respons server tidak valid.");
  }
  if (env.error) {
    const rawCode = env.error.code as ErrorCode | undefined;
    const code: ErrorCode = rawCode && VALID_CODES.has(rawCode) ? rawCode : "INTERNAL_ERROR";
    const message = env.error.message ?? "Permintaan gagal diproses.";
    throw new AppHttpError(typeof env.status === "number" ? env.status : 409, code, message, {
      fields: env.error.field ? { [env.error.field]: message } : undefined,
    });
  }
  return { status: typeof env.status === "number" ? env.status : 200, data: env.data };
}

function parseResult(raw: unknown): TransactionResult {
  const obj = raw as Record<string, unknown>;
  return {
    transaction_id: String(obj.transaction_id),
    kind: obj.kind as TransactionKind,
    state: "committed",
    earned: safeInt(obj.earned, "earned"),
    spent: safeInt(obj.spent, "spent"),
    balance_before: safeInt(obj.balance_before, "balance_before"),
    balance_after: safeInt(obj.balance_after, "balance_after"),
    occurred_at: String(obj.occurred_at),
    outlet_name: String(obj.outlet_name),
    reward_name: typeof obj.reward_name === "string" ? obj.reward_name : null,
  };
}

function parseReviewCase(raw: unknown): ReviewCaseItem {
  const r = raw as Record<string, unknown>;
  return {
    id: String(r.id),
    transaction_id: String(r.transaction_id),
    merchant_id: String(r.merchant_id),
    merchant_name: String(r.merchant_name),
    outlet_name: String(r.outlet_name),
    receipt: typeof r.receipt === "string" ? r.receipt : null,
    transaction_kind: r.transaction_kind as TransactionKind,
    earned: safeInt(r.earned, "earned"),
    spent: safeInt(r.spent, "spent"),
    reason: String(r.reason),
    state: r.state as "open" | "resolved",
    resolution: typeof r.resolution === "string" ? r.resolution : null,
    resolved_at: typeof r.resolved_at === "string" ? r.resolved_at : null,
    version: safeInt(r.version, "version"),
    created_at: String(r.created_at),
  };
}

export async function createLateClaim(
  actor: Actor,
  input: LateClaimInput,
  idempotencyKey: string,
  context: RpcExecutionContext = {},
): Promise<TransactionResult> {
  requireVerified(actor);
  const parsed = createLateClaimSchema.parse(input);
  const key = uuidSchema.parse(idempotencyKey);
  const supabase = context.supabase ?? (await createSupabaseServerClient());
  const requestId = context.requestId ?? crypto.randomUUID();
  const requestHash = hashCanonicalRequest("tx.late_claim", parsed);

  const { data, error } = await supabase.rpc("rpc_tx_late_claim", {
    p_scan_id: parsed.scan_id,
    p_receipt: parsed.receipt,
    p_purchase: parsed.purchase as unknown as Json,
    p_occurred_at: new Date(parsed.occurred_at).toISOString(),
    p_reason: parsed.reason,
    p_outlet_id: parsed.outlet_id ?? undefined,
    p_idempotency_key: key,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }
  const env = unwrapEnvelope(data);
  return parseResult(env.data);
}

export async function reverseSale(
  actor: Actor,
  transactionId: string,
  reason: string,
  idempotencyKey: string,
  context: RpcExecutionContext = {},
): Promise<ReverseOutcome> {
  requireVerified(actor);
  const txId = uuidSchema.safeParse(transactionId);
  if (!txId.success) {
    throw new AppHttpError(404, "NOT_FOUND", "Transaksi tidak ditemukan.");
  }
  const parsedBody = reverseTransactionSchema.parse({ reason });
  const key = uuidSchema.parse(idempotencyKey);
  const supabase = context.supabase ?? (await createSupabaseServerClient());
  const requestId = context.requestId ?? crypto.randomUUID();
  const requestHash = hashCanonicalRequest("tx.reverse", {
    transaction_id: txId.data,
    reason: parsedBody.reason,
  });

  const { data, error } = await supabase.rpc("rpc_tx_reverse", {
    p_transaction_id: txId.data,
    p_reason: parsedBody.reason,
    p_idempotency_key: key,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }
  const env = unwrapEnvelope(data);
  if (env.status === 202) {
    const c = env.data as Record<string, unknown>;
    return {
      status: 202,
      data: {
        case_id: String(c.case_id),
        state: c.state as "open" | "resolved",
      },
    };
  }
  return { status: 200, data: parseResult(env.data) };
}

export async function listMerchantTransactions(
  actor: Actor,
  merchantId: string,
  filters: {
    outletId?: string | null;
    receipt?: string | null;
    from?: string | null;
    to?: string | null;
    cursor?: string | null;
    limit?: string | null;
  } = {},
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<{ items: MerchantTransactionItem[]; nextCursor: string | null }> {
  requireVerified(actor);
  const parsedMerchant = uuidSchema.safeParse(merchantId);
  if (!parsedMerchant.success) {
    throw new AppHttpError(404, "NOT_FOUND", "Merek tidak ditemukan.");
  }
  const parsedOutlet = filters.outletId
    ? uuidSchema.parse(filters.outletId)
    : undefined;
  const parsedFrom = filters.from ? dateStringSchema.parse(filters.from) : undefined;
  const parsedTo = filters.to ? dateStringSchema.parse(filters.to) : undefined;
  const decodedCursor = decodeCursor(filters.cursor ?? null);
  const limit = parsePageLimit(filters.limit ?? null);

  const supabase = context.supabase ?? (await createSupabaseServerClient());
  const { data, error } = await supabase.rpc("rpc_owner_list_transactions", {
    p_merchant_id: parsedMerchant.data,
    p_outlet_id: parsedOutlet,
    p_receipt: filters.receipt?.trim() || undefined,
    p_from: parsedFrom,
    p_to: parsedTo,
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

  const items: MerchantTransactionItem[] = (payload?.items ?? []).map((entry) => {
    const r = entry as Record<string, unknown>;
    return {
      transaction_id: String(r.transaction_id),
      kind: r.kind as TransactionKind,
      occurred_at: String(r.occurred_at),
      business_date: String(r.business_date),
      outlet_id: String(r.outlet_id),
      outlet_name: String(r.outlet_name),
      receipt: typeof r.receipt === "string" ? r.receipt : null,
      paid: Boolean(r.paid),
      earned: safeInt(r.earned, "earned"),
      spent: safeInt(r.spent, "spent"),
      reward_name: typeof r.reward_name === "string" ? r.reward_name : null,
      actor_label: String(r.actor_label),
      reason: typeof r.reason === "string" ? r.reason : null,
      reversal_of: typeof r.reversal_of === "string" ? r.reversal_of : null,
      reversed: Boolean(r.reversed),
    };
  });

  const nextCursor =
    payload?.has_more && payload.last_occurred_at && payload.last_id
      ? encodeCursor({ created_at: payload.last_occurred_at, id: payload.last_id })
      : null;

  return { items, nextCursor };
}

export async function listAdminCases(
  actor: Actor,
  filters: {
    state?: string | null;
    cursor?: string | null;
    limit?: string | null;
  } = {},
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<{ items: ReviewCaseItem[]; nextCursor: string | null }> {
  requireVerified(actor);
  if (!actor.is_admin) {
    throw new AppHttpError(403, "FORBIDDEN", "Hanya admin platform yang dapat melihat daftar kasus.");
  }

  let parsedState: "open" | "resolved" | undefined;
  if (filters.state) {
    if (filters.state !== "open" && filters.state !== "resolved") {
      throw new AppHttpError(400, "INVALID_INPUT", "Status kasus harus open atau resolved.", {
        fields: { state: "Nilai state tidak valid." },
      });
    }
    parsedState = filters.state;
  }

  const decodedCursor = decodeCursor(filters.cursor ?? null);
  const limit = parsePageLimit(filters.limit ?? null);
  const supabase = context.supabase ?? (await createSupabaseServerClient());

  const { data, error } = await supabase.rpc("rpc_admin_list_cases", {
    p_state: parsedState,
    p_cursor_created_at: decodedCursor?.created_at ?? undefined,
    p_cursor_id: decodedCursor?.id ?? undefined,
    p_limit: limit,
  });

  if (error) {
    throw parseRpcError(error);
  }
  const payload = data as {
    items?: unknown[];
    has_more?: boolean;
    last_created_at?: string | null;
    last_id?: string | null;
  } | null;

  const items = (payload?.items ?? []).map(parseReviewCase);
  const nextCursor =
    payload?.has_more && payload.last_created_at && payload.last_id
      ? encodeCursor({ created_at: payload.last_created_at, id: payload.last_id })
      : null;

  return { items, nextCursor };
}

export async function resolveReviewCase(
  actor: Actor,
  caseId: string,
  input: ResolveCaseInput,
  idempotencyKey: string,
  context: RpcExecutionContext = {},
): Promise<ReviewCaseItem> {
  requireVerified(actor);
  if (!actor.is_admin) {
    throw new AppHttpError(403, "FORBIDDEN", "Hanya admin platform yang dapat menyelesaikan kasus.");
  }
  const parsedId = uuidSchema.safeParse(caseId);
  if (!parsedId.success) {
    throw new AppHttpError(404, "NOT_FOUND", "Kasus tinjauan tidak ditemukan.");
  }
  const parsed = resolveCaseSchema.parse(input);
  const key = uuidSchema.parse(idempotencyKey);
  const supabase = context.supabase ?? (await createSupabaseServerClient());
  const requestId = context.requestId ?? crypto.randomUUID();
  const requestHash = hashCanonicalRequest("admin.cases.resolve", {
    case_id: parsedId.data,
    resolution: parsed.resolution,
    version: parsed.version,
  });

  const { data, error } = await supabase.rpc("rpc_admin_resolve_case", {
    p_case_id: parsedId.data,
    p_resolution: parsed.resolution,
    p_version: parsed.version,
    p_idempotency_key: key,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }
  const env = unwrapEnvelope(data);
  return parseReviewCase(env.data);
}
