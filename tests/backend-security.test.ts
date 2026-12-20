import assert from "node:assert/strict";
import test, { after } from "node:test";
import { once } from "node:events";
import bcrypt from "bcryptjs";
import { Role } from "../generated/prisma/enums";
import { prisma } from "../src/lib/prisma";
import { auth } from "../src/middlewares/auth";
import { authService } from "../src/modules/auth/auth.service";
import { authController } from "../src/modules/auth/auth.controller";
import { createAuthCookieOptions } from "../src/modules/auth/auth.cookies";
import { otpService } from "../src/modules/auth/otp.service";
import { redisClient } from "../src/lib/redis";
import { transporter } from "../src/lib/mailer";
import { serviceService } from "../src/modules/service/service.service";
import { paymentService } from "../src/modules/payment/payment.service";
import { bookingService } from "../src/modules/booking/booking.service";
import { getPagination } from "../src/utils/pagination";
import { jwtUtils } from "../src/utils/jwt";
import config, { isProduction } from "../src/config";
import app from "../src/app";
import { allowedOrigins } from "../src/config";
import { overrideMethod } from "./test-mocks";

after(async () => { await prisma.$disconnect(); });

const mockMethod = overrideMethod;


test("registration normalizes email, hashes password, and starts email OTP verification", async (t) => {
  let createArgs: any;
  const createdUser = {
    id: "user-1", name: "Casey", email: "casey@example.com", role: Role.CUSTOMER,
    activeStatus: "UNBAN", isEmailVerified: false, createdAt: new Date(),
  };
  mockMethod(t, prisma.user, "findUnique", async () => null);
  mockMethod(t, prisma.user, "create", async (args) => { createArgs = args; return createdUser; });
  mockMethod(t, otpService, "sendOtp", async (email, purpose) => ({ message: `${email}:${purpose}` }));

  const result = await authService.registerUser({
    name: " Casey ", email: " CASEY@Example.com ", password: "correct horse battery staple",
  } as any);

  assert.equal(createArgs.data.email, "casey@example.com");
  assert.equal(createArgs.data.name, "Casey");
  assert.ok(await bcrypt.compare("correct horse battery staple", createArgs.data.password));
  assert.equal("password" in result.user, false);
  assert.equal(result.otp.message, "casey@example.com:EMAIL_VERIFICATION");
});

test("login verifies credentials and issues usable access and refresh tokens", async (t) => {
  const password = "correct horse battery staple";
  const hash = await bcrypt.hash(password, 4);
  mockMethod(t, prisma.user, "findUnique", async () => ({
    id: "user-login", name: "Login", email: "login@example.com", password: hash,
    role: Role.CUSTOMER, activeStatus: "UNBAN", isEmailVerified: true,
  }));
  mockMethod(t, prisma.authSession, "create", async (args) => ({ ...args.data }));
  const tokens = await authService.loginUser({ email: " LOGIN@example.com ", password } as any);
  assert.equal((jwtUtils.verifyToken(tokens.accessToken, config.jwt_access_secret) as any).success, true);
  assert.equal((jwtUtils.verifyToken(tokens.refreshToken, config.jwt_refresh_secret) as any).success, true);
  await assert.rejects(authService.loginUser({ email: "login@example.com", password: "wrong password" } as any), { statusCode: 401 });
});

test("email OTP verification updates only the matching unverified user", async (t) => {
  let updateArgs: any;
  mockMethod(t, prisma.user, "findUnique", async () => ({
    id: "user-otp", email: "otp@example.com", isEmailVerified: false,
  }));
  mockMethod(t, otpService, "verifyOtp", async (_email, purpose, code) => {
    assert.equal(purpose, "EMAIL_VERIFICATION");
    assert.equal(code, "123456");
    return { verified: true, message: "OTP verified" };
  });
  mockMethod(t, prisma.user, "update", async (args) => {
    updateArgs = args;
    return { id: "user-otp", email: "otp@example.com", isEmailVerified: true };
  });
  const result = await authService.verifyEmail({ email: " OTP@example.com ", otp: "123456" } as any);
  assert.deepEqual(updateArgs.where, { id: "user-otp" });
  assert.deepEqual(updateArgs.data, { isEmailVerified: true });
  assert.equal(result.user.isEmailVerified, true);
});

test("HttpOnly cookie settings are secure in production and usable in local development", () => {
  const development = createAuthCookieOptions(false);
  const production = createAuthCookieOptions(true);
  assert.equal(development.access.httpOnly, true);
  assert.equal(development.access.secure, false);
  assert.equal(development.access.sameSite, "lax");
  assert.equal(production.access.httpOnly, true);
  assert.equal(production.access.secure, true);
  assert.equal(production.access.sameSite, "none");
  assert.equal(production.refresh.maxAge, 7 * 24 * 60 * 60 * 1000);
});

