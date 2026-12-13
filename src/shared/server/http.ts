import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import { readPublicEnv } from "@/shared/server/env";

export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  Vary: "Cookie, Origin",
} as const;

export type ErrorCode =
  | "INVALID_INPUT"
  | "INVALID_PURCHASE"
  | "AUTH_REQUIRED"
  | "VERIFICATION_REQUIRED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "SCAN_INVALID"
  | "SCAN_USED"
  | "SCAN_BUSY"
  | "STALE_VERSION"
  | "REWARD_CHANGED"
  | "RECEIPT_DUPLICATE"
  | "ALREADY_REVERSED"
  | "IDEMPOTENCY_CONFLICT"
  | "INSUFFICIENT_BALANCE"
  | "PROGRAM_LOCKED"
  | "OUTLET_INACTIVE"
  | "REDEMPTION_ONLY"
  | "SCAN_EXPIRED"
  | "INVITE_EXPIRED"
  | "MERGE_EXPIRED"
  | "PROGRAM_ARCHIVED"
  | "RATE_LIMITED"
  | "STATUS_UNKNOWN"
  | "INTERNAL_ERROR";

export interface AppHttpErrorOptions {
  retryable?: boolean;
  fields?: Record<string, string>;
  retryAfter?: number;
}

export class AppHttpError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly fields?: Record<string, string>;
  readonly retryAfter?: number;

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    options: AppHttpErrorOptions = {},
  ) {
    super(message);
    this.name = "AppHttpError";
    this.status = status;
    this.code = code;
    this.retryable = options.retryable ?? false;
    if (options.fields && Object.keys(options.fields).length > 0) {
      this.fields = options.fields;
    }
    if (
      typeof options.retryAfter === "number" &&
      Number.isFinite(options.retryAfter) &&
      options.retryAfter > 0
    ) {
      this.retryAfter = Math.ceil(options.retryAfter);
    }
  }
}

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function getRequestId(request?: Request): string {
  const candidate = request?.headers.get("x-request-id")?.trim();
  if (candidate && UUID_V4_PATTERN.test(candidate)) {
    return candidate;
  }
  return crypto.randomUUID();
}

function mergeNoStoreHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  for (const [key, value] of Object.entries(NO_STORE_HEADERS)) {
    headers.set(key, value);
  }
  return headers;
}

export function jsonOk<T>(
  data: T,
  options: { status?: number; requestId: string; headers?: HeadersInit },
): NextResponse {
  return NextResponse.json(
    {
      data,
      request_id: options.requestId,
    },
    {
      status: options.status ?? 200,
      headers: mergeNoStoreHeaders(options.headers),
    },
  );
}

export function jsonList<T>(
  data: T[],
  nextCursor: string | null,
  options: { requestId: string; headers?: HeadersInit },
): NextResponse {
  return NextResponse.json(
    {
      data,
      next_cursor: nextCursor,
      request_id: options.requestId,
    },
    {
      status: 200,
      headers: mergeNoStoreHeaders(options.headers),
    },
  );
}

export function jsonError(
  error: unknown,
  requestId: string,
  headers?: HeadersInit,
): NextResponse {
  if (error instanceof AppHttpError) {
    const payload: {
      code: ErrorCode;
      message: string;
      retryable: boolean;
      fields?: Record<string, string>;
    } = {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
    };
    if (error.fields) {
      payload.fields = error.fields;
    }

    const responseHeaders = mergeNoStoreHeaders(headers);
    if (error.retryAfter !== undefined) {
      responseHeaders.set("Retry-After", String(error.retryAfter));
    }

    return NextResponse.json(
      {
        error: payload,
        request_id: requestId,
      },
      {
        status: error.status,
        headers: responseHeaders,
      },
    );
  }

  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR" satisfies ErrorCode,
        message: "Terjadi kesalahan pada server. Silakan coba lagi beberapa saat.",
        retryable: false,
      },
      request_id: requestId,
    },
    {
      status: 500,
      headers: mergeNoStoreHeaders(headers),
    },
  );
}

function buildAllowedOrigins(): Set<string> {
  const appUrl = new URL(readPublicEnv().NEXT_PUBLIC_APP_URL);
  const allowed = new Set<string>([appUrl.origin]);

  if (
    process.env.NODE_ENV !== "production" &&
    (appUrl.hostname === "localhost" || appUrl.hostname === "127.0.0.1")
  ) {
    const peerHost =
      appUrl.hostname === "localhost" ? "127.0.0.1" : "localhost";
    const portSuffix = appUrl.port ? `:${appUrl.port}` : "";
    allowed.add(`${appUrl.protocol}//${peerHost}${portSuffix}`);
  }

  return allowed;
}

