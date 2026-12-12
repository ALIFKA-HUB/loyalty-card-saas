import "server-only";
import { AppHttpError } from "@/shared/server/http";
import { createSupabaseRequestClient } from "@/shared/supabase/server";

export type ActorRole = "guest" | "customer" | "cashier" | "owner" | "admin";

export interface StaffAssignment {
  staff_id: string;
  merchant_id: string;
  outlet_id: string | null;
  role: "owner" | "cashier";
}

export interface Actor {
  user_id: string;
  role: ActorRole;
  is_guest: boolean;
  is_verified: boolean;
  email: string | null;
  is_admin: boolean;
  staff: StaffAssignment[];
}

export async function requireActor(request: Request): Promise<Actor> {
  const authHeader = request.headers.get("authorization")?.trim();
  let bearerToken: string | undefined;

  if (authHeader) {
    const match = /^bearer\s+(.+)$/i.exec(authHeader);
    if (!match?.[1]?.trim()) {
      throw new AppHttpError(
        401,
        "AUTH_REQUIRED",
        "Sesi tidak valid atau telah berakhir. Silakan masuk kembali.",
      );
    }
    bearerToken = match[1].trim();
  }

  const supabase = createSupabaseRequestClient(request);
  const { data, error } = bearerToken
    ? await supabase.auth.getUser(bearerToken)
    : await supabase.auth.getUser();

  if (error || !data.user) {
    throw new AppHttpError(
      401,
      "AUTH_REQUIRED",
      "Sesi tidak valid atau telah berakhir. Silakan masuk kembali.",
    );
  }

  const user = data.user;
  const isGuest = Boolean(user.is_anonymous);
  const isVerified = !isGuest && Boolean(user.email_confirmed_at);

  if (!isVerified) {
    return {
      user_id: user.id,
      role: "guest",
      is_guest: isGuest,
      is_verified: false,
      email: null,
      is_admin: false,
      staff: [],
    };
  }

  const [adminResult, staffResult] = await Promise.all([
    supabase
      .from("platform_admins")
      .select("id")
      .eq("user_id", user.id)
      .eq("active", true)
      .limit(1),
    supabase
      .from("staff")
      .select("id, merchant_id, outlet_id, role")
      .eq("user_id", user.id)
      .eq("active", true),
  ]);

  if (adminResult.error || staffResult.error) {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      "Gagal memeriksa hak akses akun. Silakan coba lagi beberapa saat.",
    );
  }

  const isAdmin = (adminResult.data?.length ?? 0) > 0;
  const staff: StaffAssignment[] = (staffResult.data ?? []).flatMap((row) => {
    if (row.role === "owner" || row.role === "cashier") {
      return [
        {
          staff_id: row.id,
          merchant_id: row.merchant_id,
          outlet_id: row.outlet_id,
          role: row.role,
        },
      ];
    }
    return [];
  });

  let role: ActorRole = "customer";
  if (isAdmin) {
    role = "admin";
  } else if (staff.some((item) => item.role === "owner")) {
    role = "owner";
  } else if (staff.some((item) => item.role === "cashier")) {
    role = "cashier";
  }

  return {
    user_id: user.id,
    role,
    is_guest: false,
    is_verified: true,
    email: user.email ?? null,
    is_admin: isAdmin,
    staff,
  };
}

export function requireVerified(actor: Actor): void {
  if (actor.is_guest || !actor.is_verified) {
    throw new AppHttpError(
      403,
      "VERIFICATION_REQUIRED",
      "Masuk dengan Google atau OTP email untuk melanjutkan tindakan ini.",
    );
  }
}
