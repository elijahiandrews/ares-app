import { signedInUserId } from "../../../packages/engine/src/access";

/**
 * The signed-in user's id from their token. The function gateway (verify_jwt) has already checked
 * the signature, so reading the claims is enough. The anon key is a valid JWT (role "anon") and is rejected.
 */
export function userIdFrom(req: Request): string | null {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    return signedInUserId(JSON.parse(json) as { sub?: string; role?: string });
  } catch {
    return null;
  }
}
