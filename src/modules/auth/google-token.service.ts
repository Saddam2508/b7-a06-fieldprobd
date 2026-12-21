import { OAuth2Client } from "google-auth-library";
import config from "../../config";

const client = new OAuth2Client();

const googleError = (message: string, statusCode: number) =>
  Object.assign(new Error(message), { statusCode });

const verifyGoogleIdToken = async (idToken: string) => {
  const audience = config.google_client_id;
  if (!audience) {
    throw googleError("Google authentication is not configured", 503);
  }

  let payload;
  try {
    const ticket = await client.verifyIdToken({ idToken, audience });
    payload = ticket.getPayload();
  } catch {
    throw googleError("Invalid or expired Google ID token", 401);
  }

  if (
    !payload?.sub ||
    !payload.email ||
    payload.email_verified !== true
  ) {
    throw googleError("Google account must have a verified email", 401);
  }

  return {
    googleSub: payload.sub,
    email: payload.email.trim().toLowerCase(),
    name: payload.name?.trim() || payload.email,
  };
};

export const googleTokenService = { verifyGoogleIdToken };
