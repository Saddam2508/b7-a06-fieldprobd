import type { NextFunction, Request, Response } from "express";
import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync";
import { sendResponse } from "../../utils/sendResponse";
import { authService } from "./auth.service";
import { isProduction } from "../../config";
import { createAuthCookieOptions } from "./auth.cookies";

const authCookies = createAuthCookieOptions(isProduction);

const loginUser = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const payload = req.body;

    const { accessToken, refreshToken } = await authService.loginUser(payload);

    res.cookie("accessToken", accessToken, authCookies.access);
    res.cookie("refreshToken", refreshToken, authCookies.refresh);

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "User logged in successfully",
      data: { authenticated: true },
    });
  },
);

const googleLogin = catchAsync(async (req: Request, res: Response) => {
  const { accessToken, refreshToken } = await authService.authenticateWithGoogle(req.body.idToken);

  res.cookie("accessToken", accessToken, authCookies.access);
  res.cookie("refreshToken", refreshToken, authCookies.refresh);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "User logged in successfully",
    data: { authenticated: true },
  });
});

const linkGoogleAccount = catchAsync(async (req: Request, res: Response) => {
  const result = await authService.linkGoogleIdentity(req.user!.id, req.body.idToken);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Google account linked successfully",
    data: result,
  });
});

const refreshToken = catchAsync(
  async (req: Request, res: Response, next: NextFunction) => {
    const refreshToken = req.cookies.refreshToken;

    const { accessToken, refreshToken: rotatedRefreshToken } = await authService.refreshToken(refreshToken);

    res.cookie("accessToken", accessToken, authCookies.access);
    res.cookie("refreshToken", rotatedRefreshToken, authCookies.refresh);

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Token Refreshed Successfully",
      data: { authenticated: true },
    });
  },
);

const logoutUser = catchAsync(async (req: Request, res: Response) => {
  await authService.revokeSession(req.user!.id, req.user!.sessionId);
  res.clearCookie("accessToken", authCookies.clear);
  res.clearCookie("refreshToken", authCookies.clear);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "User logged out successfully",
    data: { authenticated: false },
  });
});

const verifyEmail = catchAsync(
  async (req: Request, res: Response) => {
    const result = await authService.verifyEmail(req.body);

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: result.message,
      data: result,
    });
  },
);

const resendVerificationOtp = catchAsync(
  async (req: Request, res: Response) => {
    const result = await authService.resendVerificationOtp(req.body);

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: result.message,
      data: result,
    });
  },
);

// ========================================
// FORGOT PASSWORD
// ========================================

const forgotPassword = catchAsync(
  async (req: Request, res: Response) => {
    const result = await authService.forgotPassword(req.body);

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: result.message,
      data: result,
    });
  },
);

// ========================================
// RESET PASSWORD
// ========================================

const resetPassword = catchAsync(
  async (req: Request, res: Response) => {
    const result = await authService.resetPassword(req.body);

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: result.message,
      data: result,
    });
  },
);

export const authController = {
  loginUser,
  googleLogin,
  linkGoogleAccount,
  refreshToken,
  logoutUser,
  verifyEmail,
  resendVerificationOtp,
  forgotPassword,
  resetPassword 
};
