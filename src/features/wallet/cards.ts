import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Actor } from "@/features/identity/session";
import { signLogoPath, type BrandInput } from "@/features/merchants/brand";
import { publicSlugSchema } from "@/features/merchants/program";
import type { RpcExecutionContext } from "@/features/merchants/staff";
import type { ProgramMode, ProgramReward } from "@/shared/client/program-types";
import type {
  Card,
  CardDetailResponse,
  CardNextReward,
  CardState,
  WalletResponse,
} from "@/shared/client/wallet-types";
import { AppHttpError } from "@/shared/server/http";
import { hashCanonicalRequest, parseRpcError } from "@/shared/server/idempotency";
import type { Database } from "@/shared/supabase/database.types";
import { createSupabaseServerClient } from "@/shared/supabase/server";

export const joinCardSchema = z
  .object({
    slug: publicSlugSchema,
  })
  .strict();

export type JoinCardInput = z.infer<typeof joinCardSchema>;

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

interface RawWalletResponse {
  is_guest: boolean;
  cards: RawCard[];
  archived: RawCard[];
}

interface RawCardDetailResponse {
  card: RawCard;
  rewards: Omit<ProgramReward, "program_id">[];
  terms: string;
  closing_outlet: { id: string; name: string } | null;
  redeem_until: string | null;
}

interface RpcEnvelope<T> {
  replayed: boolean;
  status: number;
  data: T;
}

const uuidSchema = z.string().uuid();

async function resolveSupabaseClient(
  supabase?: SupabaseClient<Database>,
): Promise<SupabaseClient<Database>> {
  return supabase ?? (await createSupabaseServerClient());
}

function assertSafeBalance(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      "Saldo kartu berada di luar batas aman.",
    );
  }
  return value;
}

async function enrichCard(
  supabase: SupabaseClient<Database>,
  raw: RawCard,
  logoCache: Map<string, string | null>,
): Promise<Card> {
  const safeBalance = assertSafeBalance(raw.balance);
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
    balance: safeBalance,
    state: raw.state,
    last_activity_at: raw.last_activity_at,
    next_reward: raw.next_reward ?? null,
    redeem_until: raw.redeem_until ?? null,
  };
}

export async function joinCardWithStatus(
  _actor: Actor,
  slug: string,
  context: RpcExecutionContext = {},
): Promise<{ status: 200 | 201; card: Card }> {
  const parsedSlug = publicSlugSchema.safeParse(slug);
  if (!parsedSlug.success) {
    throw new AppHttpError(404, "NOT_FOUND", "Program merek tidak ditemukan.");
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const idempotencyKey = context.idempotencyKey ?? crypto.randomUUID();
  const requestId = context.requestId ?? crypto.randomUUID();
  const requestHash = hashCanonicalRequest("wallet.cards.join", {
    slug: parsedSlug.data,
  });

  const { data, error } = await supabase.rpc("rpc_wallet_join_card", {
    p_slug: parsedSlug.data,
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_request_id: requestId,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const envelope = data as unknown as RpcEnvelope<RawCard>;
  const logoCache = new Map<string, string | null>();
  const card = await enrichCard(supabase, envelope.data, logoCache);

  return {
    status: envelope.status === 200 ? 200 : 201,
    card,
  };
}

export async function joinCard(
  actor: Actor,
  slug: string,
  context: RpcExecutionContext = {},
): Promise<Card> {
  const result = await joinCardWithStatus(actor, slug, context);
  return result.card;
}

export async function getWallet(
  actor: Actor,
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<WalletResponse> {
  const supabase = await resolveSupabaseClient(context.supabase);
  const { data, error } = await supabase.rpc("rpc_wallet_list_cards");

  if (error) {
    throw parseRpcError(error);
  }

  const raw = data as unknown as RawWalletResponse;
  const logoCache = new Map<string, string | null>();

  const [cards, archived] = await Promise.all([
    Promise.all((raw.cards ?? []).map((item) => enrichCard(supabase, item, logoCache))),
    Promise.all(
      (raw.archived ?? []).map((item) => enrichCard(supabase, item, logoCache)),
    ),
  ]);

  return {
    is_guest: typeof raw.is_guest === "boolean" ? raw.is_guest : actor.is_guest,
    cards,
    archived,
  };
}

export async function listCards(
  actor: Actor,
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<Card[]> {
  const wallet = await getWallet(actor, context);
  return wallet.cards;
}

export async function getCardDetail(
  _actor: Actor,
  membershipId: string,
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<CardDetailResponse> {
  const parsedId = uuidSchema.safeParse(membershipId);
  if (!parsedId.success) {
    throw new AppHttpError(
      404,
      "NOT_FOUND",
      "Kartu tidak ditemukan di dompet Anda.",
    );
  }

  const supabase = await resolveSupabaseClient(context.supabase);
  const { data, error } = await supabase.rpc("rpc_wallet_get_card", {
    p_membership_id: parsedId.data,
  });

  if (error) {
    throw parseRpcError(error);
  }

  const raw = data as unknown as RawCardDetailResponse;
  const logoCache = new Map<string, string | null>();
  const card = await enrichCard(supabase, raw.card, logoCache);

  return {
    card,
    rewards: raw.rewards ?? [],
    terms: raw.terms,
    closing_outlet: raw.closing_outlet ?? null,
    redeem_until: raw.redeem_until ?? null,
  };
}
