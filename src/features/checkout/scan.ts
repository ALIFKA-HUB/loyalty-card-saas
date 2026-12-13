import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireVerified, type Actor } from "@/features/identity/session";
import {
  listStaffMerchants,
  type RpcExecutionContext,
} from "@/features/merchants/staff";
import type {
  ActiveCardScan,
  CancelledScan,
  CashierClaimedScanDetail,
  CashierOutletOption,
  ClaimedScan,
  ClaimedScanReward,
  IssuedScan,
  ScanPurpose,
  ScanStatus,
} from "@/shared/client/checkout-types";
import { AppHttpError, type ErrorCode } from "@/shared/server/http";
import {
  hashCanonicalRequest,
  parseRpcError,
} from "@/shared/server/idempotency";
import {
  formatBackupCode,
  generateScanSecrets,
  hashScanCode,
  hashScanToken,
  isValidScanTokenFormat,
  normalizeBackupCode,
} from "@/shared/server/secrets";
import type { Database } from "@/shared/supabase/database.types";
import { createSupabaseServerClient } from "@/shared/supabase/server";

const uuidSchema = z.string().uuid("Harus berupa UUID yang valid.");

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

export const issueScanSchema = z
  .object({
    membership_id: z.string().uuid("ID kartu keanggotaan tidak valid."),
    purpose: z.enum(["earn", "redeem"], {
      error: "Tujuan scan harus earn atau redeem.",
    }),
    reward_id: z.string().uuid("ID hadiah tidak valid.").optional(),
    reward_version: z
      .number()
      .int("Versi hadiah harus bilangan bulat.")
      .min(1, "Versi hadiah tidak valid.")
      .optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.purpose === "redeem") {
      if (!data.reward_id) {
        ctx.addIssue({
          code: "custom",
          path: ["reward_id"],
          message: "Hadiah wajib dipilih untuk penukaran.",
        });
      }
      if (data.reward_version === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["reward_version"],
          message: "Versi hadiah wajib disertakan untuk penukaran.",
        });
      }
      return;
    }

    if (data.reward_id !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["reward_id"],
        message: "QR perolehan tidak boleh menyertakan hadiah.",
      });
    }
    if (data.reward_version !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["reward_version"],
        message: "QR perolehan tidak boleh menyertakan versi hadiah.",
      });
    }
  });

export const rewardSelectionSchema = z
  .object({
    membership_id: z.string().uuid("ID kartu keanggotaan tidak valid."),
    reward_id: z.string().uuid("ID hadiah tidak valid."),
    reward_version: z
      .number()
      .int("Versi hadiah harus bilangan bulat.")
      .min(1, "Versi hadiah tidak valid."),
  })
  .strict();

export type RewardSelection = z.infer<typeof rewardSelectionSchema>;

export const claimScanSchema = z
  .object({
    outlet_id: z.string().uuid("ID outlet tidak valid."),
    qr_payload: z
      .string()
      .trim()
      .min(1, "Payload QR wajib diisi.")
      .max(512, "Payload QR terlalu panjang.")
      .optional(),
    backup_code: z
      .string()
      .trim()
      .min(1, "Kode cadangan wajib diisi.")
      .max(64, "Kode cadangan terlalu panjang.")
      .optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const hasQr =
      typeof data.qr_payload === "string" && data.qr_payload.length > 0;
    const hasCode =
      typeof data.backup_code === "string" && data.backup_code.length > 0;
    if (hasQr === hasCode) {
      ctx.addIssue({
        code: "custom",
        path: hasQr ? ["backup_code"] : ["qr_payload"],
        message: "Sertakan salah satu antara qr_payload atau backup_code.",
      });
    }
  });

export type IssueScanInput = z.infer<typeof issueScanSchema>;
export type ClaimScanInput = z.infer<typeof claimScanSchema>;

interface RpcEnvelopeError {
  code?: string;
  message?: string;
  field?: string;
  retry_after_seconds?: number;
}

interface RpcScanEnvelope<T> {
  replayed?: boolean;
  status: number;
  error?: RpcEnvelopeError;
  data?: T;
}

interface RawIssuedScanData {
  id: string;
  expires_at: string;
  purpose: ScanPurpose;
  cost: number | null;
  code_index?: number;
}

async function resolveSupabaseClient(
  supabase?: SupabaseClient<Database>,
): Promise<SupabaseClient<Database>> {
  return supabase ?? (await createSupabaseServerClient());
}

