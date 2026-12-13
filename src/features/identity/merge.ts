import "server-only";
import crypto from "node:crypto";
import { parseCookieHeader, serializeCookieHeader } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  requireActor,
  requireVerified,
  type Actor,
} from "@/features/identity/session";
import { signLogoPath, type BrandInput } from "@/features/merchants/brand";
import type { RpcExecutionContext } from "@/features/merchants/staff";
import type { ProgramMode } from "@/shared/client/program-types";
import type { Card, CardNextReward, CardState } from "@/shared/client/wallet-types";
import { readEnv } from "@/shared/server/env";
import { AppHttpError } from "@/shared/server/http";
import {
  hashCanonicalRequest,
  parseRpcError,
} from "@/shared/server/idempotency";
import type { Database } from "@/shared/supabase/database.types";
import {
  createSupabaseMergeTargetRequestClient,
  createSupabaseRequestClient,
  createSupabaseServerClient,
  hasMergeTargetCookies,
} from "@/shared/supabase/server";

export const MERGE_PROOF_COOKIE_NAME = "lc_merge_proof";
export const MERGE_PROOF_TTL_SECONDS = 600;

export const createMergeIntentSchema = z.object({}).strict();
export const cancelMergeIntentSchema = z.object({}).strict();
export const confirmMergeIntentSchema = z
  .object({
    version: z
      .number()
      .int("Versi pratinjau harus bilangan bulat.")
      .min(1, "Versi pratinjau tidak valid."),
  })
  .strict();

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

export interface MergeConfirmedResult {
  merged_count: number;
  cards: Card[];
}

export interface MergeRpcContext extends RpcExecutionContext {
  rawProof?: string;
}

interface RawCard {
  id: string;
  merchant_id: string;
  merchant_name: string;
  brand: BrandInput;
  mode: ProgramMode;
  balance: number;
  state: CardState;
  last_activity_at: string;
  next_reward: CardNextReward | null;
  redeem_until: string | null;
}

interface RpcEnvelope<T> {
  replayed?: boolean;
  status: number;
  data?: T;
  error?: {
    code: string;
    message: string;
  };
}

const uuidSchema = z.string().uuid();

function isHttpsRequest(request: Request): boolean {
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  return request.url.startsWith("https://") || forwardedProto === "https";
}

export function hashMergeProof(rawProof: string): string {
  const { MERGE_HMAC_SECRET } = readEnv();
  const digest = crypto
    .createHmac("sha256", MERGE_HMAC_SECRET)
    .update("merge-proof-v1:", "utf8")
    .update(rawProof, "utf8")
    .digest("hex");
  return `\\x${digest}`;
}

export function setMergeProofCookie(
  request: Request,
  responseHeaders: Headers,
  intentId: string,
  rawProof: string,
): void {
  responseHeaders.append(
    "Set-Cookie",
    serializeCookieHeader(MERGE_PROOF_COOKIE_NAME, `${intentId}.${rawProof}`, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: isHttpsRequest(request),
      maxAge: MERGE_PROOF_TTL_SECONDS,
    }),
  );
}

export function clearMergeProofCookie(
  request: Request,
  responseHeaders: Headers,
): void {
  responseHeaders.append(
    "Set-Cookie",
    serializeCookieHeader(MERGE_PROOF_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: isHttpsRequest(request),
      maxAge: 0,
    }),
  );
}

export function readMergeProofCookie(
  request: Request,
  expectedIntentId?: string,
): { intentId: string; rawProof: string } {
  const cookieHeader = request.headers.get("cookie") ?? "";
  if (!cookieHeader) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Bukti penggabungan dompet tidak ditemukan.",
    );
  }

  const parsed = parseCookieHeader(cookieHeader);
  const entry = parsed.find((item) => item.name === MERGE_PROOF_COOKIE_NAME);
  const value = entry?.value?.trim();
  if (!value) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Bukti penggabungan dompet tidak ditemukan.",
    );
  }

  const dotIdx = value.indexOf(".");
  if (dotIdx <= 0) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Bukti penggabungan dompet tidak valid.",
    );
  }

  const intentId = value.slice(0, dotIdx);
  const rawProof = value.slice(dotIdx + 1);
  if (!uuidSchema.safeParse(intentId).success || rawProof.length < 16) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Bukti penggabungan dompet tidak valid.",
    );
  }

  if (expectedIntentId && intentId !== expectedIntentId) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Bukti penggabungan tidak sesuai dengan permintaan ini.",
    );
  }

  return { intentId, rawProof };
}

