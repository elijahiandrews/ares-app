// Talk to your agents from the command center (the Talk panel). Signed-in users only, their own account only.
// The same orders also arrive by voice (telnyx-voice) and by text (telnyx-hook); all run through _shared/commands.ts.
// Kept apart from `agents` so the agent runtime never changes for this panel.
import { deskIdFrom, viewerRefusal } from "../_shared/auth";
import { runCommand } from "../_shared/commands";
import { eq, select } from "../_shared/db";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Send a POST." }, 405);
  const who = await deskIdFrom(req);
  if (!who) return json({ error: "Sign in again to talk to your agents." }, 401);
  const viewOnly = viewerRefusal(who);
  if (viewOnly) return viewOnly;
  const userId = who.deskId; // a teammate talks to the desk they joined
  let b: { text?: string } = {};
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send JSON." }, 400);
  }
  const text = String(b.text ?? "").trim();
  if (!text) return json({ error: "Say what you want your agents to do." }, 400);
  try {
    const minuteAgo = new Date(Date.now() - 60_000).toISOString();
    const recent = await select<{ id: string }>(`agent_commands?user_id=${eq(userId)}&created_at=gt.${minuteAgo}&select=id&limit=21`);
    if (recent.length >= 20) return json({ error: "That's a lot of orders in a minute. Give it a moment." }, 429);
    return json(await runCommand(userId, "app", text));
  } catch (e) {
    console.error("desk-command failed", e instanceof Error ? e.message : String(e));
    return json({ error: "Your agents didn't answer. Try again in a moment." }, 500);
  }
}
