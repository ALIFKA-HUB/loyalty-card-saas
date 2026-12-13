import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { z } from "zod";
import type { Actor } from "@/features/identity/session";
import { requireOwnerForMerchant, type RpcExecutionContext } from "@/features/merchants/staff";
import { AppHttpError } from "@/shared/server/http";
import type { Database } from "@/shared/supabase/database.types";
import { createSupabaseServerClient } from "@/shared/supabase/server";

export const CARD_TEXT_LIGHT = "#FFFCF4" as const;
export const CARD_TEXT_DARK = "#211F1B" as const;
export const MIN_CONTRAST_RATIO = 4.5;
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;
export const LOGO_SIGNED_URL_TTL_SECONDS = 300;
export const MERCHANT_LOGO_BUCKET = "merchant-logos";

const HEX_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

function srgbChannelToLinear(channel255: number): number {
  const c = channel255 / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  if (!HEX_COLOR_PATTERN.test(hex)) {
    throw new AppHttpError(
      400,
      "INVALID_INPUT",
      "Format warna hex harus 6 digit (#RRGGBB).",
    );
  }
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

export function contrastRatio(hexA: string, hexB: string): number {
  const lA = relativeLuminance(hexA);
  const lB = relativeLuminance(hexB);
  const lighter = Math.max(lA, lB);
  const darker = Math.min(lA, lB);
  return (lighter + 0.05) / (darker + 0.05);
}

export function pickReadableTextColor(
  cardColor: string,
): typeof CARD_TEXT_LIGHT | typeof CARD_TEXT_DARK {
  const lightContrast = contrastRatio(cardColor, CARD_TEXT_LIGHT);
  const darkContrast = contrastRatio(cardColor, CARD_TEXT_DARK);
  return lightContrast >= darkContrast ? CARD_TEXT_LIGHT : CARD_TEXT_DARK;
}

export function validateBrandColorReadability(cardColor: string): boolean {
  if (!HEX_COLOR_PATTERN.test(cardColor)) {
    return false;
  }
  const bestContrast = Math.max(
    contrastRatio(cardColor, CARD_TEXT_LIGHT),
    contrastRatio(cardColor, CARD_TEXT_DARK),
  );
  return bestContrast >= MIN_CONTRAST_RATIO;
}

export const brandSchema = z
  .object({
    logo_path: z
      .string()
      .trim()
      .min(1, "Path logo tidak boleh kosong.")
      .max(256, "Path logo terlalu panjang.")
      .nullable()
      .optional()
      .transform((value) => (value === undefined ? null : value)),
    card_color: z
      .string()
      .trim()
      .regex(HEX_COLOR_PATTERN, "Warna kartu harus berupa hex 6 digit (#RRGGBB).")
      .transform((value) => value.toUpperCase())
      .refine(
        validateBrandColorReadability,
        "Pilih warna kartu yang lebih gelap atau lebih terang agar teks terbaca dengan kontras minimal 4,5:1.",
      ),
    foil: z.enum(["sweep", "fine_lines"], {
      error: "Motif foil harus sweep atau fine_lines.",
    }),
    stamp_icon: z.enum(["cup", "bean", "star"], {
      error: "Ikon cap harus cup, bean, atau star.",
    }),
  })
  .strict();

export type BrandInput = z.infer<typeof brandSchema>;

export interface BrandWithSignedLogo extends BrandInput {
  logo_url: string | null;
}

export function detectImageFormat(buffer: Buffer): "png" | "webp" | null {
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "png";
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }

  return null;
}