export async function resolveMergeTargetSession(
  request: Request,
  responseHeaders?: Headers,
): Promise<{
  actor: Actor;
  supabase: SupabaseClient<Database>;
  usingSeparateCookie: boolean;
}> {
  if (hasMergeTargetCookies(request)) {
    const targetSupabase = createSupabaseMergeTargetRequestClient(
      request,
      responseHeaders,
    );
    const { data, error } = await targetSupabase.auth.getUser();
    if (error || !data.user) {
      throw new AppHttpError(
        401,
        "AUTH_REQUIRED",
        "Sesi akun tujuan tidak valid atau telah berakhir. Silakan masuk kembali.",
      );
    }

    const user = data.user;
    const isGuest = Boolean(user.is_anonymous);
    const isVerified = !isGuest && Boolean(user.email_confirmed_at);
    const actor: Actor = {
      user_id: user.id,
      role: "customer",
      is_guest: isGuest,
      is_verified: isVerified,
      email: isVerified ? (user.email ?? null) : null,
      is_admin: false,
      staff: [],
    };
    requireVerified(actor);

    return {
      actor,
      supabase: targetSupabase,
      usingSeparateCookie: true,
    };
  }

  const actor = await requireActor(request);
  requireVerified(actor);
  return {
    actor,
    supabase: createSupabaseRequestClient(request, responseHeaders),
    usingSeparateCookie: false,
  };
}

export async function resolveMergeProofHolderSession(
  request: Request,
): Promise<{
  actor: Actor;
  supabase: SupabaseClient<Database>;
}> {
  try {
    const actor = await requireActor(request);
    return {
      actor,
      supabase: createSupabaseRequestClient(request),
    };
  } catch (err) {
    if (hasMergeTargetCookies(request)) {
      const target = await resolveMergeTargetSession(request);
      return { actor: target.actor, supabase: target.supabase };
    }
    throw err;
  }
}

async function resolveSupabaseClient(
  supabase?: SupabaseClient<Database>,
): Promise<SupabaseClient<Database>> {
  return supabase ?? (await createSupabaseServerClient());
}

async function enrichMergedCards(
  supabase: SupabaseClient<Database>,
  rawCards: RawCard[],
): Promise<Card[]> {
  const logoCache = new Map<string, string | null>();
  return Promise.all(
    rawCards.map(async (raw) => {
      const logoPath = raw.brand.logo_path ?? null;
      let logoUrl: string | null = null;
      if (logoPath) {
        if (logoCache.has(logoPath)) {
          logoUrl = logoCache.get(logoPath) ?? null;
        } else {
          logoUrl = await signLogoPath(supabase, logoPath);
          logoCache.set(logoPath, logoUrl);
        }
      }
      return {
        id: raw.id,
        merchant_id: raw.merchant_id,
        merchant_name: raw.merchant_name,
        brand: {
          logo_path: logoPath,
          logo_url: logoUrl,
          card_color: raw.brand.card_color,
          foil: raw.brand.foil,
          stamp_icon: raw.brand.stamp_icon,
        },
        mode: raw.mode,
        balance: raw.balance,
        state: raw.state,
        last_activity_at: raw.last_activity_at,
        next_reward: raw.next_reward ?? null,
        redeem_until: raw.redeem_until ?? null,
      };
    }),
  );
}

