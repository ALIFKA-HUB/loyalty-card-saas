export interface ApiErrorPayload {
  code: string;
  message: string;
  retryable: boolean;
  fields?: Record<string, string>;
}

export type ApiResult<T> =
  | {
      ok: true;
      status: number;
      data: T;
      nextCursor?: string | null;
      requestId?: string;
    }
  | {
      ok: false;
      status: number;
      code: string;
      message: string;
      retryable: boolean;
      retryAfter?: number;
      fields?: Record<string, string>;
      requestId?: string;
    };

function parseRetryAfterHeader(response: Response): number | undefined {
  const raw = response.headers.get("retry-after")?.trim();
  if (!raw) {
    return undefined;
  }

  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.ceil(seconds);
  }

  const targetMs = Date.parse(raw);
  if (Number.isFinite(targetMs)) {
    const diffSeconds = Math.ceil((targetMs - Date.now()) / 1000);
    return diffSeconds > 0 ? diffSeconds : undefined;
  }

  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readErrorMessage(raw: unknown, fallback: string): ApiErrorPayload {
  if (!isRecord(raw) || !isRecord(raw.error)) {
    return {
      code: "INTERNAL_ERROR",
      message: fallback,
      retryable: true,
    };
  }

  const errObj = raw.error;
  const code =
    typeof errObj.code === "string" ? errObj.code : "INTERNAL_ERROR";
  const message =
    typeof errObj.message === "string" && errObj.message.trim().length > 0
      ? errObj.message
      : fallback;
  const retryable =
    typeof errObj.retryable === "boolean" ? errObj.retryable : false;

  let fields: Record<string, string> | undefined;
  if (isRecord(errObj.fields)) {
    const parsedFields: Record<string, string> = {};
    for (const [key, value] of Object.entries(errObj.fields)) {
      if (typeof value === "string" && value.trim().length > 0) {
        parsedFields[key] = value;
      }
    }
    if (Object.keys(parsedFields).length > 0) {
      fields = parsedFields;
    }
  }

  return { code, message, retryable, fields };
}

export function createIdempotencyKey(): string {
  return crypto.randomUUID();
}

export async function requestJson<T>(
  url: string,
  options: {
    method?: "GET" | "POST" | "PATCH";
    body?: unknown;
    idempotencyKey?: string;
    signal?: AbortSignal;
  } = {},
): Promise<ApiResult<T>> {
  const method = options.method ?? "GET";
  const headers = new Headers();
  headers.set("Accept", "application/json");

  if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  if (options.idempotencyKey) {
    headers.set("Idempotency-Key", options.idempotencyKey);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      credentials: "same-origin",
      cache: "no-store",
      signal: options.signal,
    });
  } catch {
    return {
      ok: false,
      status: 0,
      code: "STATUS_UNKNOWN",
      message:
        "Tidak dapat terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.",
      retryable: true,
    };
  }

  let parsedBody: unknown = null;
  try {
    parsedBody = await response.json();
  } catch {
    parsedBody = null;
  }

  const requestId =
    isRecord(parsedBody) && typeof parsedBody.request_id === "string"
      ? parsedBody.request_id
      : undefined;

  if (!response.ok) {
    const fallbackMessage =
      response.status === 401
        ? "Sesi Anda telah berakhir. Silakan masuk kembali."
        : response.status === 403
          ? "Anda tidak memiliki izin untuk tindakan ini."
          : response.status === 429
            ? "Terlalu banyak percobaan. Tunggu beberapa saat sebelum mencoba lagi."
            : "Permintaan gagal diproses. Periksa kembali isian Anda lalu coba lagi.";

    const mapped = readErrorMessage(parsedBody, fallbackMessage);
    const retryAfter = parseRetryAfterHeader(response);
    return {
      ok: false,
      status: response.status,
      code: mapped.code,
      message: mapped.message,
      retryable: mapped.retryable,
      ...(retryAfter !== undefined ? { retryAfter } : {}),
      fields: mapped.fields,
      requestId,
    };
  }

  if (!isRecord(parsedBody) || !("data" in parsedBody)) {
    return {
      ok: false,
      status: response.status,
      code: "INTERNAL_ERROR",
      message: "Respons server tidak lengkap. Muat ulang halaman lalu coba lagi.",
      retryable: true,
      requestId,
    };
  }

  const nextCursor =
    typeof parsedBody.next_cursor === "string" || parsedBody.next_cursor === null
      ? parsedBody.next_cursor
      : undefined;

  return {
    ok: true,
    status: response.status,
    data: parsedBody.data as T,
    nextCursor,
    requestId,
  };
}

export async function requestFormData<T>(
  url: string,
  formData: FormData,
  options: {
    idempotencyKey: string;
    signal?: AbortSignal;
  },
): Promise<ApiResult<T>> {
  const headers = new Headers();
  headers.set("Accept", "application/json");
  headers.set("Idempotency-Key", options.idempotencyKey);

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: formData,
      credentials: "same-origin",
      cache: "no-store",
      signal: options.signal,
    });
  } catch {
    return {
      ok: false,
      status: 0,
      code: "STATUS_UNKNOWN",
      message:
        "Tidak dapat terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.",
      retryable: true,
    };
  }

  let parsedBody: unknown = null;
  try {
    parsedBody = await response.json();
  } catch {
    parsedBody = null;
  }

  const requestId =
    isRecord(parsedBody) && typeof parsedBody.request_id === "string"
      ? parsedBody.request_id
      : undefined;

  if (!response.ok) {
    const mapped = readErrorMessage(
      parsedBody,
      "Gagal mengunggah berkas. Pastikan format PNG/WebP maksimal 2 MiB.",
    );
    const retryAfter = parseRetryAfterHeader(response);
    return {
      ok: false,
      status: response.status,
      code: mapped.code,
      message: mapped.message,
      retryable: mapped.retryable,
      ...(retryAfter !== undefined ? { retryAfter } : {}),
      fields: mapped.fields,
      requestId,
    };
  }

  if (!isRecord(parsedBody) || !("data" in parsedBody)) {
    return {
      ok: false,
      status: response.status,
      code: "INTERNAL_ERROR",
      message: "Respons server tidak lengkap. Coba lagi.",
      retryable: true,
      requestId,
    };
  }

  return {
    ok: true,
    status: response.status,
    data: parsedBody.data as T,
    requestId,
  };
}
