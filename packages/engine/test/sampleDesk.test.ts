import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dealUpside, pickFocus } from "../src/index";

// The sample desk visitors see before signing in must show the real formula:
// max offer = fixed-up value x MAO % - repairs, with no profit target (Dec 7) and no fee in investor mode.
const d = JSON.parse(readFileSync(new URL("../../../apps/mobile/src/sample/data.json", import.meta.url), "utf8"));
const pct = d.profile.buyer_percent_of_arv as number;
const max = (arv: number, rehab: number) => Math.floor(Math.round(arv * pct - rehab) / 100) * 100;
const usd = (n: number) => `$${n.toLocaleString("en-US")}`;

describe("sample desk numbers", () => {
  it("is an investor desk", () => expect(d.profile.mode).toBe("investor"));

  it("takes nothing but repairs off every max offer", () => {
    for (const x of d.deals) expect(x.max_offer, x.address).toBe(max(x.arv_low, x.rehab));
    for (const x of d.leads) if (x.max_offer != null) expect(x.max_offer, x.address).toBe(max(x.arv_low, x.rehab));
    for (const i of d.items) if (i.result?.maxOffer) expect(i.result.maxOffer, i.address).toBe(max(i.result.lowArv, i.result.rehab));
    expect(d.answer.offer.maxOffer).toBe(max(d.answer.valuation.lowArv, d.answer.offer.rehab));
  });

  it("says the same max offer in the activity lines", () => {
    for (const e of [...d.base, ...d.live]) {
      const said = /(?:max offer|offer up to) (\$[\d,]+)/.exec(e.body ?? "")?.[1];
      const deal = d.deals.find((x: { address: string }) => e.body?.includes(x.address));
      if (said && deal) expect(said, e.body).toBe(usd(deal.max_offer));
    }
  });

  it("still has three deals to work today", () => {
    const c = d.deals.map((x: any) => ({ id: x.id, stage: x.stage, maxOffer: x.max_offer, upside: dealUpside({ arvLow: x.arv_low, rehab: x.rehab, price: x.contract_price ?? x.offer_price ?? x.max_offer, pct }, "investor")?.amount ?? null }));
    expect(pickFocus(c, new Set()).picks).toHaveLength(3);
  });
});
