import rateLimit from "express-rate-limit";

const base = {
  standardHeaders: "draft-8" as const,
  legacyHeaders: false,
  message: { success: false, statusCode: 429, message: "Too many requests. Please try again later." },
};

export const authRateLimiter = rateLimit({ ...base, windowMs: 15 * 60_000, limit: 12 });
export const otpRateLimiter = rateLimit({ ...base, windowMs: 15 * 60_000, limit: 5 });
