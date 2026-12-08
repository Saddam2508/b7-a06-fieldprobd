import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { Role } from "../generated/prisma/enums";
import { prisma } from "../src/lib/prisma";
import { auth } from "../src/middlewares/auth";
import config from "../src/config";
import { authService } from "../src/modules/auth/auth.service";
import { authController } from "../src/modules/auth/auth.controller";
import { otpService } from "../src/modules/auth/otp.service";
import { jwtUtils } from "../src/utils/jwt";
import { overrideMethod } from "./test-mocks";

after(async () => { await prisma.$disconnect(); });

const mockMethod = overrideMethod;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const expires = (minutes = 30) => new Date(Date.now() + minutes * 60_000);

test("login creates a hashed server-side session and issues sid-bound tokens for every role", async (t) => {
  const password = "correct horse battery staple";
  const passwordHash = await bcrypt.hash(password, 4);
  let sessionCreate: any;
  let role: Role = Role.CUSTOMER;
  mockMethod(t, prisma.user, "findUnique", async () => ({
    id: "user-session", name: "Session User", email: "session@example.com",
    password: passwordHash, role, activeStatus: "UNBAN", isEmailVerified: true,
  }));
  mockMethod(t, prisma.authSession, "create", async (args) => { sessionCreate = args; return args.data; });

  for (const expectedRole of [Role.CUSTOMER, Role.TECHNICIAN, Role.ADMIN]) {
    role = expectedRole;
    const tokens = await authService.loginUser({ email: "session@example.com", password });
    const access = jwt.verify(tokens.accessToken, config.jwt_access_secret) as jwt.JwtPayload;
    const refresh = jwt.verify(tokens.refreshToken, config.jwt_refresh_secret) as jwt.JwtPayload;
    assert.equal(access.role, expectedRole);
    assert.equal(access.sid, refresh.sid);
    assert.equal(typeof refresh.jti, "string");
    assert.equal(sessionCreate.data.id, refresh.sid);
    assert.equal(sessionCreate.data.userId, "user-session");
    assert.equal(sessionCreate.data.refreshTokenHash, digest(tokens.refreshToken));
    assert.notEqual(sessionCreate.data.refreshTokenHash, tokens.refreshToken);
    assert.ok(sessionCreate.data.expiresAt instanceof Date);
  }
});

test("refresh rotates the token and reuse revokes that session", async (t) => {
  const sessionId = "session-rotation";
  const oldToken = jwtUtils.createToken({
    id: "user-rotation", name: "Rotation", email: "rotation@example.com",
    role: Role.CUSTOMER, sid: sessionId, jti: "rotation-jti-1",
  }, config.jwt_refresh_secret, "30m" as any);
  const session: any = {
    id: sessionId, userId: "user-rotation", refreshTokenHash: digest(oldToken),
    expiresAt: expires(), revokedAt: null,
  };
  const tx: any = {
    $queryRaw: async () => [],
    authSession: {
      findUnique: async () => session,
      update: async ({ data }: any) => Object.assign(session, data),
    },
    user: { findUnique: async () => ({
      id: "user-rotation", name: "Rotation", email: "rotation@example.com",
      role: Role.CUSTOMER, activeStatus: "UNBAN", isEmailVerified: true,
    }) },
  };
  mockMethod(t, prisma, "$transaction", async (callback: any) => callback(tx));

  const rotated = await authService.refreshToken(oldToken);
  assert.notEqual(rotated.refreshToken, oldToken);
  assert.equal(session.refreshTokenHash, digest(rotated.refreshToken));
  assert.equal((jwt.verify(rotated.refreshToken, config.jwt_refresh_secret) as jwt.JwtPayload).sid, sessionId);
  assert.equal((jwt.verify(rotated.accessToken, config.jwt_access_secret) as jwt.JwtPayload).sid, sessionId);

  await assert.rejects(authService.refreshToken(oldToken), { statusCode: 401 });
  assert.ok(session.revokedAt instanceof Date);
  await assert.rejects(authService.refreshToken(rotated.refreshToken), { statusCode: 401 });
});

