import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Actor } from "@/features/identity/session";
import {
  brandSchema,
  signLogoPath,
  type BrandInput,
  type BrandWithSignedLogo,
} from "@/features/merchants/brand";
import {
  requireOwnerForMerchant,
  type RpcExecutionContext,
} from "@/features/merchants/staff";
import { readPublicEnv } from "@/shared/server/env";
import { AppHttpError } from "@/shared/server/http";
import {
  hashCanonicalRequest,
  parseRpcError,
} from "@/shared/server/idempotency";
import type { Database } from "@/shared/supabase/database.types";
import { createSupabaseServerClient } from "@/shared/supabase/server";

export type ProgramMode = "stamp_receipt" | "stamp_item" | "points";
export type RewardKind = "product" | "upgrade" | "discount";

export interface Rule {
  mode: ProgramMode;
  step_idr: number | null;
}

export type Purchase =
  | { eligible_receipt: boolean }
  | { eligible_items: number }
  | { eligible_idr: number }
  | null;

export function previewEarn(rule: Rule, purchase: Purchase): number {
  if (purchase === null) {
    return 0;
  }

  if (rule.mode === "stamp_receipt") {
    if (
      "eligible_receipt" in purchase &&
      typeof purchase.eligible_receipt === "boolean"
    ) {
      if (!purchase.eligible_receipt) {
        throw new AppHttpError(
          400,
          "INVALID_PURCHASE",
          "Konfirmasi pembelian yang memenuhi syarat untuk memberi stamp.",
        );
      }
      return 1;
    }
    throw new AppHttpError(
      400,
      "INVALID_PURCHASE",
      "Format pembelian tidak sesuai dengan mode stamp per struk.",
    );
  }

  if (rule.mode === "stamp_item") {
    if (
      "eligible_items" in purchase &&
      Number.isInteger(purchase.eligible_items) &&
      purchase.eligible_items >= 1 &&
      purchase.eligible_items <= 1000
    ) {
      return purchase.eligible_items;
    }
    throw new AppHttpError(
      400,
      "INVALID_PURCHASE",
      "Jumlah item memenuhi syarat harus bilangan bulat antara 1 dan 1.000.",
    );
  }

  if (rule.mode === "points") {
    if (
      rule.step_idr === null ||
      !Number.isInteger(rule.step_idr) ||
      rule.step_idr < 1 ||
      rule.step_idr > 100_000_000
    ) {
      throw new AppHttpError(
        400,
        "INVALID_INPUT",
        "Kelipatan poin harus bilangan bulat positif Rp1 hingga Rp100.000.000.",
      );
    }

    if (
      "eligible_idr" in purchase &&
      Number.isInteger(purchase.eligible_idr) &&
      purchase.eligible_idr >= 1 &&
      purchase.eligible_idr <= 100_000_000
    ) {
      return Math.floor(purchase.eligible_idr / rule.step_idr);
    }

    throw new AppHttpError(
      400,
      "INVALID_PURCHASE",
      "Nominal belanja memenuhi syarat harus antara Rp1 dan Rp100.000.000.",
    );
  }

  throw new AppHttpError(400, "INVALID_INPUT", "Mode aturan program tidak valid.");
}

export const createProgramSchema = z
  .object({
    merchant_id: z.string().uuid("ID merek tidak valid."),
    mode: z.enum(["stamp_receipt", "stamp_item", "points"], {
      error: "Mode program harus stamp_receipt, stamp_item, atau points.",
    }),
    step_idr: z
      .number()
      .int("Kelipatan rupiah harus bilangan bulat.")
      .min(1, "Kelipatan rupiah minimal Rp1.")
      .max(100_000_000, "Kelipatan rupiah maksimal Rp100.000.000.")
      .nullable()
      .optional(),
    terms: z
      .string()
      .trim()
      .min(1, "Syarat program wajib diisi.")
      .max(2000, "Syarat program maksimal 2000 karakter."),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.mode === "points") {
      if (data.step_idr === undefined || data.step_idr === null || data.step_idr < 1) {
        ctx.addIssue({
          code: "custom",
          path: ["step_idr"],
          message: "Kelipatan rupiah wajib diisi positif untuk mode poin.",
        });
      }
    } else if (data.step_idr !== undefined && data.step_idr !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["step_idr"],
        message: "Kelipatan rupiah hanya diisi untuk mode poin.",
      });
    }
  });

