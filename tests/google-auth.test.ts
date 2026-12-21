import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import test, { after } from "node:test";
import { OAuth2Client } from "google-auth-library";
import jwt from "jsonwebtoken";
import { Role } from "../generated/prisma/enums";
import app from "../src/app";
import config from "../src/config";
import { prisma } from "../src/lib/prisma";
import { authService } from "../src/modules/auth/auth.service";
import { googleTokenService } from "../src/modules/auth/google-token.service";
import { overrideMethod } from "./test-mocks";

after(async () => { await prisma.$disconnect(); });

const mockMethod = overrideMethod;
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });
const googleClaims = {
  sub: "google-sub-123",
  email: "new-customer@example.com",
  email_verified: true,
  name: "New Customer",
};

const configureGoogleVerifier = (t: Parameters<typeof mockMethod>[0]) => {
  const previousClientId = config.google_client_id;
  config.google_client_id = "google-client-id-for-tests";
  t.after(() => { config.google_client_id = previousClientId; });

  mockMethod(t, OAuth2Client.prototype, "getFederatedSignonCertsAsync", async () =>
    ({ certs: { "test-google-key": publicKeyPem }, format: "PEM" }) as any,
  );
};

const makeGoogleIdToken = (
  claims: Partial<typeof googleClaims> = {},
  options: { audience?: string; expiresIn?: string } = {},
) => jwt.sign(
  { ...googleClaims, ...claims },
  privateKey,
  {
    algorithm: "RS256",
    keyid: "test-google-key",
    issuer: "https://accounts.google.com",
    audience: options.audience ?? "google-client-id-for-tests",
    expiresIn: options.expiresIn ?? "5m",
  },
);

test("Google token verification enforces signature and configured audience", async (t) => {
  configureGoogleVerifier(t);
  const token = makeGoogleIdToken();
  assert.deepEqual(
    await googleTokenService.verifyGoogleIdToken(token),
    {
      googleSub: googleClaims.sub,
      email: googleClaims.email,
      name: googleClaims.name,
    },
  );
});

test("Google token verification rejects an unverified email", async (t) => {
  configureGoogleVerifier(t);
  const token = makeGoogleIdToken({ email_verified: false });
  await assert.rejects(googleTokenService.verifyGoogleIdToken(token), {
    statusCode: 401,
  });
});

test("invalid, expired, and wrong-audience tokens are rejected by Google's verifier", async (t) => {
  configureGoogleVerifier(t);
  const tokens = [
    "invalid-token",
    makeGoogleIdToken({}, { expiresIn: "-10m" }),
    makeGoogleIdToken({}, { audience: "another-google-client" }),
  ];
  for (const [index, idToken] of tokens.entries()) {
    const result = await googleTokenService.verifyGoogleIdToken(idToken).then(
      () => undefined,
      (error: any) => error.statusCode,
    );
    assert.equal(result, 401, `Token case ${index} should be rejected`);
  }
});

test("new Google users are CUSTOMER accounts with a profile and normal session tokens", async (t) => {
  configureGoogleVerifier(t);
  mockMethod(t, prisma.googleIdentity, "findUnique", async () => null);
  mockMethod(t, prisma.user, "findFirst", async () => null);

  let createdUser: any;
  let createdIdentity: any;
  mockMethod(t, prisma, "$transaction", async (callback: any) => callback({
    user: {
      create: async ({ data }: any) => {
        createdUser = data;
        return {
          id: "google-user-1",
          name: data.name,
          email: data.email,
          role: data.role,
        };
      },
    },
    googleIdentity: {
      create: async ({ data }: any) => { createdIdentity = data; },
    },
  }));
  let createdSession: any;
  mockMethod(t, prisma.authSession, "create", async (args) => {
    createdSession = args.data;
    return args.data;
  });

  const tokens = await authService.authenticateWithGoogle(makeGoogleIdToken());
  const access = jwt.verify(tokens.accessToken, config.jwt_access_secret) as jwt.JwtPayload;
  const refresh = jwt.verify(tokens.refreshToken, config.jwt_refresh_secret) as jwt.JwtPayload;

  assert.equal(createdUser.role, Role.CUSTOMER);
  assert.equal(createdUser.isEmailVerified, true);
  assert.deepEqual(createdUser.profile, { create: {} });
  assert.deepEqual(createdIdentity, { googleSub: googleClaims.sub, userId: "google-user-1" });
  assert.equal(access.sid, refresh.sid);
  assert.equal(createdSession.id, refresh.sid);
  assert.equal(createdSession.userId, "google-user-1");
  assert.notEqual(createdSession.refreshTokenHash, tokens.refreshToken);
});