test("refresh rejects an expired JWT and revokes a database-expired session", async (t) => {
  const sessionId = "session-expired";
  const expiredToken = jwtUtils.createToken({
    id: "user-expired", sid: sessionId, jti: "expired-jti",
  }, config.jwt_refresh_secret, "-1s" as any);
  await assert.rejects(authService.refreshToken(expiredToken), { statusCode: 401 });

  const validToken = jwtUtils.createToken({
    id: "user-expired", sid: sessionId, jti: "still-valid-jti",
  }, config.jwt_refresh_secret, "30m" as any);
  const session: any = {
    id: sessionId, userId: "user-expired", refreshTokenHash: digest(validToken),
    expiresAt: new Date(Date.now() - 1000), revokedAt: null,
  };
  const tx: any = {
    $queryRaw: async () => [],
    authSession: {
      findUnique: async () => session,
      update: async ({ data }: any) => Object.assign(session, data),
    },
    user: { findUnique: async () => null },
  };
  mockMethod(t, prisma, "$transaction", async (callback: any) => callback(tx));
  await assert.rejects(authService.refreshToken(validToken), { statusCode: 401 });
  assert.ok(session.revokedAt instanceof Date);
});

test("logout revokes only the current user's selected session", async (t) => {
  let updateArgs: any;
  mockMethod(t, prisma.authSession, "updateMany", async (args) => {
    updateArgs = args;
    return { count: 1 };
  });
  await authService.revokeSession("user-logout", "session-logout");
  assert.deepEqual(updateArgs.where, {
    id: "session-logout", userId: "user-logout", revokedAt: null,
  });
  assert.ok(updateArgs.data.revokedAt instanceof Date);
});

test("a refresh token cannot be used after logout revokes its session", async (t) => {
  const sessionId = "session-logout-refresh";
  const token = jwtUtils.createToken({
    id: "user-logout-refresh", name: "Logout", email: "logout@example.com",
    role: Role.CUSTOMER, sid: sessionId, jti: "logout-refresh-jti",
  }, config.jwt_refresh_secret, "30m" as any);
  const session: any = {
    id: sessionId, userId: "user-logout-refresh", refreshTokenHash: digest(token),
    expiresAt: expires(), revokedAt: null,
  };
  const tx: any = {
    $queryRaw: async () => [],
    authSession: {
      findUnique: async () => session,
      update: async ({ data }: any) => Object.assign(session, data),
    },
    user: { findUnique: async () => null },
  };
  mockMethod(t, prisma.authSession, "updateMany", async ({ data }: any) => {
    Object.assign(session, data);
    return { count: 1 };
  });
  mockMethod(t, prisma, "$transaction", async (callback: any) => callback(tx));

  await authService.revokeSession("user-logout-refresh", sessionId);
  await assert.rejects(authService.refreshToken(token), { statusCode: 401 });
});

test("password reset revokes every active session atomically with the password update", async (t) => {
  let userUpdate: any;
  let sessionUpdate: any;
  const oldRefreshToken = jwtUtils.createToken({
    id: "user-reset", sid: "session-reset", jti: "reset-before-password-change",
  }, config.jwt_refresh_secret, "30m" as any);
  const session: any = {
    id: "session-reset", userId: "user-reset", refreshTokenHash: digest(oldRefreshToken),
    expiresAt: expires(), revokedAt: null,
  };
  mockMethod(t, prisma.user, "findUnique", async () => ({
    id: "user-reset", email: "reset@example.com", isEmailVerified: true, activeStatus: "UNBAN",
  }));
  mockMethod(t, otpService, "verifyOtp", async () => ({ verified: true, message: "OTP verified" }));
  mockMethod(t, bcrypt, "hash", async () => "new-password-hash");
  const tx: any = {
    user: { update: async (args: any) => { userUpdate = args; return {}; } },
    $queryRaw: async () => [],
    authSession: {
      updateMany: async (args: any) => {
        sessionUpdate = args;
        session.revokedAt = args.data.revokedAt;
        return { count: 2 };
      },
      findUnique: async () => session,
    },
  };
  mockMethod(t, prisma, "$transaction", async (callback: any) => callback(tx));
  const result = await authService.resetPassword({
    email: "RESET@example.com", otp: "123456", newPassword: "new password",
    confirmPassword: "new password",
  } as any);
  assert.equal(result.message, "Password reset successfully");
  assert.deepEqual(userUpdate.where, { id: "user-reset" });
  assert.equal(userUpdate.data.password, "new-password-hash");
  assert.deepEqual(sessionUpdate.where, { userId: "user-reset", revokedAt: null });
  assert.ok(sessionUpdate.data.revokedAt instanceof Date);
  await assert.rejects(authService.refreshToken(oldRefreshToken), { statusCode: 401 });
});