export const updateProgramSchema = z
  .object({
    version: z
      .number()
      .int("Versi harus bilangan bulat.")
      .min(1, "Versi program tidak valid."),
    mode: z
      .enum(["stamp_receipt", "stamp_item", "points"], {
        error: "Mode program harus stamp_receipt, stamp_item, atau points.",
      })
      .optional(),
    step_idr: z
      .number()
      .int("Kelipatan rupiah harus bilangan bulat.")
      .min(1, "Kelipatan rupiah minimal Rp1.")
      .max(100_000_000, "Kelipatan rupiah maksimal Rp100.000.000.")
      .nullable()
      .optional(),
    terms: z
      .string()
      .trim()
      .min(1, "Syarat program tidak boleh kosong.")
      .max(2000, "Syarat program maksimal 2000 karakter.")
      .optional(),
    brand: brandSchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.mode === "points" && data.step_idr === null) {
      ctx.addIssue({
        code: "custom",
        path: ["step_idr"],
        message: "Kelipatan rupiah wajib positif untuk mode poin.",
      });
    }
    if (
      data.mode !== undefined &&
      data.mode !== "points" &&
      data.step_idr !== undefined &&
      data.step_idr !== null
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["step_idr"],
        message: "Kelipatan rupiah hanya berlaku pada mode poin.",
      });
    }
  });

export const createRewardSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Nama hadiah wajib diisi.")
      .max(120, "Nama hadiah maksimal 120 karakter."),
    kind: z.enum(["product", "upgrade", "discount"], {
      error: "Jenis hadiah harus product, upgrade, atau discount.",
    }),
    cost: z
      .number()
      .int("Biaya hadiah harus bilangan bulat.")
      .min(1, "Biaya hadiah minimal 1.")
      .max(1_000_000, "Biaya hadiah maksimal 1.000.000."),
    discount_idr: z
      .number()
      .int("Nominal diskon harus bilangan bulat.")
      .min(1, "Nominal diskon minimal Rp1.")
      .max(100_000_000, "Nominal diskon maksimal Rp100.000.000.")
      .nullable()
      .optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.kind === "discount") {
      if (data.discount_idr === undefined || data.discount_idr === null) {
        ctx.addIssue({
          code: "custom",
          path: ["discount_idr"],
          message: "Nominal diskon wajib diisi untuk hadiah jenis diskon.",
        });
      }
    } else if (data.discount_idr !== undefined && data.discount_idr !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["discount_idr"],
        message: "Nominal diskon hanya diisi untuk hadiah jenis diskon.",
      });
    }
  });

