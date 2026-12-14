import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

// Load server/.env first, then the repo root .env (without overriding).
dotenv.config({ path: path.resolve(process.cwd(), "server/.env") });
dotenv.config({ path: path.resolve(process.cwd(), ".env") });

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(8787),
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  SUPABASE_URL: z
    .string()
    .url("SUPABASE_URL must be a valid URL (https://xxx.supabase.co)"),
  SUPABASE_ANON_KEY: z
    .string()
    .min(20, "SUPABASE_ANON_KEY looks too short"),
  ALLOWED_ORIGINS: z.string().default("http://localhost:5173,http://localhost:4173"),
  MAX_TRANSFERS_PER_HOST: z.coerce.number().int().min(1).max(64).default(8),
  PASSWORD_ATTEMPTS_PER_10_MIN: z.coerce.number().int().min(1).max(100).default(10),
  PRESENCE_CACHE_MS: z.coerce.number().int().min(0).max(60000).default(10000),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `  • ${issue.path.join(".")}: ${issue.message}`)
    .join("\n");
  console.error(
    `\n[droply-signal] Invalid environment configuration:\n${details}\n\n` +
      "Copy server/.env.example to server/.env and fill in the values.\n",
  );
  process.exit(1);
}

const raw = parsed.data;

export const config = {
  port: raw.PORT,
  isProduction: raw.NODE_ENV === "production",
  nodeEnv: raw.NODE_ENV,
  supabaseUrl: raw.SUPABASE_URL.replace(/\/+$/, ""),
  supabaseAnonKey: raw.SUPABASE_ANON_KEY,
  allowedOrigins: raw.ALLOWED_ORIGINS.split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean),
  maxTransfersPerHost: raw.MAX_TRANSFERS_PER_HOST,
  passwordAttemptsPer10Min: raw.PASSWORD_ATTEMPTS_PER_10_MIN,
  presenceCacheMs: raw.PRESENCE_CACHE_MS,
} as const;

export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) {
    // Non-browser clients (health checks, tests) have no Origin header.
    // Allow them only outside production.
    return !config.isProduction;
  }

  const normalized = origin.replace(/\/+$/, "");

  if (config.allowedOrigins.includes("*")) return true;
  if (config.allowedOrigins.includes(normalized)) return true;

  // Convenience for local development on any Vite port.
  if (!config.isProduction && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalized)) {
    return true;
  }

  return false;
}
