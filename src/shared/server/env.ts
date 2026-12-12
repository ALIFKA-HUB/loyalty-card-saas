import "server-only";
import { z } from "zod";

export const ALLOWED_PUBLIC_ENV_KEYS = [
  "NEXT_PUBLIC_APP_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
] as const;

const httpUrlSchema = z
  .string()
  .url()
  .refine(
    (value) => value.startsWith("http://") || value.startsWith("https://"),
    "Harus berupa URL http atau https yang valid",
  );

const publicEnvSchema = z.object({
  NEXT_PUBLIC_APP_URL: httpUrlSchema,
  NEXT_PUBLIC_SUPABASE_URL: httpUrlSchema,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().trim().min(1),
});

const serverEnvSchema = publicEnvSchema
  .extend({
    SCAN_HMAC_SECRET: z.string().trim().min(32),
    MERGE_HMAC_SECRET: z.string().trim().min(32),
  })
  .superRefine((data, ctx) => {
    if (data.SCAN_HMAC_SECRET === data.MERGE_HMAC_SECRET) {
      ctx.addIssue({
        code: "custom",
        path: ["MERGE_HMAC_SECRET"],
        message: "MERGE_HMAC_SECRET harus berbeda dari SCAN_HMAC_SECRET",
      });
    }
  });

export type PublicEnv = z.infer<typeof publicEnvSchema>;
export type ServerEnv = z.infer<typeof serverEnvSchema>;

function formatEnvErrors(issues: z.core.$ZodIssue[]): string {
  return issues
    .map((issue) => {
      const key = issue.path.join(".") || "ENV";
      return `${key}: ${issue.message}`;
    })
    .join("; ");
}

export function readPublicEnv(
  source: NodeJS.ProcessEnv = process.env,
): PublicEnv {
  const parsed = publicEnvSchema.safeParse({
    NEXT_PUBLIC_APP_URL: source.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_SUPABASE_URL: source.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      source.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });

  if (!parsed.success) {
    throw new Error(
      `Konfigurasi publik tidak valid: ${formatEnvErrors(parsed.error.issues)}`,
    );
  }

  return parsed.data;
}

export function readEnv(source: NodeJS.ProcessEnv = process.env): ServerEnv {
  const parsed = serverEnvSchema.safeParse({
    NEXT_PUBLIC_APP_URL: source.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_SUPABASE_URL: source.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      source.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    SCAN_HMAC_SECRET: source.SCAN_HMAC_SECRET,
    MERGE_HMAC_SECRET: source.MERGE_HMAC_SECRET,
  });

  if (!parsed.success) {
    throw new Error(
      `Konfigurasi server tidak valid: ${formatEnvErrors(parsed.error.issues)}`,
    );
  }

  return parsed.data;
}
