import { Router } from "express";
import { authController } from "./auth.controller";
import { validateRequest } from "../../middlewares/validateRequest";
import { authRateLimiter, otpRateLimiter } from "../../middlewares/rateLimiters";
import { emailOtpSchema, emailSchema, googleIdTokenSchema, loginSchema, resetPasswordSchema } from "../../validation/schemas";
import { registerSchema } from "../../validation/schemas";
import { userController } from "../user/user.controller";
import { auth } from "../../middlewares/auth";
import { Role } from "../../../generated/prisma/enums";

const router = Router();

router.post("/login", authRateLimiter, validateRequest({ body: loginSchema }), authController.loginUser);
router.post("/google", authRateLimiter, validateRequest({ body: googleIdTokenSchema }), authController.googleLogin);
router.post(
  "/google/link",
  auth(Role.ADMIN, Role.CUSTOMER, Role.TECHNICIAN),
  validateRequest({ body: googleIdTokenSchema }),
  authController.linkGoogleAccount,
);
router.post(
  "/logout",
  auth(Role.ADMIN, Role.CUSTOMER, Role.TECHNICIAN),
  authController.logoutUser,
);

router.post("/refresh-token", authRateLimiter, authController.refreshToken);
router.post("/verify-email", otpRateLimiter, validateRequest({ body: emailOtpSchema }), authController.verifyEmail);

router.post(
  "/resend-verification-otp",
  otpRateLimiter,
  validateRequest({ body: emailSchema }),
  authController.resendVerificationOtp,
);

router.post(
  "/forgot-password",
  otpRateLimiter,
  validateRequest({ body: emailSchema }),
  authController.forgotPassword,
);

router.post(
  "/reset-password",
  otpRateLimiter,
  validateRequest({ body: resetPasswordSchema }),
  authController.resetPassword,
);

router.post("/register", authRateLimiter, validateRequest({ body: registerSchema }), userController.registerUser);

export const authRoutes = router;
