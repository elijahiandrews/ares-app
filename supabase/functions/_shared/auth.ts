/**
 * The signed-in user's id from their token. The function gateway (verify_jwt) has already checked
 * the signature, so reading `sub` is enough, and it keeps working on every device the user is signed in on.
 */
export function userIdFrom(req: Request): string | null {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    const claims = JSON.parse(json) as { sub?: string; role?: string };
    return claims.role === "authenticated" && claims.sub ? claims.sub : null;
  } catch {
    return null;
  }
}