export async function createMergeIntent(
  actor: Actor,
  context: RpcExecutionContext = {},
): Promise<MergeIntentCreated & { rawProof: string | null }> {
  if (!actor.is_guest || actor.is_verified) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Penggabungan hanya dapat dimulai dari dompet tamu. Dua akun tetap tidak dapat digabungkan.",
    );
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();
  const rawProof = crypto.randomBytes(32).toString("base64url");
  const proofHash = hashMergeProof(rawProof);
  const requestHash = hashCanonicalRequest("wallet.merge_intents.create", {});

  const { data, error } = await supabase.rpc("rpc_wallet_create_merge_intent", {
    p_proof_hash: proofHash,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<MergeIntentCreated>;
  if (!envelope.data) {
    throw new AppHttpError(500, "INTERNAL_ERROR", "Gagal membuat sesi penggabungan.");
  }

  return {
    id: envelope.data.id,
    expires_at: envelope.data.expires_at,
    rawProof: envelope.replayed ? null : rawProof,
  };
}

export async function bindMergeIntentWithProof(
  supabase: SupabaseClient<Database>,
  intentId: string,
  rawProof: string,
): Promise<MergePreview> {
  const proofHash = hashMergeProof(rawProof);
  const { data, error } = await supabase.rpc("rpc_wallet_bind_merge_intent", {
    p_intent_id: intentId,
    p_proof_hash: proofHash,
  });

  if (error) {
    throw parseRpcError(error);
  }

  return data as unknown as MergePreview;
}

export async function previewMerge(
  actor: Actor,
  intent: string,
  context: MergeRpcContext = {},
): Promise<MergePreview> {
  requireVerified(actor);

  if (!uuidSchema.safeParse(intent).success) {
    throw new AppHttpError(404, "NOT_FOUND", "Permintaan penggabungan tidak ditemukan.");
  }
  if (!context.rawProof) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Bukti penggabungan dompet wajib disertakan.",
    );
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const proofHash = hashMergeProof(context.rawProof);

  const { data, error } = await supabase.rpc("rpc_wallet_get_merge_preview", {
    p_intent_id: intent,
    p_proof_hash: proofHash,
  });

  if (error) {
    throw parseRpcError(error);
  }

  return data as unknown as MergePreview;
}

export async function confirmMergeWithResult(
  actor: Actor,
  intent: string,
  version: number,
  context: MergeRpcContext = {},
): Promise<MergeConfirmedResult> {
  requireVerified(actor);

  if (!uuidSchema.safeParse(intent).success) {
    throw new AppHttpError(404, "NOT_FOUND", "Permintaan penggabungan tidak ditemukan.");
  }
  if (!context.rawProof) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Bukti penggabungan dompet wajib disertakan.",
    );
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();
  const proofHash = hashMergeProof(context.rawProof);
  const requestHash = hashCanonicalRequest("wallet.merge_intents.confirm", {
    intent_id: intent,
    version,
  });

  const { data, error } = await supabase.rpc("rpc_wallet_confirm_merge", {
    p_intent_id: intent,
    p_proof_hash: proofHash,
    p_version: version,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<{
    merged_count: number;
    cards: RawCard[];
  }>;

  if (envelope.status === 409 && envelope.error) {
    throw new AppHttpError(
      409,
      envelope.error.code === "STALE_VERSION"
        ? "STALE_VERSION"
        : "IDEMPOTENCY_CONFLICT",
      envelope.error.message,
    );
  }

  if (!envelope.data) {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      "Gagal menyelesaikan penggabungan dompet.",
    );
  }

  const cards = await enrichMergedCards(supabase, envelope.data.cards ?? []);
  return {
    merged_count: envelope.data.merged_count,
    cards,
  };
}

export async function confirmMerge(
  actor: Actor,
  intent: string,
  version: number,
  context: MergeRpcContext = {},
): Promise<Card[]> {
  const result = await confirmMergeWithResult(actor, intent, version, context);
  return result.cards;
}

export async function cancelMergeIntent(
  _actor: Actor,
  intent: string,
  context: MergeRpcContext = {},
): Promise<{ state: "cancelled" }> {
  if (!uuidSchema.safeParse(intent).success) {
    throw new AppHttpError(404, "NOT_FOUND", "Permintaan penggabungan tidak ditemukan.");
  }
  if (!context.rawProof) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Bukti penggabungan dompet wajib disertakan.",
    );
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();
  const proofHash = hashMergeProof(context.rawProof);
  const requestHash = hashCanonicalRequest("wallet.merge_intents.cancel", {
    intent_id: intent,
  });

  const { data, error } = await supabase.rpc("rpc_wallet_cancel_merge", {
    p_intent_id: intent,
    p_proof_hash: proofHash,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<{ state: "cancelled" }>;
  return envelope.data ?? { state: "cancelled" };
}
