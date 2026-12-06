/**
 * The morning email: today's few deals and what the agents did overnight, with one link into the app.
 * Real numbers only, one email a day at most, and a one-click way to stop it.
 */
export interface DigestDeal {
  address: string;
  stage: string;
  /** What the deal is worth to the user at their price (profit, fee or under fair value). */
  upside: number | null;
  maxOffer: number | null;
}

export interface DigestInput {
  firstName?: string | null;
  /** "Projected profit", "Fee" or "Vs. fair value". */
  upsideLabel: string;
  deals: DigestDeal[];
  newLeads: number;
  fits: number;
  dueToday: number;
  drafts: number;
  /** Days in a row the user worked a deal, as of yesterday. */
  streak: number;
  appUrl: string;
  unsubscribeUrl: string;
}

const STAGE: Record<string, string> = { lead: "Lead", analyzing: "Analyzing", offer_sent: "Offer sent" };
const usd = (n: number | null) => (n == null ? "—" : "$" + Math.round(n).toLocaleString("en-US"));
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Null when there's nothing worth an email: no deals to work and nothing new overnight. */
export function digestEmail(i: DigestInput): { subject: string; text: string; html: string } | null {
  const deals = i.deals.slice(0, 3);
  if (deals.length === 0 && i.newLeads === 0 && i.dueToday === 0 && i.drafts === 0) return null;

  const hi = i.firstName?.trim() ? `Good morning, ${i.firstName.trim()}.` : "Good morning.";
  const overnight: string[] = [];
  if (i.newLeads) overnight.push(`Scout found ${i.newLeads} new lead${i.newLeads === 1 ? "" : "s"}`);
  if (i.fits) overnight.push(`${i.fits} fit your buy box`);
  if (i.drafts) overnight.push(`${i.drafts} draft${i.drafts === 1 ? "" : "s"} waiting for your OK`);
  if (i.dueToday) overnight.push(`${i.dueToday} task${i.dueToday === 1 ? "" : "s"} due today`);
  const overnightLine = overnight.length ? `Overnight: ${overnight.join(", ")}.` : "";
  const streakLine = i.streak >= 2 ? `You're on a ${i.streak}-day streak. Work one deal today to keep it going.` : "";

  const subject = deals.length
    ? `Your ${deals.length === 1 ? "deal" : `${deals.length} deals`} for today${deals[0].upside != null ? `: ${usd(deals[0].upside)} ${i.upsideLabel.toLowerCase()} on the top one` : ""}`
    : "Your morning brief from Acq. Desk AI";

  const lines = deals.map(
    (d, n) => `${n + 1}. ${d.address} · ${STAGE[d.stage] ?? d.stage} · max offer ${usd(d.maxOffer)} · ${i.upsideLabel.toLowerCase()} ${usd(d.upside)}`,
  );
  const text = [
    hi,
    "",
    ...(deals.length ? ["Your deals for today:", ...lines, ""] : []),
    ...(overnightLine ? [overnightLine, ""] : []),
    ...(streakLine ? [streakLine, ""] : []),
    `Open your desk: ${i.appUrl}`,
    "",
    "Numbers come from dated county sales; open a deal to see them. Nothing is sent, signed or spent until you say yes.",
    `Stop these morning emails: ${i.unsubscribeUrl}`,
  ].join("\n");

  const rows = deals
    .map(
      (d, n) => `<tr>
<td style="padding:10px 8px;border-top:1px solid #E2E1DB;color:#24503A;font-weight:800;width:24px">${n + 1}</td>
<td style="padding:10px 8px;border-top:1px solid #E2E1DB"><div style="font-weight:700;color:#1B1F1D">${esc(d.address)}</div><div style="color:#5F666D;font-size:13px">${esc(STAGE[d.stage] ?? d.stage)} · max offer ${usd(d.maxOffer)}</div></td>
<td style="padding:10px 8px;border-top:1px solid #E2E1DB;text-align:right;white-space:nowrap"><div style="font-weight:800;color:#24503A;font-size:17px">${usd(d.upside)}</div><div style="color:#5F666D;font-size:11px">${esc(i.upsideLabel.toLowerCase())}</div></td>
</tr>`,
    )
    .join("");

  const html = `<div style="font-family:Inter,system-ui,sans-serif;color:#1B1F1D;line-height:1.5;max-width:560px;background:#ECEBE6;padding:20px">
<div style="background:#FFFFFF;border:1px solid #CACDD2;border-radius:8px;padding:20px">
<p style="margin:0 0 12px;font-size:16px">${esc(hi)}</p>
${deals.length ? `<p style="margin:0 0 6px;font-size:11px;letter-spacing:1.5px;color:#4A5057;font-weight:700">YOUR ${deals.length === 1 ? "DEAL" : `${deals.length} DEALS`} TODAY</p><table style="width:100%;border-collapse:collapse;margin-bottom:12px">${rows}</table>` : ""}
${overnightLine ? `<p style="margin:0 0 10px;color:#1B1F1D">${esc(overnightLine)}</p>` : ""}
${streakLine ? `<p style="margin:0 0 10px;padding:8px 10px;background:rgba(54,105,72,0.10);border-radius:6px;color:#1B1F1D">${esc(streakLine)}</p>` : ""}
<p style="margin:16px 0"><a href="${esc(i.appUrl)}" style="background:#366948;color:#FFFFFF;text-decoration:none;padding:12px 18px;border-radius:4px;font-weight:700;letter-spacing:1px;font-size:13px">OPEN MY DESK</a></p>
<p style="margin:0;color:#5F666D;font-size:12px">Numbers come from dated county sales; open a deal to see them. Nothing is sent, signed or spent until you say yes.</p>
</div>
<p style="color:#5F666D;font-size:12px;margin:12px 4px 0">You get this because you have an Acq. Desk AI account. <a href="${esc(i.unsubscribeUrl)}" style="color:#366948">Stop these morning emails</a> or turn them off in Settings.</p>
</div>`;

  return { subject, text, html };
}