function assertSafeNullableInt(
  value: number | null | undefined,
  label: string,
): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (!Number.isSafeInteger(value)) {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      `Nilai ${label} berada di luar batas aman.`,
    );
  }
  return value;
}

function assertSafeInt(value: number, label: string): number {
  if (!Number.isSafeInteger(value)) {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      `Nilai ${label} berada di luar batas aman.`,
    );
  }
  return value;
}

function mapEnvelopeError(envelope: RpcScanEnvelope<unknown>): never {
  const err = envelope.error;
  const status =
    Number.isInteger(envelope.status) &&
    envelope.status >= 400 &&
    envelope.status <= 599
      ? envelope.status
      : 500;
  const codeCandidate = err?.code as ErrorCode | undefined;
  const code: ErrorCode =
    codeCandidate && VALID_ERROR_CODES.has(codeCandidate)
      ? codeCandidate
      : "INTERNAL_ERROR";
  const message =
    typeof err?.message === "string" && err.message.trim().length > 0
      ? err.message
      : "Permintaan tidak dapat diproses.";
  const fields =
    typeof err?.field === "string" && err.field.trim().length > 0
      ? { [err.field]: message }
      : undefined;
  const retryAfter =
    typeof err?.retry_after_seconds === "number" &&
    Number.isFinite(err.retry_after_seconds) &&
    err.retry_after_seconds > 0
      ? Math.ceil(err.retry_after_seconds)
      : undefined;

  throw new AppHttpError(status, code, message, {
    retryable: status === 429 || status >= 500,
    fields,
    retryAfter,
  });
}

function unwrapScanEnvelope<T>(raw: unknown): { replayed: boolean; data: T } {
  const envelope = raw as RpcScanEnvelope<T> | null;
  if (!envelope || typeof envelope !== "object") {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      "Respons server tidak lengkap.",
    );
  }

  if (envelope.error) {
    mapEnvelopeError(envelope);
  }

  if (envelope.data === undefined) {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      "Data respons sesi scan tidak tersedia.",
    );
  }

  return {
    replayed: Boolean(envelope.replayed),
    data: envelope.data,
  };
}

function validateClaimedReward(
  reward: ClaimedScanReward | null,
): ClaimedScanReward | null {
  if (!reward) {
    return null;
  }
  return {
    ...reward,
    cost: assertSafeInt(reward.cost, "biaya hadiah"),
    discount_idr: assertSafeNullableInt(reward.discount_idr, "potongan hadiah"),
  };
}

function formatSchemaValidationError(
  error: z.ZodError,
  fallbackMessage: string,
): AppHttpError {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join(".") : "body";
    if (!fields[key]) {
      fields[key] = issue.message;
    }
  }
  return new AppHttpError(400, "INVALID_INPUT", fallbackMessage, { fields });
}

