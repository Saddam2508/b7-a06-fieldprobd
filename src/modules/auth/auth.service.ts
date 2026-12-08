
import bcrypt from "bcryptjs";
import { JwtPayload, SignOptions } from "jsonwebtoken";
import config from "../../config";
import { prisma } from "../../lib/prisma";
import { jwtUtils } from "../../utils/jwt";
import { otpService } from "./otp.service";
import {
  ILoginUser,
  IRegisterUser,
  IVerifyEmail,
  IResendVerificationOtp,
} from "./auth.interface";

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

  const user = await prisma.user.findUniqueOrThrow({
    where: {
      email: normalizedEmail,
    },
  });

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
    throw new Error("Password is incorrect");
  }

  // Prevent unverified users from logging in
  if (!user.isEmailVerified) {
    throw new Error(
      "Please verify your email before logging in.",
    );
  }

  const jwtPayload = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };

  const accessToken = jwtUtils.createToken(
    jwtPayload,
    config.jwt_access_secret,
    config.jwt_access_expires_in as SignOptions,
  );

  const refreshToken = jwtUtils.createToken(
    jwtPayload,
    config.jwt_refresh_secret,
    config.jwt_refresh_expires_in as SignOptions,
  );

  return {
    accessToken,
    refreshToken,
  };
};

// ========================================
// 5. REFRESH TOKEN (EXISTING)
// ========================================

const refreshToken = async (refreshToken: string) => {
  const verifiedRefreshToken = jwtUtils.verifyToken(
    refreshToken,
    config.jwt_refresh_secret,
  );

  if (!verifiedRefreshToken.success) {
    throw new Error(verifiedRefreshToken.error);
  }

  const { id } = verifiedRefreshToken.data as JwtPayload;

  const user = await prisma.user.findUniqueOrThrow({
    where: {
      id,
    },
  });

  if (user.activeStatus === "BAN") {
    throw new Error("User is blocked!");
  }

  if (!user.isEmailVerified) {
    throw new Error("Please verify your email first.");
  }

  const jwtPayload = {
    id,
    name: user.name,
    email: user.email,
    role: user.role,
  };

  const accessToken = jwtUtils.createToken(
    jwtPayload,
    config.jwt_access_secret,
    config.jwt_access_expires_in as SignOptions,
  );

  return { accessToken };
};

// ========================================
// EXPORT AUTH SERVICE
// ========================================

export const authService = {
  registerUser,
  verifyEmail,
  resendVerificationOtp,
  loginUser,
  refreshToken,
};
