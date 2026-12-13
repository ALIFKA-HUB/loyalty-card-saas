import "server-only";
import crypto from "node:crypto";
import { z } from "zod";
import { readEnv, readPublicEnv } from "@/shared/server/env";
import { AppHttpError, type ErrorCode } from "@/shared/server/http";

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

export function requireUuidParam(value: string, fieldName: string): string {
  const parsed = uuidSchema.safeParse(value);
  if (!parsed.success) {
    throw new AppHttpError(
      400,
      "INVALID_INPUT",
      "Parameter UUID tidak valid.",
      { fields: { [fieldName]: "Format UUID tidak valid." } },
    );
  }
  return parsed.data;
}

export function requireIdempotencyKey(request: Request): string {
  const raw = request.headers.get("idempotency-key")?.trim();
  if (!raw) {
    throw new AppHttpError(
      400,
      "INVALID_INPUT",
      "Header Idempotency-Key wajib disertakan.",
      { fields: { idempotency_key: "Header Idempotency-Key wajib diisi." } },
    );
  }

  const parsed = uuidSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppHttpError(
      400,
      "INVALID_INPUT",
      "Header Idempotency-Key harus berupa UUID yang valid.",
      { fields: { idempotency_key: "Format UUID Idempotency-Key tidak valid." } },
    );
  }

  return parsed.data;
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }

  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    const entry = record[key];
    if (entry !== undefined) {
      sorted[key] = canonicalizeValue(entry);
    }
  }
  return sorted;
}

export function hashCanonicalRequest(action: string, payload: unknown): string {
  const canonicalJson = JSON.stringify({
    action,
    payload: canonicalizeValue(payload),
  });
  const digest = crypto.createHash("sha256").update(canonicalJson, "utf8").digest("hex");
  return `\\x${digest}`;
}

export function hashInviteToken(rawToken: string): string {
  const { SCAN_HMAC_SECRET } = readEnv();
  const digest = crypto
    .createHmac("sha256", SCAN_HMAC_SECRET)
    .update("invite-token-v1:", "utf8")
    .update(rawToken, "utf8")
    .digest("hex");
  return `\\x${digest}`;
}

export function buildInviteUrl(rawToken: string): string {
  const origin = new URL(readPublicEnv().NEXT_PUBLIC_APP_URL).origin;
  return `${origin}/invite#token=${encodeURIComponent(rawToken)}`;
}

export function generateInviteSecret(): {
  rawToken: string;
  tokenHashBytea: string;
  inviteUrl: string;
} {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  return {
    rawToken,
    tokenHashBytea: hashInviteToken(rawToken),
    inviteUrl: buildInviteUrl(rawToken),
  };
}

export function parseRpcError(
  error: { code?: string; message?: string } | null | undefined,
): AppHttpError {
  const rawMessage = error?.message ?? "";
  if (rawMessage.startsWith("APP_ERR|")) {
    const parts = rawMessage.split("|");
    const status = Number(parts[1]);
    const codeCandidate = parts[2] as ErrorCode | undefined;

    if (
      Number.isInteger(status) &&
      status >= 400 &&
      status <= 599 &&
      codeCandidate &&
      VALID_ERROR_CODES.has(codeCandidate)
    ) {
      if (parts.length >= 5) {
        const field = parts[3];
        const message = parts.slice(4).join("|");
        return new AppHttpError(status, codeCandidate, message, {
          fields: field ? { [field]: message } : undefined,
        });
      }
      const message = parts[3] ?? "Permintaan tidak dapat diproses.";
      return new AppHttpError(status, codeCandidate, message);
    }
  }

  return new AppHttpError(
    500,
    "INTERNAL_ERROR",
    "Terjadi kesalahan pada server. Silakan coba lagi beberapa saat.",
  );
}

const cursorPayloadSchema = z
  .object({
    created_at: z.string().datetime({ offset: true }),
    id: z.string().uuid(),
  })
  .strict();

export interface KeysetCursor {
  created_at: string;
  id: string;
}

export function decodeCursor(rawCursor: string | null): KeysetCursor | null {
  if (!rawCursor) {
    return null;
  }

  try {
    const decoded = Buffer.from(rawCursor, "base64url").toString("utf8");
    const parsedJson = JSON.parse(decoded) as unknown;
    const result = cursorPayloadSchema.safeParse(parsedJson);
    if (!result.success) {
      throw new AppHttpError(400, "INVALID_INPUT", "Cursor paginasi tidak valid.", {
        fields: { cursor: "Format cursor tidak valid." },
      });
    }
    return result.data;
  } catch (err) {
    if (err instanceof AppHttpError) {
      throw err;
    }
    throw new AppHttpError(400, "INVALID_INPUT", "Cursor paginasi tidak valid.", {
      fields: { cursor: "Format cursor tidak valid." },
    });
  }
}

export function encodeCursor(cursor: KeysetCursor | null): string | null {
  if (!cursor) {
    return null;
  }
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function parsePageLimit(rawLimit: string | null): number {
  if (!rawLimit) {
    return 25;
  }
  const num = Number(rawLimit);
  if (!Number.isInteger(num) || num < 1 || num > 100) {
    throw new AppHttpError(400, "INVALID_INPUT", "Batas halaman harus 1 hingga 100.", {
      fields: { limit: "Nilai limit harus bilangan bulat 1–100." },
    });
  }
  return num;
}