export const updateRewardSchema = z
  .object({
    version: z
      .number()
      .int("Versi harus bilangan bulat.")
      .min(1, "Versi hadiah tidak valid."),
    name: z
      .string()
      .trim()
      .min(1, "Nama hadiah tidak boleh kosong.")
      .max(120, "Nama hadiah maksimal 120 karakter.")
      .optional(),
    cost: z
      .number()
      .int("Biaya hadiah harus bilangan bulat.")
      .min(1, "Biaya hadiah minimal 1.")
      .max(1_000_000, "Biaya hadiah maksimal 1.000.000.")
      .optional(),
    discount_idr: z
      .number()
      .int("Nominal diskon harus bilangan bulat.")
      .min(1, "Nominal diskon minimal Rp1.")
      .max(100_000_000, "Nominal diskon maksimal Rp100.000.000.")
      .nullable()
      .optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const publishProgramSchema = z
  .object({
    version: z
      .number()
      .int("Versi harus bilangan bulat.")
      .min(1, "Versi program tidak valid."),
  })
  .strict();

export const publicSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug merek tidak valid.")
  .min(2)
  .max(80);

export interface RewardSummary {
  id: string;
  program_id?: string;
  name: string;
  kind: RewardKind;
  cost: number;
  discount_idr: number | null;
  active: boolean;
  version: number;
}

export interface ProgramDetail {
  id: string;
  merchant_id: string;
  merchant_name: string;
  merchant_slug: string;
  merchant_state: "draft" | "active" | "closing" | "archived";
  mode: ProgramMode;
  step_idr: number | null;
  terms: string;
  brand: BrandWithSignedLogo;
  published_at: string | null;
  locked_at: string | null;
  version: number;
  rewards: RewardSummary[];
  active_outlet_count: number;
  join_url: string | null;
}

export interface PublishedProgramResult {
  state: "active" | "closing" | "archived";
  join_url: string;
  published_at: string;
  version: number;
}

export interface PublicProgramProfile {
  merchant_id: string;
  merchant_name: string;
  slug: string;
  state: "active" | "closing" | "archived";
  brand: BrandWithSignedLogo;
  mode: ProgramMode;
  step_idr: number | null;
  terms: string;
  rewards: Omit<RewardSummary, "program_id">[];
  redeem_until?: string | null;
  closing_outlet_name?: string | null;
}

interface RawProgramDetail extends Omit<ProgramDetail, "brand" | "join_url"> {
  brand: BrandInput;
}

interface RawPublicProgram extends Omit<PublicProgramProfile, "brand"> {
  brand: BrandInput;
}

interface RpcEnvelope<T> {
  replayed: boolean;
  status: number;
  data: T;
}

function buildJoinUrl(slug: string): string {
  const origin = new URL(readPublicEnv().NEXT_PUBLIC_APP_URL).origin;
  return `${origin}/join/${slug}`;
}

async function resolveSupabaseClient(
  supabase?: SupabaseClient<Database>,
): Promise<SupabaseClient<Database>> {
  return supabase ?? (await createSupabaseServerClient());
}

async function enrichProgramDetail(
  supabase: SupabaseClient<Database>,
  raw: RawProgramDetail,
): Promise<ProgramDetail> {
  const logoUrl = await signLogoPath(supabase, raw.brand.logo_path);
  return {
    ...raw,
    brand: {
      logo_path: raw.brand.logo_path ?? null,
      logo_url: logoUrl,
      card_color: raw.brand.card_color,
      foil: raw.brand.foil,
      stamp_icon: raw.brand.stamp_icon,
    },
    join_url: raw.published_at ? buildJoinUrl(raw.merchant_slug) : null,
  };
}

export async function createProgramDraft(
  actor: Actor,
  input: z.infer<typeof createProgramSchema>,
  context: RpcExecutionContext = {},
): Promise<{ status: number; data: ProgramDetail }> {
  requireOwnerForMerchant(actor, input.merchant_id);
  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();
  const normalizedTerms = input.terms.trim();

  const requestHash = hashCanonicalRequest("programs.create", {
    merchant_id: input.merchant_id,
    mode: input.mode,
    step_idr: input.mode === "points" ? (input.step_idr ?? null) : null,
    terms: normalizedTerms,
  });

  const { data, error } = await supabase.rpc("rpc_owner_create_program", {
    p_merchant_id: input.merchant_id,
    p_mode: input.mode,
    p_step_idr:
      input.mode === "points" ? (input.step_idr ?? undefined) : undefined,
    p_terms: normalizedTerms,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<RawProgramDetail>;
  return {
    status: envelope.status,
    data: await enrichProgramDetail(supabase, envelope.data),
  };
}

export async function getProgramDetail(
  actor: Actor,
  programId: string,
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<ProgramDetail> {
  const supabase = await resolveSupabaseClient(context.supabase);

  const { data, error } = await supabase.rpc("rpc_owner_get_program", {
    p_program_id: programId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const raw = data as unknown as RawProgramDetail;
  requireOwnerForMerchant(actor, raw.merchant_id);
  return enrichProgramDetail(supabase, raw);
}

export async function updateProgram(
  actor: Actor,
  programId: string,
  input: z.infer<typeof updateProgramSchema>,
  context: RpcExecutionContext = {},
): Promise<{ status: number; data: ProgramDetail }> {
  if (actor.is_guest || !actor.is_verified) {
    throw new AppHttpError(
      403,
      "VERIFICATION_REQUIRED",
      "Masuk dengan akun terverifikasi untuk memperbarui program.",
    );
  }

  if (input.brand?.logo_path) {
    const ownerMerchants = new Set(
      actor.staff
        .filter((item) => item.role === "owner")
        .map((item) => item.merchant_id),
    );
    const prefix = input.brand.logo_path.split("/")[0] ?? "";
    if (!ownerMerchants.has(prefix)) {
      throw new AppHttpError(
        403,
        "FORBIDDEN",
        "Logo tidak dimiliki oleh merek yang Anda kelola.",
      );
    }
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();

  const requestHash = hashCanonicalRequest("programs.update", {
    program_id: programId,
    version: input.version,
    mode: input.mode ?? null,
    step_idr: input.step_idr ?? null,
    terms: input.terms?.trim() ?? null,
    brand: input.brand ?? null,
  });

  const { data, error } = await supabase.rpc("rpc_owner_update_program", {
    p_program_id: programId,
    p_version: input.version,
    p_mode: input.mode ?? undefined,
    p_step_idr: input.step_idr ?? undefined,
    p_terms: input.terms?.trim() ?? undefined,
    p_brand: input.brand
      ? {
          logo_path: input.brand.logo_path ?? null,
          card_color: input.brand.card_color,
          foil: input.brand.foil,
          stamp_icon: input.brand.stamp_icon,
        }
      : undefined,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<RawProgramDetail>;
  return {
    status: envelope.status,
    data: await enrichProgramDetail(supabase, envelope.data),
  };
}

export async function createReward(
  actor: Actor,
  programId: string,
  input: z.infer<typeof createRewardSchema>,
  context: RpcExecutionContext = {},
): Promise<{ status: number; data: RewardSummary }> {
  if (actor.is_guest || !actor.is_verified) {
    throw new AppHttpError(
      403,
      "VERIFICATION_REQUIRED",
      "Masuk dengan akun terverifikasi untuk menambahkan hadiah.",
    );
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();
  const normalizedName = input.name.trim();

  const requestHash = hashCanonicalRequest("programs.rewards.create", {
    program_id: programId,
    name: normalizedName,
    kind: input.kind,
    cost: input.cost,
    discount_idr: input.kind === "discount" ? (input.discount_idr ?? null) : null,
  });

  const { data, error } = await supabase.rpc("rpc_owner_create_reward", {
    p_program_id: programId,
    p_name: normalizedName,
    p_kind: input.kind,
    p_cost: input.cost,
    p_discount_idr:
      input.kind === "discount" ? (input.discount_idr ?? undefined) : undefined,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<RewardSummary>;
  return { status: envelope.status, data: envelope.data };
}

export async function updateReward(
  actor: Actor,
  programId: string,
  rewardId: string,
  input: z.infer<typeof updateRewardSchema>,
  context: RpcExecutionContext = {},
): Promise<{ status: number; data: RewardSummary }> {
  if (actor.is_guest || !actor.is_verified) {
    throw new AppHttpError(
      403,
      "VERIFICATION_REQUIRED",
      "Masuk dengan akun terverifikasi untuk mengubah hadiah.",
    );
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();

  const requestHash = hashCanonicalRequest("programs.rewards.update", {
    program_id: programId,
    reward_id: rewardId,
    version: input.version,
    name: input.name?.trim() ?? null,
    cost: input.cost ?? null,
    discount_idr: input.discount_idr ?? null,
    active: input.active ?? null,
  });

  const { data, error } = await supabase.rpc("rpc_owner_update_reward", {
    p_program_id: programId,
    p_reward_id: rewardId,
    p_version: input.version,
    p_name: input.name?.trim() ?? undefined,
    p_cost: input.cost ?? undefined,
    p_discount_idr: input.discount_idr ?? undefined,
    p_active: input.active ?? undefined,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<RewardSummary>;
  return { status: envelope.status, data: envelope.data };
}

export async function publishProgram(
  actor: Actor,
  id: string,
  version: number,
  context: RpcExecutionContext = {},
): Promise<PublishedProgramResult> {
  if (actor.is_guest || !actor.is_verified) {
    throw new AppHttpError(
      403,
      "VERIFICATION_REQUIRED",
      "Masuk dengan akun terverifikasi untuk mengaktifkan program.",
    );
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();

  const requestHash = hashCanonicalRequest("programs.publish", {
    program_id: id,
    version,
  });

  const { data, error } = await supabase.rpc("rpc_owner_publish_program", {
    p_program_id: id,
    p_version: version,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<{
    state: "active" | "closing" | "archived";
    slug: string;
    published_at: string;
    version: number;
  }>;

  return {
    state: envelope.data.state,
    join_url: buildJoinUrl(envelope.data.slug),
    published_at: envelope.data.published_at,
    version: envelope.data.version,
  };
}

export async function getPublicProgramBySlug(
  slug: string,
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<PublicProgramProfile> {
  const parsedSlug = publicSlugSchema.safeParse(slug);
  if (!parsedSlug.success) {
    throw new AppHttpError(404, "NOT_FOUND", "Program merek tidak ditemukan.");
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const { data, error } = await supabase.rpc(
    "rpc_get_public_program_by_slug",
    {
      p_slug: parsedSlug.data,
    },
  );

  if (error) {
    throw parseRpcError(error);
  }

  const raw = data as unknown as RawPublicProgram;
  const logoUrl = await signLogoPath(supabase, raw.brand.logo_path);

  return {
    ...raw,
    redeem_until: raw.redeem_until ?? null,
    closing_outlet_name: raw.closing_outlet_name ?? null,
    brand: {
      logo_path: raw.brand.logo_path ?? null,
      logo_url: logoUrl,
      card_color: raw.brand.card_color,
      foil: raw.brand.foil,
      stamp_icon: raw.brand.stamp_icon,
    },
  };
}
