import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireVerified, type Actor } from "@/features/identity/session";
import type {
  MerchantInvitationSummary,
  OutletSummary,
  OutletWithSubscription,
  RpcExecutionContext,
  SubscriptionSummary,
} from "@/features/merchants/staff";
import { AppHttpError } from "@/shared/server/http";
import {
  encodeCursor,
  generateInviteSecret,
  hashCanonicalRequest,
  parseRpcError,
  type KeysetCursor,
} from "@/shared/server/idempotency";
import type { Database } from "@/shared/supabase/database.types";
import { createSupabaseServerClient } from "@/shared/supabase/server";

export const createMerchantSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Nama merek wajib diisi.")
      .max(120, "Nama merek maksimal 120 karakter."),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(
        /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
        "Slug hanya boleh huruf kecil, angka, dan tanda hubung.",
      )
      .min(2, "Slug minimal 2 karakter.")
      .max(80, "Slug maksimal 80 karakter."),
    owner_email: z
      .string()
      .trim()
      .email("Format email pemilik tidak valid.")
      .max(254, "Email maksimal 254 karakter."),
  })
  .strict();

export const adminMerchantStateSchema = z.enum([
  "draft",
  "active",
  "closing",
  "archived",
]);

export const reissueInvitationSchema = z.object({}).strict();

export const setOutletSubscriptionSchema = z
  .object({
    monthly_idr: z
      .number()
      .int("Tarif bulanan harus berupa bilangan bulat rupiah.")
      .min(0, "Tarif bulanan tidak boleh negatif.")
      .max(100_000_000, "Tarif bulanan maksimal Rp100.000.000."),
    trial_ends_at: z
      .string()
      .datetime({ offset: true, message: "Format tanggal akhir uji coba harus ISO 8601 dengan zona waktu." }),
  })
  .strict();

export const recordPaymentSchema = z
  .object({
    amount_idr: z
      .number()
      .int("Nominal pembayaran harus bilangan bulat rupiah.")
      .min(1, "Nominal pembayaran minimal Rp1.")
      .max(100_000_000, "Nominal pembayaran maksimal Rp100.000.000."),
    reference: z
      .string()
      .trim()
      .min(1, "Referensi pembayaran wajib diisi.")
      .max(120, "Referensi pembayaran maksimal 120 karakter."),
    paid_at: z
      .string()
      .datetime({ offset: true, message: "Format tanggal pembayaran harus ISO 8601 dengan zona waktu." }),
    covers_until: z
      .string()
      .datetime({ offset: true, message: "Format tanggal jatuh tempo harus ISO 8601 dengan zona waktu." }),
  })
  .strict()
  .refine(
    (data) => new Date(data.covers_until).getTime() >= new Date(data.paid_at).getTime(),
    {
      path: ["covers_until"],
      message: "Tanggal masa berlaku tidak boleh lebih awal dari tanggal pembayaran.",
    },
  );

export const stopOutletSchema = z
  .object({
    reason: z
      .string({ error: "Alasan penghentian outlet wajib diisi." })
      .trim()
      .min(3, "Alasan penghentian outlet minimal 3 karakter.")
      .max(500, "Alasan penghentian outlet maksimal 500 karakter."),
    closing_outlet_id: z
      .string()
      .uuid("ID outlet penukaran penutupan tidak valid.")
      .nullable()
      .optional(),
  })
  .strict();

export type CreateMerchantInput = z.infer<typeof createMerchantSchema>;
export type SetOutletSubscriptionInput = z.infer<typeof setOutletSubscriptionSchema>;
export type RecordPaymentBody = z.infer<typeof recordPaymentSchema>;
export type StopOutletBody = z.infer<typeof stopOutletSchema>;

export interface PaymentInput extends RecordPaymentBody {
  outlet_id: string;
}

export interface StopOutletInput extends StopOutletBody {
  outlet_id: string;
}

export interface StopOutletResult {
  outlet_state: "stopped" | "redemption_only";
  merchant_state: "active" | "closing";
  redeem_until: string | null;
  closing_outlet_id: string | null;
}

export interface CreateMerchantResult {
  merchant_id: string;
  invitation_id: string;
  invite_url: string | null;
  expires_at: string;
}

export interface ReissueInvitationResult {
  invitation_id: string;
  merchant_id: string;
  outlet_id: string | null;
  role: "owner" | "cashier";
  invite_url: string | null;
  expires_at: string;
}

export interface AdminMerchantItem {
  id: string;
  name: string;
  slug: string;
  state: "draft" | "active" | "closing" | "archived";
  version: number;
  created_at: string;
  outlets: OutletWithSubscription[];
  invitations: MerchantInvitationSummary[];
}

export interface SetSubscriptionResult {
  subscription: SubscriptionSummary;
  outlet: OutletSummary;
}

export interface PaymentRecord {
  id: string;
  outlet_id: string;
  amount_idr: number;
  reference: string;
  paid_at: string;
  covers_until: string;
  admin_id: string;
}

export interface RecordPaymentResult {
  payment: PaymentRecord;
  subscription: SubscriptionSummary;
}

interface RpcEnvelope<T> {
  replayed: boolean;
  status: number;
  data: T;
}

async function resolveSupabaseClient(
  supabase?: SupabaseClient<Database>,
): Promise<SupabaseClient<Database>> {
  return supabase ?? (await createSupabaseServerClient());
}

export function requirePlatformAdmin(actor: Actor): void {
  requireVerified(actor);
  if (!actor.is_admin) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Hanya admin platform yang dapat mengakses fitur ini.",
    );
  }
}

