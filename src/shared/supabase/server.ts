import "server-only";
import {
  createServerClient,
  parseCookieHeader,
  serializeCookieHeader,
} from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { readPublicEnv } from "@/shared/server/env";
import { MERGE_TARGET_COOKIE_NAME } from "./browser";
import type { Database } from "./database.types";

function isHttpsRequest(request: Request): boolean {
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  return request.url.startsWith("https://") || forwardedProto === "https";
}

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
  cookieName?: string,
): SupabaseClient<Database> {
  const { NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY } =
    readPublicEnv();

  const isHttps = isHttpsRequest(request);
  const authHeader = request.headers.get("authorization")?.trim();
  const bearerHeader =
    !cookieName && authHeader && /^bearer\s+\S+/i.test(authHeader)
      ? authHeader
      : undefined;

  return createServerClient<Database>(
    NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      ...(cookieName
        ? {
            cookieOptions: {
              name: cookieName,
              sameSite: "lax",
              path: "/",
            },
          }
        : {}),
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

export function createSupabaseMergeTargetRequestClient(
  request: Request,
  responseHeaders?: Headers,
): SupabaseClient<Database> {
  return createSupabaseRequestClient(
    request,
    responseHeaders,
    MERGE_TARGET_COOKIE_NAME,
  );
}

export function hasMergeTargetCookies(request: Request): boolean {
  const cookieHeader = request.headers.get("cookie") ?? "";
  if (!cookieHeader) {
    return false;
  }
  const parsed = parseCookieHeader(cookieHeader);
  return parsed.some(
    (entry) =>
      entry.name === MERGE_TARGET_COOKIE_NAME ||
      entry.name.startsWith(`${MERGE_TARGET_COOKIE_NAME}.`),
  );
}

export function clearMergeTargetCookies(
  request: Request,
  responseHeaders: Headers,
): void {
  const isHttps = isHttpsRequest(request);
  const cookieHeader = request.headers.get("cookie") ?? "";
  const parsed = cookieHeader ? parseCookieHeader(cookieHeader) : [];
  const namesToClear = new Set<string>([MERGE_TARGET_COOKIE_NAME]);

  for (const entry of parsed) {
    if (
      entry.name === MERGE_TARGET_COOKIE_NAME ||
      entry.name.startsWith(`${MERGE_TARGET_COOKIE_NAME}.`)
    ) {
      namesToClear.add(entry.name);
    }
  }

  for (const name of namesToClear) {
    responseHeaders.append(
      "Set-Cookie",
      serializeCookieHeader(name, "", {
        path: "/",
        sameSite: "lax",
        secure: isHttps,
        maxAge: 0,
      }),
    );
  }
}
