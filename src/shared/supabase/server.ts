import "server-only";
import {
  createServerClient,
  parseCookieHeader,
  serializeCookieHeader,
} from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { readPublicEnv } from "@/shared/server/env";
import type { Database } from "./database.types";

export async function createSupabaseServerClient(): Promise<
  SupabaseClient<Database>
> {
  const { NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY } =
    readPublicEnv();
  const cookieStore = await cookies();

  return createServerClient<Database>(
    NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            for (const { name, value, options } of cookiesToSet) {
              cookieStore.set(name, value, options);
            }
          } catch {
            // Dipanggil dari Server Component read-only; mutasi cookie ditangani di Route Handler.
          }
        },
      },
    },
  );
}

export function createSupabaseRequestClient(
  request: Request,
  responseHeaders?: Headers,
): SupabaseClient<Database> {
  const { NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY } =
    readPublicEnv();

  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  const isHttps =
    request.url.startsWith("https://") || forwardedProto === "https";

  const authHeader = request.headers.get("authorization")?.trim();
  const bearerHeader =
    authHeader && /^bearer\s+\S+/i.test(authHeader) ? authHeader : undefined;

  return createServerClient<Database>(
    NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      ...(bearerHeader
        ? {
            global: {
              headers: {
                Authorization: bearerHeader,
              },
            },
          }
        : {}),
      cookies: {
        getAll() {
          const cookieHeader = request.headers.get("cookie") ?? "";
          if (!cookieHeader) {
            return [];
          }
          return parseCookieHeader(cookieHeader);
        },
        setAll(cookiesToSet) {
          if (!responseHeaders) {
            return;
          }
          for (const { name, value, options } of cookiesToSet) {
            const serialized = serializeCookieHeader(name, value, {
              ...options,
              sameSite: options?.sameSite ?? "lax",
              path: options?.path ?? "/",
              secure: isHttps,
            });
            responseHeaders.append("Set-Cookie", serialized);
          }
        },
      },
    },
  );
}
