import type { Actor } from "@/features/identity/session";
import { getWallet } from "@/features/wallet/cards";
import { WalletView } from "@/features/wallet/wallet-view";
import type { WalletResponse } from "@/shared/client/wallet-types";
import { AppHttpError } from "@/shared/server/http";
import { createSupabaseServerClient } from "@/shared/supabase/server";

export const dynamic = "force-dynamic";

export default async function WalletPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <WalletView
        isAuthenticated={false}
        mergedWallet={false}
        wallet={{ is_guest: false, cards: [], archived: [] }}
      />
    );
  }

  const actor: Actor = {
    user_id: user.id,
    role: "customer",
    is_guest: Boolean(user.is_anonymous),
    is_verified: !user.is_anonymous && Boolean(user.email_confirmed_at),
    email: user.email ?? null,
    is_admin: false,
    staff: [],
  };

  let wallet: WalletResponse = {
    is_guest: actor.is_guest,
    cards: [],
    archived: [],
  };
  let mergedWallet = false;

  try {
    wallet = await getWallet(actor, { supabase });
  } catch (error) {
    if (error instanceof AppHttpError && error.status === 403) {
      mergedWallet = true;
    } else {
      throw error;
    }
  }

  return (
    <WalletView
      isAuthenticated={true}
      mergedWallet={mergedWallet}
      wallet={wallet}
    />
  );
}
