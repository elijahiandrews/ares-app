import { signedInUserId } from "../../../packages/engine/src/access";
import { rpc } from "./db";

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

/**
 * The desk a signed-in person works in: the account owner whose team they joined (Desk Pro seats),
 * otherwise themselves. Row-level security uses the same rule (public.my_desk()), so the server
 * and the app always agree on whose leads and deals these are.
 */
export async function deskIdFrom(req: Request): Promise<{ userId: string; deskId: string } | null> {
  const userId = userIdFrom(req);
  if (!userId) return null;
  try {
    const owner = await rpc<string | null>("desk_owner_of", { p_user: userId });
    return { userId, deskId: owner || userId };
  } catch (e) {
    // before migration 0032 the function doesn't exist: everyone works in their own desk
    if (!/desk_owner_of|PGRST202|404/.test(String(e))) console.error("desk_owner_of failed", String(e));
    return { userId, deskId: userId };
  }
}
