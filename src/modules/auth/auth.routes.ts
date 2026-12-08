import { Router } from "express";
import { authController } from "./auth.controller";

const router = Router();

router.post("/login", authController.loginUser);

router.post("/refresh-token", authController.refreshToken);
router.post("/verify-email", authController.verifyEmail);

router.post(
  "/resend-verification-otp",
  authController.resendVerificationOtp,
);

export const authRoutes = router;