export async function issueScan(
  actor: Actor,
  input: IssueScanInput,
  context: RpcExecutionContext = {},
): Promise<IssuedScan> {
  if (!actor.user_id) {
    throw new AppHttpError(
      401,
      "AUTH_REQUIRED",
      "Silakan masuk terlebih dahulu untuk membuat kode QR.",
    );
  }

  const parsed = issueScanSchema.safeParse(input);
  if (!parsed.success) {
    throw formatSchemaValidationError(
      parsed.error,
      "Parameter pembuatan QR tidak valid.",
    );
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const { data: membershipRow, error: membershipError } = await supabase
    .from("memberships")
    .select("id, merchant_id")
    .eq("id", parsed.data.membership_id)
    .maybeSingle();

  if (membershipError) {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      "Gagal memeriksa kartu keanggotaan.",
    );
  }
  if (!membershipRow) {
    throw new AppHttpError(
      404,
      "NOT_FOUND",
      "Kartu tidak ditemukan di dompet Anda.",
    );
  }

  const secrets = generateScanSecrets(membershipRow.merchant_id, 5);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();
  const requestHash = hashCanonicalRequest("scan_sessions.issue", {
    membership_id: parsed.data.membership_id,
    purpose: parsed.data.purpose,
    reward_id: parsed.data.reward_id ?? null,
    reward_version: parsed.data.reward_version ?? null,
  });

  // Jangan lempar VERIFICATION_REQUIRED di JS sebelum RPC agar rate_buckets 12/kartu/menit tetap tercatat.
  const { data, error } = await supabase.rpc("rpc_scan_issue", {
    p_membership_id: parsed.data.membership_id,
    p_purpose: parsed.data.purpose,
    p_token_hash: secrets.tokenHashBytea,
    p_code_hashes: secrets.candidates.map((item) => item.codeHashBytea),
    p_reward_id: parsed.data.reward_id,
    p_reward_version: parsed.data.reward_version,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const { replayed, data: issued } =
    unwrapScanEnvelope<RawIssuedScanData>(data);
  const safeCost = assertSafeNullableInt(issued.cost, "biaya scan");

  if (replayed) {
    return {
      id: issued.id,
      qr_payload: null,
      backup_code: null,
      expires_at: issued.expires_at,
      purpose: issued.purpose,
      cost: safeCost,
    };
  }

  const chosenCandidate =
    typeof issued.code_index === "number"
      ? secrets.candidates[issued.code_index]
      : undefined;

  if (!chosenCandidate) {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      "Gagal mencocokkan kode cadangan yang diterbitkan.",
    );
  }

  return {
    id: issued.id,
    qr_payload: secrets.rawToken,
    backup_code: formatBackupCode(chosenCandidate.backupCode),
    expires_at: issued.expires_at,
    purpose: issued.purpose,
    cost: safeCost,
  };
}

export async function requestRedemption(
  actor: Actor,
  input: RewardSelection,
  context: RpcExecutionContext = {},
): Promise<IssuedScan> {
  const parsed = rewardSelectionSchema.safeParse(input);
  if (!parsed.success) {
    throw formatSchemaValidationError(
      parsed.error,
      "Pilihan hadiah penukaran tidak valid.",
    );
  }

  return issueScan(
    actor,
    {
      membership_id: parsed.data.membership_id,
      purpose: "redeem",
      reward_id: parsed.data.reward_id,
      reward_version: parsed.data.reward_version,
    },
    context,
  );
}

export async function claimScan(
  actor: Actor,
  input: ClaimScanInput,
  context: Pick<RpcExecutionContext, "supabase" | "requestId"> = {},
): Promise<ClaimedScan> {
  requireVerified(actor);

  const parsed = claimScanSchema.safeParse(input);
  if (!parsed.success) {
    throw formatSchemaValidationError(
      parsed.error,
      "Data klaim QR atau kode cadangan tidak valid.",
    );
  }

  if (actor.staff.length === 0) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Anda tidak memiliki akses kasir aktif untuk outlet ini.",
    );
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const { data: outletRow, error: outletError } = await supabase
    .from("outlets")
    .select("id, merchant_id")
    .eq("id", parsed.data.outlet_id)
    .maybeSingle();

  if (outletError) {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      "Gagal memeriksa akses outlet kasir.",
    );
  }

  if (!outletRow) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Anda tidak memiliki akses kasir aktif untuk outlet ini.",
    );
  }

  const hasStaffAccess = actor.staff.some(
    (item) =>
      item.merchant_id === outletRow.merchant_id &&
      ((item.role === "owner" && item.outlet_id === null) ||
        (item.role === "cashier" && item.outlet_id === outletRow.id)),
  );

  if (!hasStaffAccess) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Anda tidak memiliki akses kasir aktif untuk outlet ini.",
    );
  }

  let tokenHash: string | undefined;
  let codeHash: string | undefined;
  let inputErrorCode: string | undefined;
  let inputErrorField: string | undefined;
  let inputErrorMessage: string | undefined;

  if (parsed.data.qr_payload !== undefined) {
    const rawToken = parsed.data.qr_payload.trim();
    if (isValidScanTokenFormat(rawToken)) {
      tokenHash = hashScanToken(rawToken);
    } else {
      inputErrorCode = "INVALID_INPUT";
      inputErrorField = "qr_payload";
      inputErrorMessage = "Format QR tidak valid.";
    }
  } else if (parsed.data.backup_code !== undefined) {
    try {
      const normalizedCode = normalizeBackupCode(parsed.data.backup_code);
      codeHash = hashScanCode(outletRow.merchant_id, normalizedCode);
    } catch (err) {
      if (err instanceof AppHttpError) {
        inputErrorCode = err.code;
        inputErrorField = "backup_code";
        inputErrorMessage = err.message;
      } else {
        throw err;
      }
    }
  }

  const requestId = context.requestId ?? crypto.randomUUID();
  const { data, error } = await supabase.rpc("rpc_scan_claim", {
    p_outlet_id: outletRow.id,
    p_token_hash: tokenHash,
    p_code_hash: codeHash,
    p_input_error_code: inputErrorCode,
    p_input_error_field: inputErrorField,
    p_input_error_message: inputErrorMessage,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const { data: claimed } = unwrapScanEnvelope<ClaimedScan>(data);

  return {
    id: claimed.id,
    purpose: claimed.purpose,
    mode: claimed.mode,
    step_idr: assertSafeNullableInt(claimed.step_idr, "kelipatan poin"),
    reward: validateClaimedReward(claimed.reward),
    balance: assertSafeInt(claimed.balance, "saldo kartu"),
    claim_until: claimed.claim_until,
  };
}

export async function readScan(
  actor: Actor,
  scanId: string,
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<ScanStatus> {
  if (!actor.user_id) {
    throw new AppHttpError(
      401,
      "AUTH_REQUIRED",
      "Silakan masuk untuk memeriksa status scan.",
    );
  }

  const parsedId = uuidSchema.safeParse(scanId);
  if (!parsedId.success) {
    throw new AppHttpError(404, "NOT_FOUND", "Sesi scan tidak ditemukan.");
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const { data, error } = await supabase.rpc("rpc_scan_get_status", {
    p_scan_id: parsedId.data,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const status = data as unknown as ScanStatus;
  return {
    id: status.id,
    state: status.state,
    expires_at: status.expires_at,
    claim_until: status.claim_until ?? null,
    result: status.result ?? null,
  };
}

export async function cancelScan(
  actor: Actor,
  scanId: string,
  context: Pick<RpcExecutionContext, "supabase" | "requestId"> = {},
): Promise<CancelledScan> {
  if (!actor.user_id) {
    throw new AppHttpError(
      401,
      "AUTH_REQUIRED",
      "Silakan masuk untuk membatalkan sesi scan.",
    );
  }

  const parsedId = uuidSchema.safeParse(scanId);
  if (!parsedId.success) {
    throw new AppHttpError(404, "NOT_FOUND", "Sesi scan tidak ditemukan.");
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const requestId = context.requestId ?? crypto.randomUUID();
  const { data, error } = await supabase.rpc("rpc_scan_cancel", {
    p_scan_id: parsedId.data,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  return data as unknown as CancelledScan;
}

export async function getActiveScanForCard(
  actor: Actor,
  membershipId: string,
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<ActiveCardScan | null> {
  if (!actor.user_id) {
    throw new AppHttpError(
      401,
      "AUTH_REQUIRED",
      "Silakan masuk untuk melihat sesi kartu.",
    );
  }

  const parsedId = uuidSchema.safeParse(membershipId);
  if (!parsedId.success) {
    throw new AppHttpError(
      404,
      "NOT_FOUND",
      "Kartu tidak ditemukan di dompet Anda.",
    );
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const { data, error } = await supabase.rpc("rpc_scan_get_active_for_card", {
    p_membership_id: parsedId.data,
  });

  if (error) {
    throw parseRpcError(error);
  }

  if (data === null) {
    return null;
  }

  return data as unknown as ActiveCardScan;
}

export async function getClaimedScanForCashier(
  actor: Actor,
  scanId: string,
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<CashierClaimedScanDetail> {
  requireVerified(actor);

  const parsedId = uuidSchema.safeParse(scanId);
  if (!parsedId.success) {
    throw new AppHttpError(404, "NOT_FOUND", "Sesi scan tidak ditemukan.");
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const { data, error } = await supabase.rpc(
    "rpc_scan_get_claimed_for_cashier",
    {
      p_scan_id: parsedId.data,
    },
  );

  if (error) {
    throw parseRpcError(error);
  }

  const detail = data as unknown as CashierClaimedScanDetail;
  return {
    ...detail,
    step_idr: assertSafeNullableInt(detail.step_idr, "kelipatan poin"),
    reward: validateClaimedReward(detail.reward),
    balance: assertSafeInt(detail.balance, "saldo kartu"),
  };
}

export async function listCashierOutlets(
  actor: Actor,
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<CashierOutletOption[]> {
  const merchants = await listStaffMerchants(actor, context);
  const outlets: CashierOutletOption[] = [];

  for (const merchant of merchants) {
    if (merchant.state !== "active" && merchant.state !== "closing") {
      continue;
    }
    for (const outlet of merchant.outlets) {
      if (outlet.state !== "active" && outlet.state !== "redemption_only") {
        continue;
      }
      outlets.push({
        id: outlet.id,
        merchant_id: merchant.id,
        merchant_name: merchant.name,
        name: outlet.name,
        timezone: outlet.timezone,
        state: outlet.state,
      });
    }
  }

  return outlets;
}
