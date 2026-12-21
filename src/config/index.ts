import dotenv from "dotenv";
import path from "path";
import { z } from "zod";

dotenv.config({ path: path.join(process.cwd(), ".env") });

const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.string().regex(/^\d+$/).default("5000"),
  DATABASE_URL: z.string().min(1),
  APP_URL: z.string().url(),
  CORS_ORIGINS: z.string().optional().refine((value) =>
    !value || value.split(",").every((item) => {
      try {
        const url = new URL(item.trim());
        return url.origin === item.trim();
      } catch {
        return false;
      }
    }), "CORS_ORIGINS must be a comma-separated list of origins without paths"),
  BCRYPT_SALT_ROUNDS: z.string().regex(/^\d+$/).default("12"),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_ACCESS_EXPIRES_IN: z.string().min(1),
  JWT_REFRESH_EXPIRES_IN: z.string().min(1),
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  STRIPE_PUBLISHABLE_KEY: z.string().min(1),
  STRIPE_SECRET_KEY: z.string().min(1),
  STRIPE_PRICE_ID: z.string().min(1),
  STRIPE_WEBHOOK_SECRET: z.string().min(1),
  REDIS_URL: z.string().min(1),
  OTP_SECRET: z.string().min(16),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.string().regex(/^\d+$/).default("587"),
  SMTP_USER: z.string().min(1),
  SMTP_PASS: z.string().min(1),
  SMTP_FROM: z.string().optional(),
}).superRefine((value, context) => {
  if (value.NODE_ENV === "production") {
    const secretKeys = ["JWT_ACCESS_SECRET", "JWT_REFRESH_SECRET", "OTP_SECRET"] as const;
    for (const key of secretKeys) {
      if (value[key].length < 32) {
        context.addIssue({ code: "custom", path: [key], message: "Must contain at least 32 characters in production" });
      }
      if (/replace|placeholder|example|change-me/i.test(value[key])) {
        context.addIssue({ code: "custom", path: [key], message: "Must not use an example or placeholder secret in production" });
      }
    }

    for (let left = 0; left < secretKeys.length; left++) {
      for (let right = left + 1; right < secretKeys.length; right++) {
        const leftKey = secretKeys[left]!;
        const rightKey = secretKeys[right]!;
        if (value[leftKey] === value[rightKey]) {
          context.addIssue({
            code: "custom",
            path: [rightKey],
            message: "Production JWT and OTP secrets must be unique",
          });
        }
      }
    }
  }
});

export const validateEnvironment = () => {
  const parsed = environmentSchema.safeParse(process.env);
  if (!parsed.success) {
    const invalidKeys = parsed.error.issues.map((issue) => issue.path.join("."));
    throw new Error(`Invalid environment configuration: ${invalidKeys.join(", ")}`);
  }
  return parsed.data;
};

const env = validateEnvironment();

export const isProduction = env.NODE_ENV === "production";

export const allowedOrigins = (env.CORS_ORIGINS ?? env.APP_URL)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

export default {
  node_env: env.NODE_ENV,
  port: Number(env.PORT),
  database_url: env.DATABASE_URL,
  app_url: env.APP_URL,
  allowed_origins: allowedOrigins,
  bcrypt_salt_rounds: env.BCRYPT_SALT_ROUNDS,
  jwt_access_secret: env.JWT_ACCESS_SECRET,
  jwt_refresh_secret: env.JWT_REFRESH_SECRET,
  jwt_access_expires_in: env.JWT_ACCESS_EXPIRES_IN,
  jwt_refresh_expires_in: env.JWT_REFRESH_EXPIRES_IN,
  google_client_id: env.GOOGLE_CLIENT_ID,
  stripe_publish_key: env.STRIPE_PUBLISHABLE_KEY,
  stripe_secret_key: env.STRIPE_SECRET_KEY,
  stripe_price_id: env.STRIPE_PRICE_ID,
  stripe_webhook_secret: env.STRIPE_WEBHOOK_SECRET,
  REDIS_URL: env.REDIS_URL,
  OTP_SECRET: env.OTP_SECRET,
  smtp_host: env.SMTP_HOST,
  smtp_port: Number(env.SMTP_PORT),
  smtp_user: env.SMTP_USER,
  smtp_pass: env.SMTP_PASS,
  smtp_from: env.SMTP_FROM,
};
