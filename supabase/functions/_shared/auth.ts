import { createRemoteJWKSet, jwtVerify } from "npm:jose@5";

export class AuthError extends Error {}

// Must equal the projectId in your Firebase web config (VITE_FIREBASE_PROJECT_ID).
const FIREBASE_PROJECT_ID = Deno.env.get("FIREBASE_PROJECT_ID") ?? "";

const firebaseJWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"),
);

/** Returns the verified Firebase uid, or throws AuthError. */
export async function requireVerifiedUid(req: Request): Promise<string> {
  if (!FIREBASE_PROJECT_ID) {
    // Server misconfiguration, not the caller's fault. Becomes a generic 500.
    throw new Error("FIREBASE_PROJECT_ID secret is not set.");
  }

  const match = (req.headers.get("Authorization") || "").match(/^Bearer (.+)$/);
  if (!match) throw new AuthError("Missing or malformed Authorization header.");

  try {
    const { payload } = await jwtVerify(match[1], firebaseJWKS, {
      issuer: `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`,
      audience: FIREBASE_PROJECT_ID,
    });
    if (!payload.sub) throw new AuthError("Token has no subject.");
    return payload.sub;
  } catch (err) {
    if (err instanceof AuthError) throw err;
    console.error("Token verification failed:", err);
    throw new AuthError("Invalid or expired token.");
  }
}