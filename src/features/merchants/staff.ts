import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireVerified, type Actor } from "@/features/identity/session";
import { AppHttpError } from "@/shared/server/http";
import {
  generateInviteSecret,
  hashCanonicalRequest,
  hashInviteToken,
  parseRpcError,
} from "@/shared/server/idempotency";
import type { Database } from "@/shared/supabase/database.types";
import { createSupabaseServerClient } from "@/shared/supabase/server";

export const acceptInviteSchema = z
  .object({
    token: z
      .string()
      .trim()
      .min(16, "Token undangan tidak valid.")
      .max(256, "Token undangan tidak valid."),
  })
  .strict();

export const createOutletSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Nama outlet wajib diisi.")
      .max(120, "Nama outlet maksimal 120 karakter."),
    timezone: z.enum(["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura"], {
      error: "Pilih zona waktu Asia/Jakarta, Asia/Makassar, atau Asia/Jayapura.",
    }),
  })
  .strict();

export const updateOutletSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Nama outlet wajib diisi.")
      .max(120, "Nama outlet maksimal 120 karakter."),
    version: z
      .number()
      .int("Versi harus bilangan bulat.")
      .min(1, "Versi tidak valid."),
  })
  .strict();

export const createCashierInviteSchema = z
  .object({
    email: z
      .string()
      .trim()
      .email("Format email kasir tidak valid.")
      .max(254, "Email maksimal 254 karakter."),
    outlet_id: z.string().uuid("ID outlet tidak valid."),
  })
  .strict();

export const updateStaffStatusSchema = z
  .object({
    active: z.boolean({ error: "Status aktif wajib berupa boolean." }),
    version: z
      .number()
      .int("Versi harus bilangan bulat.")
      .min(1, "Versi tidak valid."),
  })
  .strict();

export type CreateOutletInput = z.infer<typeof createOutletSchema>;
export type UpdateOutletInput = z.infer<typeof updateOutletSchema>;
export type CreateCashierInviteInput = z.infer<typeof createCashierInviteSchema>;
export type UpdateStaffStatusInput = z.infer<typeof updateStaffStatusSchema>;

export interface RpcExecutionContext {
  supabase?: SupabaseClient<Database>;
  idempotencyKey?: string;
  requestId?: string;
}

export interface AcceptedInvite {
  merchant_id: string;
  role: "owner" | "cashier";
  outlet_id: string | null;
}

export interface SubscriptionSummary {
  id: string;
  outlet_id: string;
  monthly_idr: number;
  trial_ends_at: string;
  state: "trial" | "paid" | "stopped";
  paid_until: string | null;
  version: number;
}

export interface OutletSummary {
  id: string;
  merchant_id: string;
  name: string;
  timezone: "Asia/Jakarta" | "Asia/Makassar" | "Asia/Jayapura";
  state: "draft" | "active" | "stopped" | "redemption_only";
  version: number;
}

export interface OutletWithSubscription extends OutletSummary {
  subscription: SubscriptionSummary | null;
}

export interface StaffMerchantSummary {
  id: string;
  name: string;
  slug: string;
  state: "draft" | "active" | "closing" | "archived";
  role: "owner" | "cashier";
  version: number;
  outlets: OutletSummary[];
}

export interface MerchantStaffMember {
  id: string;
  user_id: string;
  merchant_id: string;
  outlet_id: string | null;
  role: "owner" | "cashier";
  active: boolean;
  email: string | null;
  version: number;
}

export interface MerchantInvitationSummary {
  id: string;
  merchant_id: string;
  outlet_id: string | null;
  role: "owner" | "cashier";
  email_normalized: string;
  expires_at: string;
  accepted_by: string | null;
  revoked_at: string | null;
  version: number;
}

export interface MerchantDetail {
  id: string;
  name: string;
  slug: string;
  state: "draft" | "active" | "closing" | "archived";
  program_id: string | null;
  version: number;
  outlets: OutletWithSubscription[];
  staff: MerchantStaffMember[];
  invitations: MerchantInvitationSummary[];
}

export interface CashierInviteCreated {
  id: string;
  expires_at: string;
  invite_url: string | null;
}

export interface StaffStatusUpdated {
  id: string;
  user_id: string;
  merchant_id: string;
  outlet_id: string | null;
  role: "owner" | "cashier";
  active: boolean;
  version: number;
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

export function requireActiveStaff(actor: Actor): void {
  requireVerified(actor);
  if (actor.staff.length === 0) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Anda tidak memiliki akses staf aktif.",
    );
  }
}

export function requireOwnerForMerchant(actor: Actor, merchantId: string): void {
  requireVerified(actor);
  const isOwner = actor.staff.some(
    (item) => item.merchant_id === merchantId && item.role === "owner",
  );
  if (!isOwner) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Hanya pemilik merek yang dapat mengakses pengaturan merek ini.",
    );
  }
}