test("login response sets HttpOnly cookies and does not expose JWTs in JSON", async (t) => {
  mockMethod(t, authService, "loginUser", async () => ({ accessToken: "access-secret", refreshToken: "refresh-secret" }));
  const cookies: any[] = [];
  let responseBody: any;
  const response: any = {
    cookie: (...args: any[]) => { cookies.push(args); return response; },
    status(code: number) { this.statusCode = code; return this; },
    json(body: any) { responseBody = body; return this; },
  };
  await authController.loginUser({ body: { email: "a@example.com", password: "password" } } as any, response, (error?: unknown) => {
    if (error) throw error;
  });
  assert.deepEqual(cookies.map(([name]) => name), ["accessToken", "refreshToken"]);
  assert.equal(cookies.every(([, , options]) => options.httpOnly), true);
  assert.equal(JSON.stringify(responseBody).includes("access-secret"), false);
  assert.equal(JSON.stringify(responseBody).includes("refresh-secret"), false);
});

test("OTP send/verify uses expiring Redis hashes, normalizes email and deletes a used code", async (t) => {
  const redis = new Map<string, string>();
  let message: any;
  mockMethod(t, redisClient, "exists", async () => 0);
  mockMethod(t, redisClient, "multi", () => {
    const tx: any = {
      setEx(key: string, _ttl: number, value: string) { redis.set(key, value); return tx; },
      exec: async () => [],
    };
    return tx;
  });
  mockMethod(t, redisClient, "get", async (key: string) => redis.get(key) ?? null);
  mockMethod(t, redisClient, "incr", async (key: string) => {
    const count = Number(redis.get(key) ?? "0") + 1;
    redis.set(key, String(count));
    return count;
  });
  mockMethod(t, redisClient, "del", async (keys: string[]) => {
    for (const key of keys) redis.delete(key);
    return keys.length;
  });
  mockMethod(t, transporter, "sendMail", async (options: any) => { message = options; return { accepted: [options.to] }; });

  await otpService.sendOtp(" OTP@example.com ", "EMAIL_VERIFICATION");
  assert.equal(message.to, "otp@example.com");
  const code = /Your OTP is (\d{6})/.exec(message.text)?.[1];
  assert.ok(code);
  const verified = await otpService.verifyOtp("otp@example.com", "EMAIL_VERIFICATION", code!);
  assert.equal(verified.verified, true);
  assert.equal([...redis.keys()].some((key) => key.includes(":code")), false);

  await otpService.sendOtp("otp@example.com", "PASSWORD_RESET");
  for (let attempt = 0; attempt < 4; attempt++) {
    await assert.rejects(otpService.verifyOtp("otp@example.com", "PASSWORD_RESET", "000000"), /Invalid OTP/);
  }
  await assert.rejects(
    otpService.verifyOtp("otp@example.com", "PASSWORD_RESET", "000000"),
    /Maximum OTP attempts exceeded/,
  );
});

test("authentication accepts session-bound Bearer tokens and enforces roles against current user state", async (t) => {
  const token = jwtUtils.createToken({
    id: "admin-1", email: "admin@example.com", name: "Admin", role: Role.ADMIN, sid: "admin-session",
  }, config.jwt_access_secret, "5m" as any);
  mockMethod(t, prisma.user, "findUnique", async () => ({ activeStatus: "UNBAN" }));
  mockMethod(t, prisma.authSession, "findFirst", async () => ({ id: "admin-session" }));
  let nextError: unknown;
  let requestUser: unknown;
  const req: any = { cookies: {}, headers: { authorization: `Bearer ${token}` } };
  const res: any = {};
  await auth(Role.ADMIN)(req, res, (error?: unknown) => { nextError = error; requestUser = req.user; });
  assert.equal(nextError, undefined);
  assert.equal((requestUser as any).role, Role.ADMIN);

  let roleError: any;
  await auth(Role.CUSTOMER)(req, res, (error?: unknown) => { roleError = error; });
  assert.equal(roleError.statusCode, 403);
});