test("Google login rejects a matching unlinked account and blocked users", async (t) => {
  configureGoogleVerifier(t);
  mockMethod(t, prisma.googleIdentity, "findUnique", async () => null);
  let existingUserQuery: any;
  mockMethod(t, prisma.user, "findFirst", async (args) => {
    existingUserQuery = args;
    return {
      id: "existing-user",
      email: googleClaims.email,
      activeStatus: "UNBAN",
      isEmailVerified: true,
    };
  });

  await assert.rejects(authService.authenticateWithGoogle(makeGoogleIdToken()), {
    statusCode: 409,
  });
  assert.deepEqual(existingUserQuery.where.email, {
    equals: googleClaims.email,
    mode: "insensitive",
  });
});

test("Google login reuses a linked identity but rejects banned accounts", async (t) => {
  configureGoogleVerifier(t);
  mockMethod(t, prisma.googleIdentity, "findUnique", async () => ({
    googleSub: googleClaims.sub,
    userId: "linked-user",
    user: {
      id: "linked-user",
      name: "Linked User",
      email: googleClaims.email,
      role: Role.CUSTOMER,
      activeStatus: "BAN",
      isEmailVerified: true,
    },
  }));

  await assert.rejects(authService.authenticateWithGoogle(makeGoogleIdToken()), {
    statusCode: 403,
  });
});

test("Google login creates a normal session for an existing linked identity", async (t) => {
  configureGoogleVerifier(t);
  const linkedUser = {
    id: "linked-customer",
    name: "Linked Customer",
    email: googleClaims.email,
    role: Role.CUSTOMER,
    activeStatus: "UNBAN",
    isEmailVerified: true,
  };
  mockMethod(t, prisma.googleIdentity, "findUnique", async () => ({
    googleSub: googleClaims.sub,
    userId: linkedUser.id,
    user: linkedUser,
  }));
  let sessionUserId: string | undefined;
  mockMethod(t, prisma.authSession, "create", async ({ data }: any) => {
    sessionUserId = data.userId;
    return data;
  });

  const tokens = await authService.authenticateWithGoogle(makeGoogleIdToken());
  assert.equal(sessionUserId, linkedUser.id);
  assert.equal(
    (jwt.verify(tokens.accessToken, config.jwt_access_secret) as jwt.JwtPayload).role,
    Role.CUSTOMER,
  );
});

test("Google identity linking requires a matching authenticated account and prevents duplicates", async (t) => {
  configureGoogleVerifier(t);
  const authenticatedUser = {
    id: "authenticated-customer",
    email: googleClaims.email,
    activeStatus: "UNBAN",
    isEmailVerified: true,
    googleIdentity: null,
  };
  let linkedIdentityFound: any = null;
  mockMethod(t, prisma.user, "findUnique", async () => authenticatedUser);
  mockMethod(t, prisma.googleIdentity, "findUnique", async () => linkedIdentityFound);
  let linkedIdentity: any;
  mockMethod(t, prisma.googleIdentity, "create", async ({ data }: any) => {
    linkedIdentity = data;
    return data;
  });

  assert.deepEqual(
    await authService.linkGoogleIdentity(authenticatedUser.id, makeGoogleIdToken()),
    { linked: true },
  );
  assert.deepEqual(linkedIdentity, {
    googleSub: googleClaims.sub,
    userId: authenticatedUser.id,
  });

  authenticatedUser.email = "different-email@example.com";
  await assert.rejects(
    authService.linkGoogleIdentity(authenticatedUser.id, makeGoogleIdToken()),
    { statusCode: 403 },
  );
  authenticatedUser.email = googleClaims.email;

  linkedIdentityFound = {
    googleSub: googleClaims.sub,
    userId: "another-user",
    user: { id: "another-user" },
  };
  await assert.rejects(
    authService.linkGoogleIdentity(authenticatedUser.id, makeGoogleIdToken()),
    { statusCode: 409 },
  );
});

