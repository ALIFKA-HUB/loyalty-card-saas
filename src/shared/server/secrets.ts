import "server-only";
import crypto from "node:crypto";
import { readEnv } from "@/shared/server/env";
import { AppHttpError } from "@/shared/server/http";

const BACKUP_CODE_PATTERN = /^\d{8}$/;
const SCAN_TOKEN_PATTERN = /^lc1\.[A-Za-z0-9_-]{32,}$/;

export interface ScanSecretCandidate {
  backupCode: string;
  codeHashBytea: string;
}

export interface GeneratedScanSecrets {
  rawToken: string;
  tokenHashBytea: string;
  candidates: ScanSecretCandidate[];
}

export function hashScanToken(rawToken: string): string {
  const { SCAN_HMAC_SECRET } = readEnv();
  const digest = crypto
    .createHmac("sha256", SCAN_HMAC_SECRET)
    .update("scan-token-v1:", "utf8")
    .update(rawToken, "utf8")
    .digest("hex");
  return `\\x${digest}`;
}

export function hashScanCode(
  merchantId: string,
  normalizedCode: string,
): string {
  const { SCAN_HMAC_SECRET } = readEnv();
  const digest = crypto
    .createHmac("sha256", SCAN_HMAC_SECRET)
    .update(
      `scan-code-v1:${merchantId.toLowerCase()}:${normalizedCode}`,
      "utf8",
    )
    .digest("hex");
  return `\\x${digest}`;
}

export function normalizeBackupCode(raw: string): string {
  const stripped = raw.replace(/[\s-]+/g, "");
  if (!BACKUP_CODE_PATTERN.test(stripped)) {
    throw new AppHttpError(
      400,
      "INVALID_INPUT",
      "Kode cadangan harus terdiri dari 8 digit angka.",
      {
        fields: {
          backup_code: "Masukkan 8 digit angka kode cadangan.",
        },
      },
    );
  }
  return stripped;
}

export function formatBackupCode(code: string): string {
  const normalized = normalizeBackupCode(code);
  return `${normalized.slice(0, 4)} ${normalized.slice(4, 8)}`;
}

export function isValidScanTokenFormat(raw: string): boolean {
  return SCAN_TOKEN_PATTERN.test(raw);
}

export function generateScanSecrets(
  merchantId: string,
  candidateCount = 5,
): GeneratedScanSecrets {
  if (
    !Number.isInteger(candidateCount) ||
    candidateCount < 1 ||
    candidateCount > 20
  ) {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      "Jumlah kandidat kode cadangan tidak valid.",
    );
  }

  const rawToken = `lc1.${crypto.randomBytes(32).toString("base64url")}`;
  const tokenHashBytea = hashScanToken(rawToken);
  const candidates: ScanSecretCandidate[] = [];
  const seenCodes = new Set<string>();

  while (candidates.length < candidateCount) {
    const backupCode = crypto
      .randomInt(0, 100_000_000)
      .toString()
      .padStart(8, "0");
    if (seenCodes.has(backupCode)) {
      continue;
    }
    seenCodes.add(backupCode);
    candidates.push({
      backupCode,
      codeHashBytea: hashScanCode(merchantId, backupCode),
    });
  }

  return {
    rawToken,
    tokenHashBytea,
    candidates,
  };
}