test("authentication rejects invalid or missing tokens", async () => {
  let missingError: any;
  await auth(Role.ADMIN)({ cookies: {}, headers: {} } as any, {} as any, (error?: unknown) => { missingError = error; });
  assert.equal(missingError.statusCode, 401);

  let invalidError: any;
  await auth(Role.ADMIN)({ cookies: {}, headers: { authorization: "Bearer bad-token" } } as any, {} as any, (error?: unknown) => { invalidError = error; });
  assert.equal(invalidError.statusCode, 401);

  const legacyToken = jwtUtils.createToken({
    id: "legacy-user", email: "legacy@example.com", name: "Legacy", role: Role.CUSTOMER,
  }, config.jwt_access_secret, "5m" as any);
  let legacyError: any;
  await auth(Role.CUSTOMER)({ cookies: {}, headers: { authorization: `Bearer ${legacyToken}` } } as any, {} as any, (error?: unknown) => { legacyError = error; });
  assert.equal(legacyError.statusCode, 401);
});

test("Admin audit-log route rejects customers and CORS only grants credentialed configured origins", async (t) => {
  const server = app.listen(0);
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const customerToken = jwtUtils.createToken({
    id: "customer-1", email: "customer@example.com", name: "Customer", role: Role.CUSTOMER, sid: "customer-session",
  }, config.jwt_access_secret, "5m" as any);
  mockMethod(t, prisma.authSession, "findFirst", async () => ({ id: "customer-session" }));

  const denied = await fetch(`${baseUrl}/api/v1/admin/audit-logs`, {
    headers: { authorization: `Bearer ${customerToken}` },
  });
  assert.equal(denied.status, 403);

  const allowedOrigin = allowedOrigins[0]!;
  const preflight = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: "OPTIONS",
    headers: {
      origin: allowedOrigin,
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type",
    },
  });
  assert.equal(preflight.headers.get("access-control-allow-origin"), allowedOrigin);
  assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");
});

