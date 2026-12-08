import type { NextFunction, Request, Response } from "express";
import type{ JwtPayload } from "jsonwebtoken";

import config from "../config";
import { catchAsync } from "../utils/catchAsync";
import { jwtUtils } from "../utils/jwt";
import { prisma } from "../lib/prisma";
import { Role } from "../../generated/prisma/enums";

const httpError = (message: string, statusCode: number) =>
  Object.assign(new Error(message), { statusCode });

declare global {
  namespace Express {
    interface Request {
      user?: {
        email: string;
        name: string;
        id: string;
        role: Role;
        sessionId?: string;
      };
    }
  }
}

// auth(Role.ADMIN, Role.USER, Role.TECHNICIAN)
// auth() => ...requiredRoles => [Role.ADMIN, Role.USER, Role.TECHNICIAN]
export const auth = (...requiredRoles: Role[]) => {
  return catchAsync(async (req: Request, res: Response, next: NextFunction) => {
    const token = req.cookies.accessToken
      ? req.cookies.accessToken
      : req.headers.authorization?.startsWith("Bearer ")
        ? req.headers.authorization?.split(" ")[1]
        : req.headers.authorization;

    if (!token) {
      throw httpError(
        "You are not logged in. Please log in to access this resource.",
        401,
      );
    }

    const verifiedToken = jwtUtils.verifyToken(token, config.jwt_access_secret);

    if (!verifiedToken.success) {
      throw httpError(verifiedToken.error, 401);
    }

    const { email, name, id, role, sid } = verifiedToken.data as JwtPayload & { sid?: unknown };

    if (typeof sid !== "string") {
      throw httpError("Session is no longer active. Please log in again.", 401);
    }
    const session = await prisma.authSession.findFirst({
      where: { id: sid, userId: id, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    const isLogoutRequest = req.method === "POST" && req.path === "/logout";
    if (!session && !isLogoutRequest) {
      throw httpError("Session is no longer active. Please log in again.", 401);
    }

    if (requiredRoles.length && !requiredRoles.includes(role)) {
      throw httpError(
        "Forbidden. You don't have permission to access this resource.",
        403,
      );
    }

    const user = await prisma.user.findUnique({
      where: {
        id,
        email,
        name,
        role,
      },
    });

    if (!user) {
      throw httpError("User not found. Please log in again.", 401);
    }

    if (user.activeStatus === "BAN") {
      throw httpError("Your account has been blocked. Please contact support.", 403);
    }

    req.user = {
      email,
      name,
      id,
      role,
      sessionId: sid,
    };

    next();
  });
};