export async function createMerchantWithInvite(
  actor: Actor,
  input: CreateMerchantInput,
  context: RpcExecutionContext,
): Promise<{ status: number; data: CreateMerchantResult }> {
  requirePlatformAdmin(actor);
  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();
  const normalizedEmail = input.owner_email.trim().toLowerCase();
  const normalizedSlug = input.slug.trim().toLowerCase();
  const secret = generateInviteSecret();

  const requestHash = hashCanonicalRequest("admin.merchants.create", {
    name: input.name.trim(),
    slug: normalizedSlug,
    owner_email: normalizedEmail,
  });

  const { data, error } = await supabase.rpc("rpc_admin_create_merchant", {
    p_name: input.name.trim(),
    p_slug: normalizedSlug,
    p_owner_email: normalizedEmail,
    p_token_hash: secret.tokenHashBytea,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<{
    merchant_id: string;
    invitation_id: string;
    expires_at: string;
  }>;

  return {
    status: envelope.status,
    data: {
      merchant_id: envelope.data.merchant_id,
      invitation_id: envelope.data.invitation_id,
      invite_url: envelope.replayed ? null : secret.inviteUrl,
      expires_at: envelope.data.expires_at,
    },
  };
}

export async function listAdminMerchants(
  actor: Actor,
  options: {
    state?: z.infer<typeof adminMerchantStateSchema> | null;
    cursor?: KeysetCursor | null;
    limit?: number;
  } = {},
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<{ items: AdminMerchantItem[]; nextCursor: string | null }> {
  requirePlatformAdmin(actor);
  const supabase = await resolveSupabaseClient(context.supabase);

  const { data, error } = await supabase.rpc("rpc_admin_list_merchants", {
    p_state: options.state ?? undefined,
    p_cursor_created_at: options.cursor?.created_at ?? undefined,
    p_cursor_id: options.cursor?.id ?? undefined,
    p_limit: options.limit ?? 25,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const parsed = data as unknown as {
    items: AdminMerchantItem[];
    next_cursor: KeysetCursor | null;
  };

  return {
    items: parsed.items ?? [],
    nextCursor: encodeCursor(parsed.next_cursor ?? null),
  };
}

export async function reissueInvitation(
  actor: Actor,
  invitationId: string,
  context: RpcExecutionContext,
): Promise<{ status: number; data: ReissueInvitationResult }> {
  requirePlatformAdmin(actor);
  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();
  const secret = generateInviteSecret();

  const requestHash = hashCanonicalRequest("admin.invitations.reissue", {
    invitation_id: invitationId,
  });

  const { data, error } = await supabase.rpc("rpc_admin_reissue_invitation", {
    p_invitation_id: invitationId,
    p_token_hash: secret.tokenHashBytea,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<{
    invitation_id: string;
    merchant_id: string;
    outlet_id: string | null;
    role: "owner" | "cashier";
    expires_at: string;
  }>;

  return {
    status: envelope.status,
    data: {
      invitation_id: envelope.data.invitation_id,
      merchant_id: envelope.data.merchant_id,
      outlet_id: envelope.data.outlet_id,
      role: envelope.data.role,
      invite_url: envelope.replayed ? null : secret.inviteUrl,
      expires_at: envelope.data.expires_at,
    },
  };
}

export async function setOutletSubscription(
  actor: Actor,
  outletId: string,
  input: SetOutletSubscriptionInput,
  context: RpcExecutionContext,
): Promise<{ status: number; data: SetSubscriptionResult }> {
  requirePlatformAdmin(actor);
  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();

  const requestHash = hashCanonicalRequest("admin.outlets.subscription", {
    outlet_id: outletId,
    monthly_idr: input.monthly_idr,
    trial_ends_at: input.trial_ends_at,
  });

  const { data, error } = await supabase.rpc(
    "rpc_admin_set_outlet_subscription",
    {
      p_outlet_id: outletId,
      p_monthly_idr: input.monthly_idr,
      p_trial_ends_at: input.trial_ends_at,
      p_idempotency_key: idempotencyKey,
      p_request_hash: requestHash,
      p_request_id: requestId,
    },
  );

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<SetSubscriptionResult>;
  return { status: envelope.status, data: envelope.data };
}

export async function recordPayment(
  actor: Actor,
  input: PaymentInput,
  context: RpcExecutionContext = {},
): Promise<RecordPaymentResult> {
  requirePlatformAdmin(actor);
  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();
  const normalizedRef = input.reference.trim();

  const requestHash = hashCanonicalRequest("admin.outlets.payments", {
    outlet_id: input.outlet_id,
    amount_idr: input.amount_idr,
    reference: normalizedRef,
    paid_at: input.paid_at,
    covers_until: input.covers_until,
  });

  const { data, error } = await supabase.rpc("rpc_admin_record_payment", {
    p_outlet_id: input.outlet_id,
    p_amount_idr: input.amount_idr,
    p_reference: normalizedRef,
    p_paid_at: input.paid_at,
    p_covers_until: input.covers_until,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<RecordPaymentResult>;
  return envelope.data;
}

export async function stopOutlet(
  actor: Actor,
  input: StopOutletInput,
  context: RpcExecutionContext = {},
): Promise<StopOutletResult> {
  requirePlatformAdmin(actor);
  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();
  const normalizedReason = input.reason.trim();
  const closingOutletId = input.closing_outlet_id ?? null;

  const requestHash = hashCanonicalRequest("admin.outlets.stop", {
    outlet_id: input.outlet_id,
    reason: normalizedReason,
    closing_outlet_id: closingOutletId,
  });

  const { data, error } = await supabase.rpc("rpc_admin_stop_outlet", {
    p_outlet_id: input.outlet_id,
    p_reason: normalizedReason,
    p_closing_outlet_id: closingOutletId ?? undefined,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<StopOutletResult>;
  return envelope.data;
}
