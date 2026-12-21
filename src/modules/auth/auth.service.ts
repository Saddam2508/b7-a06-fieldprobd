
import bcrypt from "bcryptjs";
import { createHash, randomUUID } from "node:crypto";
import { JwtPayload, SignOptions } from "jsonwebtoken";
import jwt from "jsonwebtoken";
import { Prisma } from "../../../generated/prisma/client";
import { Role } from "../../../generated/prisma/enums";
import config from "../../config";
import { prisma } from "../../lib/prisma";
import { jwtUtils } from "../../utils/jwt";
import { otpService } from "./otp.service";
import { googleTokenService } from "./google-token.service";
import {
  ILoginUser,
  IRegisterUser,
  IVerifyEmail,
  IResendVerificationOtp,
  IForgotPassword,
  IResetPassword,
} from "./auth.interface";

const hashRefreshToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

const getTokenExpiry = (token: string) => {
  const decoded = jwt.decode(token) as JwtPayload | null;
  if (!decoded?.exp) throw new Error("Could not determine refresh token expiry");
  return new Date(decoded.exp * 1000);
};

const authError = (message = "Invalid or expired refresh token", statusCode = 401) =>
  Object.assign(new Error(message), { statusCode });

const issueAuthTokens = async (user: {
  id: string;
  name: string;
  email: string;
  role: Role;
}) => {
  const sessionId = randomUUID();
  const refreshJwtPayload = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    sid: sessionId,
    jti: randomUUID(),
  };

  const refreshToken = jwtUtils.createToken(
    refreshJwtPayload,
    config.jwt_refresh_secret,
    config.jwt_refresh_expires_in as SignOptions,
  );

  await prisma.authSession.create({
    data: {
      id: sessionId,
      userId: user.id,
      refreshTokenHash: hashRefreshToken(refreshToken),
      expiresAt: getTokenExpiry(refreshToken),
    },
  });

  return {
    accessToken: jwtUtils.createToken(
      refreshJwtPayload,
      config.jwt_access_secret,
      config.jwt_access_expires_in as SignOptions,
    ),
    refreshToken,
  };
};

const googleAccountError = (message: string, statusCode: number) =>
  Object.assign(new Error(message), { statusCode });

const findGoogleIdentity = (googleSub: string) =>
  prisma.googleIdentity.findUnique({
    where: { googleSub },
    include: { user: true },
  });

const ensureGoogleAccountCanAuthenticate = (user: {
  activeStatus: string;
  isEmailVerified: boolean;
}) => {
  if (user.activeStatus === "BAN") {
    throw googleAccountError("Your account has been blocked. Please contact support.", 403);
  }
  if (!user.isEmailVerified) {
    throw googleAccountError("Please verify your email before logging in.", 403);
  }
};

const authenticateWithGoogle = async (idToken: string) => {
  const identity = await googleTokenService.verifyGoogleIdToken(idToken);
  const linkedIdentity = await findGoogleIdentity(identity.googleSub);
  if (linkedIdentity) {
    ensureGoogleAccountCanAuthenticate(linkedIdentity.user);
    return issueAuthTokens(linkedIdentity.user);
  }

  const existingUser = await prisma.user.findFirst({
    where: { email: { equals: identity.email, mode: "insensitive" } },
  });
  if (existingUser) {
    if (existingUser.activeStatus === "BAN") {
      throw googleAccountError("Your account has been blocked. Please contact support.", 403);
    }
    throw googleAccountError(
      "An account with this email already exists. Log in and link Google from your account.",
      409,
    );
  }

  try {
    const user = await prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          name: identity.name,
          email: identity.email,
          password: await bcrypt.hash(randomUUID(), 10),
          isEmailVerified: true,
          role: Role.CUSTOMER,
          profile: { create: {} },
        },
        select: { id: true, name: true, email: true, role: true },
      });
      await tx.googleIdentity.create({
        data: { googleSub: identity.googleSub, userId: createdUser.id },
      });
      return createdUser;
    });
    return issueAuthTokens(user);
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
      throw error;
    }

    const concurrentlyLinkedIdentity = await findGoogleIdentity(identity.googleSub);
    if (concurrentlyLinkedIdentity) {
      ensureGoogleAccountCanAuthenticate(concurrentlyLinkedIdentity.user);
      return issueAuthTokens(concurrentlyLinkedIdentity.user);
    }

    throw googleAccountError(
      "An account with this email already exists. Log in and link Google from your account.",
      409,
    );
  }
};

const linkGoogleIdentity = async (userId: string, idToken: string) => {
  const identity = await googleTokenService.verifyGoogleIdToken(idToken);
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { googleIdentity: true },
  });
  if (!user) throw googleAccountError("User not found", 404);
  ensureGoogleAccountCanAuthenticate(user);
  if (user.email.toLowerCase() !== identity.email) {
    throw googleAccountError("The Google account email must match your account email", 403);
  }

  const existingIdentity = await findGoogleIdentity(identity.googleSub);
  if (existingIdentity) {
    if (existingIdentity.userId === user.id) return { linked: true };
    throw googleAccountError("This Google account is already linked to another user", 409);
  }
  if (user.googleIdentity) {
    throw googleAccountError("A Google account is already linked to this user", 409);
  }

  try {
    await prisma.googleIdentity.create({
      data: { googleSub: identity.googleSub, userId: user.id },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw googleAccountError("This Google account is already linked to another user", 409);
    }
    throw error;
  }
  return { linked: true };
};

