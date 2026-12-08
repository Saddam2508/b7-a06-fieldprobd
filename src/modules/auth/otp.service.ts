
import { createHmac, randomInt } from "node:crypto";
import { sendEmail } from "../../lib/mailer";
import { redisClient } from "../../lib/redis";
import config from "../../config";

export type OtpPurpose = "EMAIL_VERIFICATION" | "PASSWORD_RESET";

const OTP_EXPIRY = 300; // 5 minutes
const OTP_RESEND_COOLDOWN = 60; // 60 seconds
const MAX_OTP_ATTEMPTS = 5;

const getOtpKeys = (email: string, purpose: OtpPurpose) => {
  const normalizedEmail = email.trim().toLowerCase();
  const encodedEmail = Buffer.from(normalizedEmail).toString("base64url");

  const prefix = `auth:otp:${purpose}:${encodedEmail}`;

  return {
    otpKey: `${prefix}:code`,
    attemptsKey: `${prefix}:attempts`,
    cooldownKey: `${prefix}:cooldown`,
  };
};

const hashOtp = (
  email: string,
  purpose: OtpPurpose,
  otp: string,
): string => {
  if (!config.OTP_SECRET) {
    throw new Error("OTP_SECRET is not configured");
  }

  return createHmac("sha256", config.OTP_SECRET)
    .update(`${email.trim().toLowerCase()}:${purpose}:${otp}`)
    .digest("hex");
};

// Send OTP
const sendOtp = async (
  email: string,
  purpose: OtpPurpose,
) => {
  const normalizedEmail = email.trim().toLowerCase();

  const { otpKey, attemptsKey, cooldownKey } = getOtpKeys(
    normalizedEmail,
    purpose,
  );

  const isCoolingDown = await redisClient.exists(cooldownKey);

  if (isCoolingDown) {
    throw new Error("Please wait before requesting another OTP");
  }

  const otp = randomInt(100000, 1000000).toString();
  const hashedOtp = hashOtp(normalizedEmail, purpose, otp);

  const subject =
    purpose === "EMAIL_VERIFICATION"
      ? "Verify Your FieldProBD Account"
      : "FieldProBD Password Reset OTP";

  const message =
    purpose === "EMAIL_VERIFICATION"
      ? "Use this OTP to verify your FieldProBD account."
      : "Use this OTP to reset your FieldProBD password.";

  // Store OTP in Redis
  try {
    await redisClient
      .multi()
      .setEx(otpKey, OTP_EXPIRY, hashedOtp)
      .setEx(attemptsKey, OTP_EXPIRY, "0")
      .setEx(cooldownKey, OTP_RESEND_COOLDOWN, "1")
      .exec();
  } catch (error) {
    console.error("Redis OTP storage error:", error);
    throw new Error("Failed to store OTP");
  }

  // Send OTP Email
  try {
    await sendEmail({
      to: normalizedEmail,
      subject,
      text: `${message}\n\nYour OTP is ${otp}.\nIt expires in 5 minutes.`,
      html: `
        <div style="font-family: Arial, sans-serif; padding: 20px;">
          <h2>${subject}</h2>
          <p>${message}</p>
          <h1 style="letter-spacing: 8px;">${otp}</h1>
          <p>This OTP expires in 5 minutes.</p>
          <p>If you did not request this, please ignore this email.</p>
        </div>
      `,
    });
  } catch (error) {
    // Clean up OTP if email delivery fails
    await redisClient.del([otpKey, attemptsKey, cooldownKey]);

    console.error("OTP email sending error:", error);
    throw new Error("Failed to send OTP email");
  }

  return {
    message: "OTP sent successfully",
    expiresIn: OTP_EXPIRY,
    resendAfter: OTP_RESEND_COOLDOWN,
  };
};

// Verify OTP
const verifyOtp = async (
  email: string,
  purpose: OtpPurpose,
  otp: string,
) => {
  const normalizedEmail = email.trim().toLowerCase();

  if (!/^\d{6}$/.test(otp)) {
    throw new Error("Invalid OTP format");
  }

  const { otpKey, attemptsKey, cooldownKey } = getOtpKeys(
    normalizedEmail,
    purpose,
  );

  const storedOtp = await redisClient.get(otpKey);

  if (!storedOtp) {
    throw new Error("OTP is expired or does not exist");
  }

  const attempts = Number(
    (await redisClient.get(attemptsKey)) || "0",
  );

  if (attempts >= MAX_OTP_ATTEMPTS) {
    await redisClient.del([otpKey, attemptsKey]);
    throw new Error("Maximum OTP attempts exceeded");
  }

  const submittedHash = hashOtp(
    normalizedEmail,
    purpose,
    otp,
  );

  // Compare OTP hashes
  if (storedOtp !== submittedHash) {
    const updatedAttempts = await redisClient.incr(attemptsKey);

    if (updatedAttempts >= MAX_OTP_ATTEMPTS) {
      await redisClient.del([otpKey, attemptsKey]);
      throw new Error("Maximum OTP attempts exceeded");
    }

    throw new Error(
      `Invalid OTP. ${MAX_OTP_ATTEMPTS - updatedAttempts} attempts remaining`,
    );
  }

  // Delete OTP data after successful verification
  await redisClient.del([
    otpKey,
    attemptsKey,
    cooldownKey,
  ]);

  return {
    verified: true,
    message: "OTP verified successfully",
  };
};

export const otpService = {
  sendOtp,
  verifyOtp,
};
