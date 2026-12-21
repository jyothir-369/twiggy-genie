import { z } from 'zod';
import dotenv from 'dotenv';
dotenv.config();

const envSchema = z.object({
  DATABASE_URL: z.string().default('postgres://postgres:postgres@localhost:5432/twiggy'),
  AUTH_SECRET: z.string().default('test-auth-secret-key-32-bytes-minimum-1234567890'),
  CONFIRM_HMAC_SECRET: z.string().default('test-confirm-hmac-secret-32-bytes-1234567890'),
  APP_URL: z.string().optional(),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().optional(),
  GENIE_MODEL: z.string().default('gemini-2.5-flash'),
  LLM_PROVIDER: z.enum(['google', 'openrouter']).default('google'),
  OPENROUTER_API_KEY: z.string().optional(),
  SIM_SPEED: z.preprocess((val) => (val === '' || val === undefined ? 10 : Number(val)), z.number()).default(10),
  CONFIRM_TTL_S: z.preprocess((val) => (val === '' || val === undefined ? 600 : Number(val)), z.number()).default(600),
  HIGH_VALUE_PAISE: z.preprocess((val) => (val === '' || val === undefined ? 200000 : Number(val)), z.number()).default(200000),
  EVAL_MODE: z.preprocess((val) => (val === '' || val === undefined ? false : val === 'true'), z.boolean()).default(false),
  EVAL_SECRET: z.string().optional(),
  EVAL_DELIVERY_RADIUS_KM: z.preprocess((val) => (val === '' || val === undefined ? 15 : Number(val)), z.number()).default(15),
  CRON_SECRET: z.string().optional(),
});

const parseEnv = () => {
  const parsed = envSchema.safeParse(process.env);
  if (parsed.success) {
    return parsed.data;
  }
  // Fallback defaults for missing/unconfigured env in tests/development
  return {
    DATABASE_URL: process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/twiggy',
    AUTH_SECRET: process.env.AUTH_SECRET || 'test-auth-secret-key-32-bytes-minimum-1234567890',
    CONFIRM_HMAC_SECRET: process.env.CONFIRM_HMAC_SECRET || 'test-confirm-hmac-secret-32-bytes-1234567890',
    APP_URL: process.env.APP_URL,
    GOOGLE_GENERATIVE_AI_API_KEY: process.env.GOOGLE_GENERATIVE_AI_API_KEY,
    GENIE_MODEL: process.env.GENIE_MODEL || 'gemini-2.5-flash',
    LLM_PROVIDER: (process.env.LLM_PROVIDER as any) || 'google',
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    SIM_SPEED: 10,
    CONFIRM_TTL_S: 600,
    HIGH_VALUE_PAISE: 200000,
    EVAL_MODE: false,
    EVAL_SECRET: process.env.EVAL_SECRET,
    EVAL_DELIVERY_RADIUS_KM: 15,
    CRON_SECRET: process.env.CRON_SECRET,
  };
};

export const env = parseEnv();