test("authenticated logout clears both cookies, is repeatable with Bearer auth, and rejects anonymous requests", async (t) => {
  mockMethod(t, prisma.user, "findUnique", async () => ({ activeStatus: "UNBAN" }));
  mockMethod(t, prisma.authSession, "findFirst", async () => ({ id: "logout-session" }));
  mockMethod(t, prisma.authSession, "updateMany", async () => ({ count: 1 }));
  const server = app.listen(0);
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const token = jwtUtils.createToken({
    id: "customer-logout", email: "logout@example.com", name: "Logout", role: Role.CUSTOMER, sid: "logout-session",
  }, config.jwt_access_secret, "5m" as any);

  for (let requestNumber = 0; requestNumber < 2; requestNumber++) {
    const response = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json() as any;
    assert.deepEqual(body.data, { authenticated: false });
    assert.equal(JSON.stringify(body).includes(token), false);

    const clearingCookies = response.headers.getSetCookie();
    assert.equal(clearingCookies.length, 2);
    for (const cookie of clearingCookies) {
      assert.match(cookie, /Expires=Thu, 01 Jan 1970/i);
      assert.match(cookie, /HttpOnly/i);
      assert.match(cookie, /Path=\//i);
      assert.match(cookie, isProduction ? /SameSite=None/i : /SameSite=Lax/i);
      assert.equal(/; Secure/i.test(cookie), isProduction);
    }
    assert.match(clearingCookies[0]!, /^accessToken=/);
    assert.match(clearingCookies[1]!, /^refreshToken=/);
  }

  const anonymous = await fetch(`${baseUrl}/api/v1/auth/logout`, { method: "POST" });
  assert.equal(anonymous.status, 401);
});

test("booking lookup scopes customer requests to their own booking (IDOR protection)", async (t) => {
  let where: any;
  mockMethod(t, prisma.booking, "findFirst", async (args) => { where = args.where; return null; });
  await assert.rejects(
    serviceLookupBooking("booking-owned-by-other", "customer-1", Role.CUSTOMER),
    { statusCode: 404 },
  );
  assert.deepEqual(where, { id: "booking-owned-by-other", customerId: "customer-1" });
});

test("payment lookup scopes customer access to owned payment and booking records", async (t) => {
  let where: any;
  mockMethod(t, prisma.payment, "findFirst", async (args) => { where = args.where; return null; });
  await assert.rejects(
    paymentService.getSinglePaymentFromDB("payment-not-owned", "customer-2", Role.CUSTOMER),
    /not found or access denied/i,
  );
  assert.deepEqual(where, {
    id: "payment-not-owned",
    OR: [
      { userId: "customer-2" },
      { booking: { is: { customerId: "customer-2" } } },
    ],
  });
});

test("payment API queries explicitly omit internal Stripe identifiers", async (t) => {
  let query: any;
  mockMethod(t, prisma.payment, "findFirst", async (args) => {
    query = args;
    return { id: "payment-1", userId: "customer-1" };
  });
  await paymentService.getSinglePaymentFromDB("payment-1", "customer-1", Role.CUSTOMER);
  assert.deepEqual(query.omit, {
    stripeCustomerId: true,
    stripeSessionId: true,
    stripeSubscriptionId: true,
  });
});

test("booking status update uses an atomic conditional status filter and rejects repeats", async (t) => {
  let statusFilter: any;
  const booking: any = {
    id: "booking-1", status: "PENDING", scheduledAt: new Date("2026-01-05T09:00:00Z"),
    service: { duration: 30 },
  };
  const tx: any = {
    booking: {
      findFirst: async () => ({ status: booking.status }),
      updateMany: async (args: any) => {
        statusFilter = args.where.status.in;
        if (!statusFilter.includes(booking.status)) return { count: 0 };
        booking.status = args.data.status;
        return { count: 1 };
      },
      findUniqueOrThrow: async () => booking,
    },
    auditLog: { create: async () => ({ id: "audit" }) },
  };
  mockMethod(t, prisma, "$transaction", async (callback: any) => callback(tx));
  const updated = await bookingService.updateBookingStatusInDB(
    "booking-1", { status: "ACCEPTED" as any }, "admin-1", Role.ADMIN,
  );
  assert.equal(updated.status, "ACCEPTED");
  assert.deepEqual(statusFilter, ["PENDING"]);
  await assert.rejects(
    bookingService.updateBookingStatusInDB("booking-1", { status: "ACCEPTED" as any }, "admin-1", Role.ADMIN),
    { statusCode: 409 },
  );
});

async function serviceLookupBooking(id: string, userId: string, role: Role) {
  const { bookingService } = await import("../src/modules/booking/booking.service");
  return bookingService.getSingleBookingForUserFromDB(id, userId, role);
}

test("Admin can backfill a legacy Service duration through the existing service update operation", async (t) => {
  let updateArgs: any;
  const tx: any = {
    service: {
      findFirst: async () => ({ id: "service-legacy", technicianId: "tech-1" }),
      updateMany: async (args: any) => { updateArgs = args; return { count: 1 }; },
      findUniqueOrThrow: async () => ({ id: "service-legacy", duration: 75 }),
    },
    booking: { findMany: async () => [] },
    availability: { findMany: async () => [] },
    auditLog: { create: async () => ({ id: "audit-1" }) },
    $queryRaw: async () => [],
  };
  mockMethod(t, prisma, "$transaction", async (callback: any) => callback(tx));
  const result = await serviceService.updateServiceInDB(
    "service-legacy", { duration: 75 }, "admin-1", Role.ADMIN,
  );
  assert.equal(updateArgs.data.duration, 75);
  assert.equal(result.duration, 75);
});

test("service search, category filtering, paging, and sorting reach Prisma with bounded pagination", async (t) => {
  let query: any;
  mockMethod(t, prisma.service, "findMany", async (args) => { query = args; return [{ id: "service-1" }]; });
  mockMethod(t, prisma.service, "count", async () => 121);
  const result = await serviceService.getAllServicesFromDB({
    search: "plumbing", type: "Repair", page: 2, limit: 20, sortBy: "price", sortOrder: "asc",
  });
  assert.equal(query.skip, 20);
  assert.equal(query.take, 20);
  assert.deepEqual(query.orderBy, { price: "asc" });
  assert.equal(query.where.deletedAt, null);
  assert.equal(query.where.category.name.equals, "Repair");
  assert.equal(result.total, 121);
  assert.equal(result.totalPages, 7);

  const pagination = getPagination({ query: { page: "3", limit: "500" } } as any);
  assert.deepEqual(pagination, { page: 3, limit: 100, skip: 200 });
});

test("service soft deletion preserves the row and hides it from ordinary service queries", async (t) => {
  let updateArgs: any;
  const tx: any = {
    service: {
      findFirst: async () => ({ id: "service-1", technicianId: "tech-1", title: "Repair", deletedAt: null }),
      updateMany: async (args: any) => { updateArgs = args; return { count: 1 }; },
    },
    auditLog: { create: async () => ({ id: "audit-1" }) },
  };
  mockMethod(t, prisma, "$transaction", async (callback: any) => callback(tx));
  const deleted = await serviceService.deleteServiceFromDB("service-1", "admin-1", Role.ADMIN);
  assert.equal(updateArgs.data.deletedAt instanceof Date, true);
  assert.equal(deleted.id, "service-1");
  assert.equal(deleted.deletedAt instanceof Date, true);
});