export function assertAllowedOrigin(request: Request): void {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return;
  }

  const secFetchSite = request.headers
    .get("sec-fetch-site")
    ?.trim()
    .toLowerCase();
  if (secFetchSite === "cross-site") {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Permintaan lintas situs tidak diizinkan.",
    );
  }

  const allowedOrigins = buildAllowedOrigins();
  const originHeader = request.headers.get("origin")?.trim();

  if (originHeader) {
    let parsedOrigin: string;
    try {
      parsedOrigin = new URL(originHeader).origin;
    } catch {
      throw new AppHttpError(
        403,
        "FORBIDDEN",
        "Origin permintaan tidak diizinkan.",
      );
    }

    if (!allowedOrigins.has(parsedOrigin)) {
      throw new AppHttpError(
        403,
        "FORBIDDEN",
        "Origin permintaan tidak diizinkan.",
      );
    }
    return;
  }

  const refererHeader = request.headers.get("referer")?.trim();
  if (refererHeader) {
    let parsedRefererOrigin: string;
    try {
      parsedRefererOrigin = new URL(refererHeader).origin;
    } catch {
      throw new AppHttpError(
        403,
        "FORBIDDEN",
        "Origin permintaan tidak diizinkan.",
      );
    }

    if (!allowedOrigins.has(parsedRefererOrigin)) {
      throw new AppHttpError(
        403,
        "FORBIDDEN",
        "Origin permintaan tidak diizinkan.",
      );
    }
    return;
  }

  const hasCookie = Boolean(request.headers.get("cookie")?.trim());
  const authHeader = request.headers.get("authorization")?.trim() ?? "";
  const hasBearer = /^bearer\s+\S+/i.test(authHeader);

  if (hasCookie && !hasBearer) {
    throw new AppHttpError(
      403,
      "FORBIDDEN",
      "Origin permintaan tidak diizinkan.",
    );
  }
}

export const ALLOWED_REDIRECT_PREFIXES = [
  "/",
  "/wallet",
  "/account",
  "/join",
  "/cashier",
  "/owner",
  "/admin",
  "/invite",
] as const;

export function sanitizeRedirectPath(
  rawPath: string | null | undefined,
  fallback = "/wallet",
): string {
  if (!rawPath || typeof rawPath !== "string") {
    return fallback;
  }

  const candidate = rawPath.trim();
  if (!candidate || !candidate.startsWith("/")) {
    return fallback;
  }

  if (
    candidate.startsWith("//") ||
    candidate.startsWith("/\\") ||
    candidate.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(candidate)
  ) {
    return fallback;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate, "http://local.invalid");
  } catch {
    return fallback;
  }

  if (parsed.origin !== "http://local.invalid") {
    return fallback;
  }

  const pathname = parsed.pathname;
  const isAllowed =
    pathname === "/" ||
    ALLOWED_REDIRECT_PREFIXES.some(
      (prefix) =>
        prefix !== "/" &&
        (pathname === prefix || pathname.startsWith(`${prefix}/`)),
    );

  if (!isAllowed) {
    return fallback;
  }

  return `${pathname}${parsed.search}${parsed.hash}`;
}

export async function parseJsonBody<T extends z.ZodType>(
  request: Request,
  schema: T,
): Promise<z.infer<T>> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    throw new AppHttpError(
      400,
      "INVALID_INPUT",
      "Format JSON permintaan tidak valid.",
    );
  }

  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      if (
        issue.code === "unrecognized_keys" &&
        "keys" in issue &&
        Array.isArray(issue.keys)
      ) {
        for (const unknownKey of issue.keys) {
          if (typeof unknownKey === "string" && !fields[unknownKey]) {
            fields[unknownKey] = "Kolom tidak dikenali.";
          }
        }
        continue;
      }

      const key = issue.path.length > 0 ? issue.path.join(".") : "body";
      if (!fields[key]) {
        fields[key] = issue.message;
      }
    }

    throw new AppHttpError(
      400,
      "INVALID_INPUT",
      "Data permintaan tidak valid. Periksa kembali kolom yang diisi.",
      { fields },
    );
  }

  return parsed.data;
}