test("refresh controller replaces both HttpOnly cookies without returning tokens in JSON", async (t) => {
  mockMethod(t, authService, "refreshToken", async () => ({
    accessToken: "rotated-access-token", refreshToken: "rotated-refresh-token",
  }));
  const cookies: any[] = [];
  let body: any;
  const response: any = {
    cookie: (...args: any[]) => { cookies.push(args); return response; },
    status(code: number) { this.statusCode = code; return this; },
    json(value: any) { body = value; return this; },
  };
  await authController.refreshToken({ cookies: { refreshToken: "old-refresh-token" } } as any, response, (error?: unknown) => {
    if (error) throw error;
  });
  assert.deepEqual(cookies.map(([name]) => name), ["accessToken", "refreshToken"]);
  assert.equal(cookies.every(([, , options]) => options.httpOnly), true);
  assert.equal(JSON.stringify(body).includes("rotated-access-token"), false);
  assert.equal(JSON.stringify(body).includes("rotated-refresh-token"), false);
});

test("cookie and Bearer access authentication validates active sessions for every role", async (t) => {
  mockMethod(t, prisma.authSession, "findFirst", async () => ({ id: "active-session" }));
  mockMethod(t, prisma.user, "findUnique", async () => ({ activeStatus: "UNBAN" }));

  for (const role of [Role.CUSTOMER, Role.TECHNICIAN, Role.ADMIN]) {
    const token = jwtUtils.createToken({
      id: `user-${role}`, email: `${role.toLowerCase()}@example.com`, name: role,
      role, sid: "active-session",
    }, config.jwt_access_secret, "5m" as any);

    for (const request of [
      { cookies: { accessToken: token }, headers: {} },
      { cookies: {}, headers: { authorization: `Bearer ${token}` } },
    ]) {
      let error: any;
      let requestUser: any;
      await auth(role)(request as any, {} as any, (nextError?: unknown) => {
        error = nextError;
        requestUser = (request as any).user;
      });
      assert.equal(error, undefined);
      assert.equal(requestUser.role, role);
      assert.equal(requestUser.sessionId, "active-session");
    }
  }
});

test("revoked sessions immediately reject cookie and Bearer access tokens", async (t) => {
  mockMethod(t, prisma.authSession, "findFirst", async () => null);
  const token = jwtUtils.createToken({
    id: "user-revoked", email: "revoked@example.com", name: "Revoked",
    role: Role.CUSTOMER, sid: "revoked-session",
  }, config.jwt_access_secret, "5m" as any);
  for (const request of [
    { cookies: { accessToken: token }, headers: {} },
    { cookies: {}, headers: { authorization: `Bearer ${token}` } },
  ]) {
    let error: any;
    await auth(Role.CUSTOMER)(request as any, {} as any, (nextError?: unknown) => { error = nextError; });
    assert.equal(error.statusCode, 401);
  }
});

test("session cleanup retains recent revocations and deletes old expired/revoked sessions", async (t) => {
  let deleteArgs: any;
  mockMethod(t, prisma.authSession, "deleteMany", async (args) => {
    deleteArgs = args;
    return { count: 3 };
  });
  const now = new Date("2026-12-08T00:00:00.000Z");
  const result = await authService.cleanupExpiredSessions(now);
  assert.equal(result.count, 3);
  const cutoff = new Date("2026-11-08T00:00:00.000Z");
  assert.deepEqual(deleteArgs.where.OR, [
    { expiresAt: { lt: cutoff } },
    { revokedAt: { lt: cutoff } },
  ]);
});