// ========================================
// 1. REGISTER USER
// ========================================

const registerUser = async (payload: IRegisterUser) => {
  const { name, email, password } = payload;

  const normalizedEmail = email.trim().toLowerCase();

  // Check existing user
  const existingUser = await prisma.user.findUnique({
    where: {
      email: normalizedEmail,
    },
  });

  if (existingUser) {
    if (!existingUser.isEmailVerified) {
      throw new Error(
        "This email is already registered but not verified. Please verify your email.",
      );
    }

    throw new Error("An account with this email already exists");
  }

  // Hash password
  const hashedPassword = await bcrypt.hash(password, 10);

  // Create user
  const user = await prisma.user.create({
    data: {
      name: name.trim(),
      email: normalizedEmail,
      password: hashedPassword,
      // role and activeStatus use Prisma defaults
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      activeStatus: true,
      isEmailVerified: true,
      createdAt: true,
    },
  });

  // Send email verification OTP
  const otpResponse = await otpService.sendOtp(
    normalizedEmail,
    "EMAIL_VERIFICATION",
  );

  return {
    message: "Registration successful. Please verify your email.",
    user,
    otp: otpResponse,
  };
};

// ========================================
// 2. VERIFY EMAIL
// ========================================

const verifyEmail = async (payload: IVerifyEmail) => {
  const { email, otp } = payload;

  const normalizedEmail = email.trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: {
      email: normalizedEmail,
    },
  });

  if (!user) {
    throw new Error("User not found");
  }

  if (user.isEmailVerified) {
    throw new Error("Email is already verified");
  }

  // Verify OTP
  const otpResult = await otpService.verifyOtp(
    normalizedEmail,
    "EMAIL_VERIFICATION",
    otp,
  );

  if (!otpResult.verified) {
    throw new Error("Email verification failed");
  }

  // Update email verification status
  const updatedUser = await prisma.user.update({
    where: {
      id: user.id,
    },
    data: {
      isEmailVerified: true,
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      isEmailVerified: true,
    },
  });

  return {
    message: "Email verified successfully",
    user: updatedUser,
  };
};

// ========================================
// 3. RESEND VERIFICATION OTP
// ========================================

const resendVerificationOtp = async (
  payload: IResendVerificationOtp,
) => {
  const normalizedEmail = payload.email.trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: {
      email: normalizedEmail,
    },
  });

  if (!user) {
    throw new Error("User not found");
  }

  if (user.isEmailVerified) {
    throw new Error("Email is already verified");
  }

  const otpResponse = await otpService.sendOtp(
    normalizedEmail,
    "EMAIL_VERIFICATION",
  );

  return {
    message: "Verification OTP sent successfully",
    otp: otpResponse,
  };
};

// ========================================
// 4. LOGIN USER (EXISTING)
// ========================================

const loginUser = async (payload: ILoginUser) => {
  const { email, password } = payload;

  const normalizedEmail = email.trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: {
      email: normalizedEmail,
    },
  });

  if (!user) {
    throw Object.assign(new Error("Invalid email or password"), { statusCode: 401 });
  }

  if (user.activeStatus === "BAN") {
    throw new Error(
      "Your account has been blocked. Please contact support.",
    );
  }

  const isPasswordMatched = await bcrypt.compare(
    password,
    user.password,
  );

  if (!isPasswordMatched) {
    throw Object.assign(new Error("Invalid email or password"), { statusCode: 401 });
  }

  // Prevent unverified users from logging in
  if (!user.isEmailVerified) {
    throw new Error(
      "Please verify your email before logging in.",
    );
  }

  return issueAuthTokens(user);
};

// ========================================
// 5. REFRESH TOKEN (EXISTING)
// ========================================