test("Google login issues cookies accepted by /me, refresh, and logout", async (t) => {
  const identity = {
    googleSub: "google-sub-http",
    email: "http-customer@example.com",
    name: "HTTP Customer",
  };
  const user: any = {
    id: "google-http-user",
    name: identity.name,
    email: identity.email,
    role: Role.CUSTOMER,
    activeStatus: "UNBAN",
    isEmailVerified: true,
    profile: {},
  };
  let session: any;
  mockMethod(t, googleTokenService, "verifyGoogleIdToken", async () => identity);
  mockMethod(t, prisma.googleIdentity, "findUnique", async () => null);
  mockMethod(t, prisma.user, "findFirst", async () => null);
  mockMethod(t, prisma.user, "findUnique", async ({ where }: any) =>
    where.id ? user : null,
  );
  mockMethod(t, prisma.user, "findUniqueOrThrow", async () => user);
  mockMethod(t, prisma.user, "create", async () => user);
  mockMethod(t, prisma.authSession, "create", async ({ data }: any) => {
    session = { ...data, revokedAt: null };
    return session;
  });
  mockMethod(t, prisma.authSession, "findFirst", async () =>
    session && !session.revokedAt && session.expiresAt > new Date()
      ? { id: session.id }
      : null,
  );
  mockMethod(t, prisma.authSession, "updateMany", async ({ data }: any) => {
    if (session) Object.assign(session, data);
    return { count: 1 };
  });
  mockMethod(t, prisma, "$transaction", async (callback: any) => callback({
    $queryRaw: async () => [],
    user: {
      create: async ({ data }: any) => ({
        id: user.id,
        name: data.name,
        email: data.email,
        role: data.role,
      }),
      findUnique: async () => user,
    },
    googleIdentity: { create: async () => ({}) },
    authSession: {
      findUnique: async () => session,
      update: async ({ data }: any) => Object.assign(session, data),
    },
  }));

  const server = app.listen(0);
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) =>
    server.close((error) => error ? reject(error) : resolve()),
  ));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const login = await fetch(`${baseUrl}/api/auth/google`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ idToken: "google-http-id-token" }),
  });
  assert.equal(login.status, 200);
  const loginCookies = login.headers.getSetCookie();
  assert.equal(loginCookies.length, 2);
  assert.ok(loginCookies.every((cookie) => /HttpOnly/i.test(cookie)));
  let cookieHeader = loginCookies.map((cookie) => cookie.split(";")[0]).join("; ");

  const me = await fetch(`${baseUrl}/api/v1/auth/me`, {
    headers: { cookie: cookieHeader },
  });
  assert.equal(me.status, 200);
  const meBody = await me.json() as any;
  assert.equal(meBody.data.profile.id, user.id);

  const refresh = await fetch(`${baseUrl}/api/auth/refresh-token`, {
    method: "POST",
    headers: { cookie: cookieHeader },
  });
  assert.equal(refresh.status, 200);
  const refreshedCookies = refresh.headers.getSetCookie();
  assert.equal(refreshedCookies.length, 2);
  cookieHeader = refreshedCookies.map((cookie) => cookie.split(";")[0]).join("; ");

  const logout = await fetch(`${baseUrl}/api/auth/logout`, {
    method: "POST",
    headers: { cookie: cookieHeader },
  });
  assert.equal(logout.status, 200);
  assert.ok(session.revokedAt instanceof Date);
  assert.equal(logout.headers.getSetCookie().length, 2);
});
