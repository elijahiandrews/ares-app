// The morning email (migration 0028; Growth and Retention Plan). Called from Logger's morning step.
// Off unless app_config.digest_email = 'true' AND the user hasn't turned it off AND RESEND_API_KEY is set.
// At most one a day per user (profiles.digest_sent_on, Detroit date).
import { dealUpside } from "../../../packages/engine/src/agents";
import type { Mode } from "../../../packages/engine/src/types";
import { digestEmail } from "../../../packages/engine/src/digest";
import { dayKey, isUserAction, pickFocus, workStreak } from "../../../packages/engine/src/focus";
import { env, eq, select, update } from "./db";

const APP_URL = "https://acqdesk.app/app";
const OFF_URL = "https://acqdesk.app/digest-off";

interface DigestProfile {
  id: string;
  email: string | null;
  full_name: string | null;
  mode: string | null;
  buyer_percent_of_arv: number | null;
  digest_email: boolean;
  digest_token: string;
  digest_sent_on: string | null;
}
interface OpenDeal { id: string; address: string; stage: string; arv_low: number | null; rehab: number | null; max_offer: number | null; offer_price: number | null; contract_price: number | null; assignment_price: number | null; updated_at: string }

export async function digestEnabled(): Promise<boolean> {
  if (!env("RESEND_API_KEY")) return false;
  const v = (await select<{ value: string }>("app_config?key=eq.digest_email&select=value"))[0]?.value;
  return v === "true";
}

/** Sends today's email if it's due. Returns true when one went out. */
export async function sendDigest(
  userId: string,
  today: string,
  counts: { newLeads: number; fits: number; dueToday: number; drafts: number },
): Promise<boolean> {
  const [p] = await select<DigestProfile>(
    `profiles?id=${eq(userId)}&select=id,email,full_name,mode,buyer_percent_of_arv,digest_email,digest_token,digest_sent_on`,
  );
  if (!p || !p.email || !p.digest_email || p.digest_sent_on === today) return false;

  const mode: Mode = p.mode === "homebuyer" || p.mode === "wholesaler" ? p.mode : "investor";
  const deals = await select<OpenDeal>(
    `deals?user_id=${eq(userId)}&stage=in.(lead,analyzing,offer_sent)&select=id,address,stage,arv_low,rehab,max_offer,offer_price,contract_price,assignment_price,updated_at&order=updated_at.desc&limit=500`,
  );
  const cands = deals.map((d) => ({
    ...d,
    upside: dealUpside({ arvLow: d.arv_low, rehab: d.rehab, price: d.contract_price ?? d.offer_price ?? d.max_offer, buyerPrice: d.assignment_price, pct: p.buyer_percent_of_arv }, mode)?.amount ?? null,
    maxOffer: d.max_offer,
    updatedAt: d.updated_at,
  }));
  const { picks } = pickFocus(cands, new Set(), 3);

  // the streak as of yesterday (today hasn't been worked yet at 6 AM)
  const since = new Date(Date.now() - 45 * 86400000).toISOString();
  const events = await select<{ kind: string; body: string | null; done_at: string | null; created_at: string }>(
    `deal_events?user_id=${eq(userId)}&deal_id=not.is.null&or=(and(kind.in.(call,text),created_at.gte.${since}),and(kind.eq.offer,created_at.gte.${since}),and(kind.eq.stage,created_at.gte.${since}),and(kind.eq.followup,done_at.gte.${since}))&select=kind,body,done_at,created_at&limit=2000`,
  );
  const detroitDay = (iso: string) => dayKey(new Date(new Date(iso).toLocaleString("en-US", { timeZone: "America/Detroit" })));
  const days = new Set(events.filter(isUserAction).map((e) => detroitDay(e.kind === "followup" && e.done_at ? e.done_at : e.created_at)));
  const [y, m, d] = today.split("-").map(Number);
  const streak = workStreak(days, new Date(y, m - 1, d)).days;

  const label = mode === "homebuyer" ? "Vs. fair value" : mode === "wholesaler" ? "Fee" : "Projected profit";
  const msg = digestEmail({
    firstName: (p.full_name ?? "").split(" ")[0] || null,
    upsideLabel: label,
    deals: picks.map((x) => ({ address: x.address, stage: x.stage, upside: x.upside, maxOffer: x.max_offer })),
    ...counts,
    streak,
    appUrl: APP_URL,
    unsubscribeUrl: `${OFF_URL}?t=${p.digest_token}`,
  });
  if (!msg) return false;

  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json", "Idempotency-Key": `digest-${userId}-${today}` },
    body: JSON.stringify({
      from: "Acq. Desk AI <hello@acqdesk.app>",
      to: [p.email],
      reply_to: "hello@acqdesk.app",
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
      headers: { "List-Unsubscribe": `<${OFF_URL}?t=${p.digest_token}>, <mailto:hello@acqdesk.app?subject=Stop%20morning%20emails>` },
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`digest email failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
  await update("profiles", `id=${eq(userId)}`, { digest_sent_on: today });
  return true;
}