export async function sanitizeLogoBuffer(rawBuffer: Buffer): Promise<{
  buffer: Buffer;
  contentType: "image/png" | "image/webp";
  extension: "png" | "webp";
}> {
  if (rawBuffer.length === 0) {
    throw new AppHttpError(400, "INVALID_INPUT", "Berkas logo tidak boleh kosong.", {
      fields: { file: "Berkas logo tidak boleh kosong." },
    });
  }

  if (rawBuffer.length > MAX_LOGO_BYTES) {
    throw new AppHttpError(
      400,
      "INVALID_INPUT",
      "Ukuran berkas logo melebihi batas 2 MiB.",
      { fields: { file: "Ukuran logo maksimal 2 MiB." } },
    );
  }

  const detected = detectImageFormat(rawBuffer);
  if (!detected) {
    throw new AppHttpError(
      400,
      "INVALID_INPUT",
      "Format berkas logo harus berupa gambar PNG atau WebP yang valid.",
      { fields: { file: "Gunakan berkas PNG atau WebP yang valid." } },
    );
  }

  try {
    const pipeline = sharp(rawBuffer, {
      limitInputPixels: 25_000_000,
      failOn: "error",
    });
    const metadata = await pipeline.metadata();

    if (
      !metadata.width ||
      !metadata.height ||
      metadata.format !== detected
    ) {
      throw new AppHttpError(
        400,
        "INVALID_INPUT",
        "Gambar logo rusak atau format tidak sesuai.",
        { fields: { file: "Unggah ulang gambar PNG atau WebP yang valid." } },
      );
    }

    const resized = sharp(rawBuffer, {
      limitInputPixels: 25_000_000,
      failOn: "error",
    })
      .rotate()
      .resize(512, 512, { fit: "inside", withoutEnlargement: true });

    const cleanBuffer =
      detected === "png"
        ? await resized.png({ compressionLevel: 9 }).toBuffer()
        : await resized.webp({ quality: 88 }).toBuffer();

    if (cleanBuffer.length === 0 || cleanBuffer.length > MAX_LOGO_BYTES) {
      throw new AppHttpError(
        400,
        "INVALID_INPUT",
        "Ukuran hasil pemrosesan logo melebihi batas 2 MiB.",
        { fields: { file: "Gunakan gambar beresolusi lebih kecil." } },
      );
    }

    return {
      buffer: cleanBuffer,
      contentType: detected === "png" ? "image/png" : "image/webp",
      extension: detected,
    };
  } catch (err) {
    if (err instanceof AppHttpError) {
      throw err;
    }
    throw new AppHttpError(
      400,
      "INVALID_INPUT",
      "Berkas gambar logo tidak dapat diproses. Gunakan PNG atau WebP yang valid.",
      { fields: { file: "Berkas gambar tidak valid atau rusak." } },
    );
  }
}

export async function signLogoPath(
  supabase: SupabaseClient<Database>,
  logoPath: string | null | undefined,
): Promise<string | null> {
  if (!logoPath) {
    return null;
  }

  const { data, error } = await supabase.storage
    .from(MERCHANT_LOGO_BUCKET)
    .createSignedUrl(logoPath, LOGO_SIGNED_URL_TTL_SECONDS);

  if (error || !data?.signedUrl) {
    return null;
  }

  return data.signedUrl;
}

export async function uploadMerchantLogo(
  actor: Actor,
  merchantId: string,
  file: File,
  context: Pick<RpcExecutionContext, "supabase"> = {},
): Promise<{ logo_path: string; logo_url: string }> {
  requireOwnerForMerchant(actor, merchantId);

  if (file.size === 0 || file.size > MAX_LOGO_BYTES) {
    throw new AppHttpError(
      400,
      "INVALID_INPUT",
      file.size === 0
        ? "Berkas logo tidak boleh kosong."
        : "Ukuran berkas logo maksimal 2 MiB.",
      {
        fields: {
          file:
            file.size === 0
              ? "Pilih berkas PNG atau WebP."
              : "Ukuran logo maksimal 2 MiB.",
        },
      },
    );
  }

  const rawBuffer = Buffer.from(await file.arrayBuffer());
  const sanitized = await sanitizeLogoBuffer(rawBuffer);

  const supabase = context.supabase ?? (await createSupabaseServerClient());
  const objectPath = `${merchantId}/${crypto.randomUUID()}.${sanitized.extension}`;

  const { error: uploadError } = await supabase.storage
    .from(MERCHANT_LOGO_BUCKET)
    .upload(objectPath, sanitized.buffer, {
      contentType: sanitized.contentType,
      upsert: false,
    });

  if (uploadError) {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      "Gagal mengunggah logo ke penyimpanan privat. Silakan coba lagi.",
    );
  }

  const logoUrl = await signLogoPath(supabase, objectPath);
  if (!logoUrl) {
    throw new AppHttpError(
      500,
      "INTERNAL_ERROR",
      "Gagal membuat tautan pratinjau logo.",
    );
  }

  return {
    logo_path: objectPath,
    logo_url: logoUrl,
  };
}
