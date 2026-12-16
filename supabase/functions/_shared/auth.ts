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

export type DeskRole = "owner" | "acquisitions" | "viewer";

/**
 * The desk a signed-in person works in: the account owner whose team they joined (Acq.Desk Pro seats),
 * otherwise themselves, and their role on it (owner, acquisitions or viewer; migration 0046). Row-level
 * security uses the same rules (public.my_desk(), public.desk_can_write()), so the server and the app always
 * agree on whose leads and deals these are and who may change them.
 */
export async function deskIdFrom(req: Request): Promise<{ userId: string; deskId: string; role: DeskRole } | null> {
  const userId = userIdFrom(req);
  if (!userId) return null;
  let deskId = userId;
  try {
    const owner = await rpc<string | null>("desk_owner_of", { p_user: userId });
    deskId = owner || userId;
  } catch (e) {
    // before migration 0032 the function doesn't exist: everyone works in their own desk
    if (!/desk_owner_of|PGRST202|404/.test(String(e))) console.error("desk_owner_of failed", String(e));
  }
  let role: DeskRole = deskId === userId ? "owner" : "acquisitions";
  if (deskId !== userId) {
    try {
      const r = await rpc<string | null>("desk_role_of", { p_user: userId });
      if (r === "viewer" || r === "acquisitions") role = r;
    } catch (e) {
      // before migration 0046 every teammate works the desk
      if (!/desk_role_of|PGRST202|404/.test(String(e))) console.error("desk_role_of failed", String(e));
    }
  }
  return { userId, deskId, role };
}

/** A 403 for a viewer trying to change the desk, or null when they may. */
export function viewerRefusal(who: { role?: DeskRole } | null | undefined): Response | null {
  if (who?.role !== "viewer") return null;
  return new Response(JSON.stringify({ error: "You have view-only access to this desk. Ask the owner to make you Acquisitions." }), {
    status: 403,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Content-Type": "application/json",
    },
  });
}
