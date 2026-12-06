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
 * The account the signed-in user works in (migration 0030): the Desk Pro owner's id for a teammate,
 * otherwise the user's own id. Use it for everything except billing, which stays with the login.
 */
export async function workspaceIdFrom(req: Request): Promise<string | null> {
  const uid = userIdFrom(req);
  if (!uid) return null;
  try {
    return (await rpc<string | null>("workspace_of", { p_user: uid })) ?? uid;
  } catch {
    return uid; // before 0030 is applied (or the database is slow), act as before
  }
}
