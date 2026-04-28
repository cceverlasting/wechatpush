import { z } from "zod";

export const envSchema = z.object({
  APP_BASE_URL: z.string().url().default("http://localhost:3000"),
  APP_ENV: z.string().default("development"),
  APP_SECRET: z.string().min(1).optional(),
  FEISHU_APP_ID: z.string().min(1),
  FEISHU_APP_SECRET: z.string().min(1),
  FEISHU_ENABLE_ENCRYPTION: z.coerce.boolean().default(false),
  FEISHU_ENCRYPT_KEY: z.string().optional(),
  FEISHU_VERIFICATION_TOKEN: z.string().min(1),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function parseEnv(source: Record<string, unknown>): AppEnv {
  return envSchema.parse(source);
}

export function getEnv(): AppEnv {
  cachedEnv ??= parseEnv(process.env);
  return cachedEnv;
}
