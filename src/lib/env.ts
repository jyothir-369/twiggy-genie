import { z } from 'zod';
import dotenv from 'dotenv';
import { execSync } from 'child_process';
dotenv.config();

const getUserEnv = (name: string): string | undefined => {
  if (process.env[name]) return process.env[name];
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return undefined;
  if (process.platform === 'win32') {
    try {
      const val = execSync(`powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('${name}', 'User')"`, { encoding: 'utf8' }).trim();
      if (val) return val;
    } catch {}
  }
  return undefined;
};

const envSchema = z.object({
  DATABASE_URL: z.string().default('postgres://postgres:postgres@localhost:5432/twiggy'),
  AUTH_SECRET: z.string().default('test-auth-secret-key-32-bytes-minimum-1234567890'),
  CONFIRM_HMAC_SECRET: z.string().default('test-confirm-hmac-secret-32-bytes-1234567890'),
  APP_URL: z.string().optional(),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().optional(),
  GENIE_MODEL: z.string().default('gemini-2.5-flash'),
  LLM_PROVIDER: z.enum(['google', 'openrouter', 'omniroute']).default('google'),
  OPENROUTER_API_KEY: z.string().optional(),
  OMNIROUTE_API_KEY: z.string().optional(),
  OMNIROUTE_BASE_URL: z.string().default('http://localhost:20128/v1'),
  SIM_SPEED: z.preprocess((val) => (val === '' || val === undefined ? 10 : Number(val)), z.number()).default(10),
  CONFIRM_TTL_S: z.preprocess((val) => (val === '' || val === undefined ? 600 : Number(val)), z.number()).default(600),
  HIGH_VALUE_PAISE: z.preprocess((val) => (val === '' || val === undefined ? 200000 : Number(val)), z.number()).default(200000),
  EVAL_MODE: z.preprocess((val) => (val === '' || val === undefined ? false : val === 'true'), z.boolean()).default(false),
  EVAL_SECRET: z.string().optional(),
  EVAL_DELIVERY_RADIUS_KM: z.preprocess((val) => (val === '' || val === undefined ? 15 : Number(val)), z.number()).default(15),
  CRON_SECRET: z.string().optional(),
});

const parseEnv = () => {
  const envWithUser = process.env as Record<string, string | undefined>;
  const resolvedEnv: Record<string, string | undefined> = {
    ...envWithUser,
    OMNIROUTE_API_KEY: envWithUser.OMNIROUTE_API_KEY || getUserEnv('OMNIROUTE_API_KEY'),
    OPENROUTER_API_KEY: envWithUser.OPENROUTER_API_KEY || getUserEnv('OPENROUTER_API_KEY'),
  };
  const parsed = envSchema.safeParse(resolvedEnv);
  if (parsed.success) {
    return parsed.data;
  }
  // Fallback defaults for missing/unconfigured env in tests/development
  return {
    DATABASE_URL: resolvedEnv.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/twiggy',
    AUTH_SECRET: resolvedEnv.AUTH_SECRET || 'test-auth-secret-key-32-bytes-minimum-1234567890',
    CONFIRM_HMAC_SECRET: resolvedEnv.CONFIRM_HMAC_SECRET || 'test-confirm-hmac-secret-32-bytes-1234567890',
    APP_URL: resolvedEnv.APP_URL,
    GOOGLE_GENERATIVE_AI_API_KEY: resolvedEnv.GOOGLE_GENERATIVE_AI_API_KEY,
    GENIE_MODEL: resolvedEnv.GENIE_MODEL || 'gemini-2.5-flash',
    LLM_PROVIDER: (resolvedEnv.LLM_PROVIDER as any) || 'google',
    OPENROUTER_API_KEY: resolvedEnv.OPENROUTER_API_KEY,
    OMNIROUTE_API_KEY: resolvedEnv.OMNIROUTE_API_KEY,
    OMNIROUTE_BASE_URL: resolvedEnv.OMNIROUTE_BASE_URL || 'http://localhost:20128/v1',
    SIM_SPEED: 10,
    CONFIRM_TTL_S: 600,
    HIGH_VALUE_PAISE: 200000,
    EVAL_MODE: false,
    EVAL_SECRET: resolvedEnv.EVAL_SECRET,
    EVAL_DELIVERY_RADIUS_KM: 15,
    CRON_SECRET: resolvedEnv.CRON_SECRET,
  };
};

export const env = parseEnv();