export async function acceptInvite(
  actor: Actor,
  token: string,
  context: RpcExecutionContext = {},
): Promise<AcceptedInvite> {
  requireVerified(actor);

  const parsedToken = acceptInviteSchema.safeParse({ token });
  if (!parsedToken.success) {
    throw new AppHttpError(
      400,
      "INVALID_INPUT",
      "Format token undangan tidak valid.",
      { fields: { token: "Token undangan tidak valid." } },
    );
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();
  const tokenHash = hashInviteToken(parsedToken.data.token);
  const requestHash = hashCanonicalRequest("merchants.invitations.accept", {
    token_hash: tokenHash,
  });

  const { data, error } = await supabase.rpc("rpc_accept_invitation", {
    p_token_hash: tokenHash,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<AcceptedInvite>;
  return envelope.data;
}

export async function listStaffMerchants(
  actor: Actor,
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<StaffMerchantSummary[]> {
  requireActiveStaff(actor);
  const supabase = await resolveSupabaseClient(context.supabase);

  const { data, error } = await supabase.rpc("rpc_list_staff_merchants");
  if (error) {
    throw parseRpcError(error);
  }

  return (data ?? []) as unknown as StaffMerchantSummary[];
}

export async function getMerchantDetail(
  actor: Actor,
  merchantId: string,
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<MerchantDetail> {
  requireOwnerForMerchant(actor, merchantId);
  const supabase = await resolveSupabaseClient(context.supabase);

  const { data, error } = await supabase.rpc("rpc_get_merchant_detail", {
    p_merchant_id: merchantId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  return data as unknown as MerchantDetail;
}

export async function createDraftOutlet(
  actor: Actor,
  merchantId: string,
  input: CreateOutletInput,
  context: RpcExecutionContext,
): Promise<{ status: number; data: OutletSummary }> {
  requireOwnerForMerchant(actor, merchantId);
  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();
  const requestHash = hashCanonicalRequest("merchants.outlets.create", {
    merchant_id: merchantId,
    name: input.name,
    timezone: input.timezone,
  });

  const { data, error } = await supabase.rpc("rpc_owner_create_outlet", {
    p_merchant_id: merchantId,
    p_name: input.name,
    p_timezone: input.timezone,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<OutletSummary>;
  return { status: envelope.status, data: envelope.data };
}

export async function updateOutletName(
  actor: Actor,
  merchantId: string,
  outletId: string,
  input: UpdateOutletInput,
  context: RpcExecutionContext,
): Promise<{ status: number; data: OutletSummary }> {
  requireOwnerForMerchant(actor, merchantId);
  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();
  const requestHash = hashCanonicalRequest("merchants.outlets.update", {
    merchant_id: merchantId,
    outlet_id: outletId,
    name: input.name,
    version: input.version,
  });

  const { data, error } = await supabase.rpc("rpc_owner_update_outlet", {
    p_merchant_id: merchantId,
    p_outlet_id: outletId,
    p_name: input.name,
    p_version: input.version,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<OutletSummary>;
  return { status: envelope.status, data: envelope.data };
}

export async function createCashierInvite(
  actor: Actor,
  merchantId: string,
  input: CreateCashierInviteInput,
  context: RpcExecutionContext,
): Promise<{ status: number; data: CashierInviteCreated }> {
  requireOwnerForMerchant(actor, merchantId);
  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();
  const normalizedEmail = input.email.trim().toLowerCase();
  const secret = generateInviteSecret();

  const requestHash = hashCanonicalRequest("merchants.invitations.create", {
    merchant_id: merchantId,
    outlet_id: input.outlet_id,
    email: normalizedEmail,
  });

  const { data, error } = await supabase.rpc("rpc_owner_create_cashier_invite", {
    p_merchant_id: merchantId,
    p_outlet_id: input.outlet_id,
    p_email: normalizedEmail,
    p_token_hash: secret.tokenHashBytea,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<{
    id: string;
    expires_at: string;
  }>;

  return {
    status: envelope.status,
    data: {
      id: envelope.data.id,
      expires_at: envelope.data.expires_at,
      invite_url: envelope.replayed ? null : secret.inviteUrl,
    },
  };
}

export async function updateCashierStatus(
  actor: Actor,
  merchantId: string,
  staffId: string,
  input: UpdateStaffStatusInput,
  context: RpcExecutionContext,
): Promise<{ status: number; data: StaffStatusUpdated }> {
  requireOwnerForMerchant(actor, merchantId);
  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();
  const requestHash = hashCanonicalRequest("merchants.staff.update", {
    merchant_id: merchantId,
    staff_id: staffId,
    active: input.active,
    version: input.version,
  });

  const { data, error } = await supabase.rpc("rpc_owner_update_staff_status", {
    p_merchant_id: merchantId,
    p_staff_id: staffId,
    p_active: input.active,
    p_version: input.version,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<StaffStatusUpdated>;
  return { status: envelope.status, data: envelope.data };
}