const refreshToken = async (refreshToken: string) => {
  if (typeof refreshToken !== "string" || !refreshToken) {
    throw Object.assign(new Error("Invalid or expired refresh token"), { statusCode: 401 });
  }

  const verifiedRefreshToken = jwtUtils.verifyToken(
    refreshToken,
    config.jwt_refresh_secret,
  );

  if (!verifiedRefreshToken.success) {
    throw Object.assign(new Error("Invalid or expired refresh token"), { statusCode: 401 });
  }

  const claims = verifiedRefreshToken.data as JwtPayload & { sid?: unknown; jti?: unknown };
  const id = claims.id;
  const sessionId = claims.sid;
  if (typeof id !== "string" || typeof sessionId !== "string" || typeof claims.jti !== "string") {
    throw authError();
  }

  const outcome = await prisma.$transaction(async (tx) => {
    // Serialize refreshes for one session so concurrent reuse is detected consistently.
    await tx.$queryRaw`SELECT "id" FROM "auth_sessions" WHERE "id" = ${sessionId} FOR UPDATE`;
    const session = await tx.authSession.findUnique({ where: { id: sessionId } });
    if (!session || session.userId !== id) return { error: "invalid" as const };
    if (session.revokedAt) return { error: "revoked" as const };

    const now = new Date();
    if (session.expiresAt <= now) {
      await tx.authSession.update({ where: { id: sessionId }, data: { revokedAt: now } });
      return { error: "expired" as const };
    }

    if (session.refreshTokenHash !== hashRefreshToken(refreshToken)) {
      // A valid signed token from this session was replayed after rotation.
      await tx.authSession.update({ where: { id: sessionId }, data: { revokedAt: now } });
      return { error: "reuse" as const };
    }

    const user = await tx.user.findUnique({ where: { id } });
    if (!user) {
      await tx.authSession.update({ where: { id: sessionId }, data: { revokedAt: now } });
      return { error: "invalid" as const };
    }
    if (user.activeStatus === "BAN" || !user.isEmailVerified) {
      await tx.authSession.update({ where: { id: sessionId }, data: { revokedAt: now } });
      return { error: user.activeStatus === "BAN" ? "blocked" as const : "unverified" as const };
    }

    const nextRefreshToken = jwtUtils.createToken({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      sid: sessionId,
      jti: randomUUID(),
    }, config.jwt_refresh_secret, config.jwt_refresh_expires_in as SignOptions);
    const accessToken = jwtUtils.createToken({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      sid: sessionId,
    }, config.jwt_access_secret, config.jwt_access_expires_in as SignOptions);

    await tx.authSession.update({
      where: { id: sessionId },
      data: {
        refreshTokenHash: hashRefreshToken(nextRefreshToken),
        expiresAt: getTokenExpiry(nextRefreshToken),
        lastUsedAt: now,
      },
    });

    return { accessToken, refreshToken: nextRefreshToken };
  });

  if ("error" in outcome) {
    if (outcome.error === "blocked") throw authError("User is blocked", 403);
    if (outcome.error === "unverified") throw authError("Please verify your email first", 403);
    throw authError();
  }

  return outcome;
};

const revokeSession = async (userId: string, sessionId?: string) => {
  if (!sessionId) return;
  await prisma.authSession.updateMany({
    where: { id: sessionId, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
};

const cleanupExpiredSessions = async (now = new Date()) => {
  const retentionCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  return prisma.authSession.deleteMany({
    where: {
      OR: [
        { expiresAt: { lt: retentionCutoff } },
        { revokedAt: { lt: retentionCutoff } },
      ],
    },
  });
};


// ========================================
// 6. FORGOT PASSWORD
// ========================================

const forgotPassword = async (payload: IForgotPassword) => {
  const normalizedEmail = payload.email.trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: {
      email: normalizedEmail,
    },
  });

  // Avoid revealing whether an account exists
  if (!user || !user.isEmailVerified) {
    return {
      message:
        "If an account exists with this email, a password reset OTP has been sent.",
    };
  }

  if (user.activeStatus === "BAN") {
    throw new Error("Your account has been blocked.");
  }

  const otpResponse = await otpService.sendOtp(
    normalizedEmail,
    "PASSWORD_RESET",
  );

  return {
    message:
      "If an account exists with this email, a password reset OTP has been sent.",
    otp: otpResponse,
  };
};

// ========================================
// 7. RESET PASSWORD
// ========================================

const resetPassword = async (payload: IResetPassword) => {
  const {
    email,
    otp,
    newPassword,
    confirmPassword,
  } = payload;

  const normalizedEmail = email.trim().toLowerCase();

  // Check password confirmation
  if (newPassword !== confirmPassword) {
    throw new Error("New password and confirm password do not match");
  }

  // Password validation
  if (newPassword.length < 8) {
    throw new Error("Password must be at least 8 characters long");
  }

  const user = await prisma.user.findUnique({
    where: {
      email: normalizedEmail,
    },
  });

  if (!user) {
    throw new Error("Invalid password reset request");
  }

  if (!user.isEmailVerified) {
    throw new Error("Please verify your email first.");
  }

  if (user.activeStatus === "BAN") {
    throw new Error("Your account has been blocked.");
  }

  // Verify password reset OTP
  await otpService.verifyOtp(
    normalizedEmail,
    "PASSWORD_RESET",
    otp,
  );

  // Hash new password
  const hashedPassword = await bcrypt.hash(
    newPassword,
    Number(config.bcrypt_salt_rounds || 10),
  );

  // Update password
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { password: hashedPassword },
    });
    await tx.authSession.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  });

  return {
    message: "Password reset successfully",
  };
};
// ========================================
// EXPORT AUTH SERVICE
// ========================================

export const authService = {
  registerUser,
  verifyEmail,
  resendVerificationOtp,
  loginUser,
  authenticateWithGoogle,
  linkGoogleIdentity,
  refreshToken,
  revokeSession,
  cleanupExpiredSessions,
  forgotPassword,
  resetPassword

};
