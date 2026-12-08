import type { CookieOptions } from "express";

export const createAuthCookieOptions = (production: boolean): {
  access: CookieOptions;
  refresh: CookieOptions;
  clear: CookieOptions;
} => {
  const shared: CookieOptions = {
    httpOnly: true,
    secure: production,
    sameSite: production ? "none" : "lax",
    path: "/",
  };

  return {
    access: { ...shared, maxAge: 24 * 60 * 60 * 1000 },
    refresh: { ...shared, maxAge: 7 * 24 * 60 * 60 * 1000 },
    clear: shared,
  };
};
