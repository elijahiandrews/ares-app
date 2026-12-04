/**
 * Who may call an edge function, from the JWT claims the gateway already signature-checked.
 * The anon key is a valid JWT with role "anon", so the gateway's verify_jwt accepts it.
 * A real account token has role "authenticated" and a user id in `sub`.
 */
export function signedInUserId(claims: { sub?: string | null; role?: string | null } | null | undefined): string | null {
  if (!claims) return null;
  if (claims.role !== "authenticated") return null;
  const sub = (claims.sub ?? "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sub)) return null;
  return sub;
}

/** True when this user still has room in today's allowance. `cap` of 0 or less means closed. */
export function quotaAllows(used: number, cap: number): boolean {
  return cap > 0 && used < cap;
}
