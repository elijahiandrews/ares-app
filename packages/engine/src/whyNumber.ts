/**
 * "Why this number" (Elijah, Dec 29: the plain-words explanation of a max offer "needs to be a feature"): under every max
 * offer, what drove it, what a walkthrough could change, what could make it wrong, and what the records can't say.
 *
 * Words only. It reads the figures already on the screen and never changes a value, a max offer, a verdict or an approval.
 * Every other amount in it comes from the same formula (`maxOffer`, `estimateRehab`) with one thing changed, and says what
 * was changed. When the shown figures don't come out of the desk's numbers as they are now (an approved max offer after a
 * buy box change), the lines that explain the sum are left out rather than explaining a different one.
 *
 * Import from "@ares/engine/src/whyNumber", not the engine index, so function bundles don't change.
 */
import { boxFromProfile, DEFAULT_REPAIR_LEVEL, type BuyBoxProfile } from "./agents";
import { estimateRehab, maxOffer } from "./offer";
import type { DealAnswer, RankedBuyer, Subject } from "./types";
import { VALUE_DEFAULTS } from "./valuation";

type Level = "light" | "medium" | "heavy";
const LEVELS: Level[] = ["heavy", "medium", "light"];
const WORK: Record<Level, string> = { heavy: "full gut", medium: "medium", light: "light" };
const HOME_WORK: Record<Level, string> = { heavy: "full gut", medium: "some work", light: "move-in ready" };
const $ = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export interface WhyLine {
  key: "sum" | "walk" | "repairs" | "value" | "dated" | "buyers";
  title: string;
  text: string;
}

export interface WhyInput {
  subject: Pick<Subject, "sqft" | "yearBuilt">;
  lowArv: number | null;
  rehab: number | null;
  maxOffer: number | null;
  comps: number;
  spread?: number | null;
  /** Last day of sales on file, where a county publishes them once a year. */
  salesThrough?: string | null;
  /** Do this place's sales say who bought? See `buyersPublished`. */
  buyersNamed: boolean;
}

/** Most places' files are kept as "a business" or "a person", or say nothing about the buyer at all. */
const NO_NAME = new Set(["", "BUSINESS LLC", "PERSON"]);

/** False when no sale behind this answer names a buyer: then "nobody bought nearby" isn't something we know. */
export function buyersPublished(a: Pick<DealAnswer, "valuation" | "buyers">): boolean {
  return namedBuyers(a).length > 0 || [...a.valuation.renovatedComps, ...(a.valuation.asIsComps ?? [])].some((s) => !NO_NAME.has((s.buyer ?? "").trim()));
}

/** Buyers with a real name and a purchase nearby. */
export const namedBuyers = (a: Pick<DealAnswer, "buyers">): RankedBuyer[] => (a.buyers ?? []).filter((b) => b.closestPurchase && !NO_NAME.has(b.name.trim()));

export const NO_BUYER_NAMES = "The sales records here don't name buyers, so we can't tell who bought nearby.";

export function whyNumber(d: WhyInput, profile: BuyBoxProfile): WhyLine[] {
  if (d.lowArv == null || d.rehab == null || d.maxOffer == null || !(d.subject.sqft > 0)) return [];
  const out: WhyLine[] = [];
  const subject: Subject = { address: "", zip: "", ...d.subject };
  const boxes = Object.fromEntries(LEVELS.map((l) => [l, boxFromProfile(profile, l)])) as Record<Level, ReturnType<typeof boxFromProfile>>;
  const at = (l: Level, extra = 0) => {
    const rehab = estimateRehab(subject, (boxes[l].rehabPerSqft ?? 40) + extra);
    return { rehab, max: maxOffer(d.lowArv!, rehab, boxes[l]).maxOffer };
  };
  const level = LEVELS.find((l) => at(l).rehab === d.rehab) ?? null;
  const box = boxes[level ?? DEFAULT_REPAIR_LEVEL];
  const home = box.mode === "homebuyer";
  const o = maxOffer(d.lowArv, d.rehab, box);
  const adds = o.maxOffer === d.maxOffer;
  const most = home ? "the most to offer" : "the max offer";
  const work = home ? HOME_WORK : WORK;
  const withWork = (l: Level) => (home ? (l === "light" ? "if it's move-in ready" : "if it needs some work") : `with ${WORK[l]} repairs`);

  if (adds) {
    const repairs = level && !(home && level === "light") ? `${level === "heavy" ? "Full gut" : level === "medium" ? "Medium" : "Light"} repairs` : "Repairs";
    let text: string;
    if (home) {
      const fair = d.lowArv - d.rehab;
      text =
        d.maxOffer === 0 ? `Fixed up it's worth about ${$(d.lowArv)}, and ${repairs.toLowerCase()} would cost ${$(d.rehab)}. That's all of it.`
        : d.maxOffer < Math.floor(fair / 100) * 100 ? `As it stands the home works out to about ${$(fair)}. Your ${$(d.maxOffer)} budget is lower, so that's the limit.`
        : d.rehab > 0 ? `Fixed up it's worth about ${$(d.lowArv)}. ${repairs} would cost ${$(d.rehab)}, which leaves ${$(d.maxOffer)}.`
        : `It's worth about ${$(d.lowArv)}, and a move-in ready home has no repairs to take off.`;
    } else {
      const start = `${Math.round(box.buyerPercentOfArv * 100)}% of the ${$(d.lowArv)} fixed-up value is ${$(o.buyerMaxPrice)}.`;
      const fee = o.fee > 0;
      text = d.maxOffer === 0
        ? `${start} ${repairs} (${$(d.rehab)})${fee ? ` and your ${$(o.fee)} fee come to ${$(d.rehab + o.fee)}, which uses` : " use"} up all of it.`
        : `${start} ${repairs} take ${$(d.rehab)}${fee ? ` and your fee takes ${$(o.fee)}` : ""}, which leaves ${$(d.maxOffer)}.`;
    }
    out.push({ key: "sum", title: `Why it's ${$(d.maxOffer)}`, text });

    if (level === "heavy") {
      const lighter = (["medium", "light"] as const).map((l) => ({ l, ...at(l) }));
      const better = lighter.filter((x) => x.max > d.maxOffer!);
      const cost = lighter[1];
      const text = better.length
        ? `Repairs start as a full gut, because a house nobody has walked could need one. If yours needs less, ${most} would be ${better.map((x) => `${$(x.max)} ${withWork(x.l)}`).join(", or ")}.`
        : d.maxOffer === 0 ? `Lighter repairs don't rescue this one: even ${withWork("light")} (${$(cost.rehab)}) it comes to $0 at your numbers.` : null;
      if (text) out.push({ key: "walk", title: "What a walkthrough could change", text });
    } else if (level) {
      const gut = at("heavy");
      if (gut.max < d.maxOffer) out.push({ key: "walk", title: "What a walkthrough could change", text: `This assumes ${home && level === "light" ? "it's move-in ready" : `${work[level]}${home ? "" : " repairs"}`}. If it turns out to need a full gut, ${most} drops to ${$(gut.max)}.` });
    }

    const rate = level ? boxes[level].rehabPerSqft ?? 0 : 0;
    if (level && rate > 0) {
      const drop = d.maxOffer - at(level, 10).max;
      const same = `Repairs use ${$(rate)} per sq ft from your settings, the same everywhere you search.`;
      if (drop > 0) out.push({ key: "repairs", title: "What could make it too high", text: `${same} If work here costs $10 more per sq ft, ${most} drops by ${$(drop)}. Get a local price before you offer.` });
    }
  }

  if (d.comps < 3 || (d.spread != null && d.spread > VALUE_DEFAULTS.maxSpread))
    out.push({
      key: "value", title: "How sure the value is",
      text: d.comps < 3 ? `Only ${d.comps} fixed-up sale${d.comps === 1 ? "" : "s"} nearby back${d.comps === 1 ? "s" : ""} this value. Walk the house before you trust it.` : "The fixed-up sales nearby don't agree with each other, so the value is less certain. Walk the house before you trust it.",
    });
  if (d.salesThrough) out.push({ key: "dated", title: "How current the sales are", text: `The newest sales on file here are from ${day(d.salesThrough)}. Prices may have moved since, so check for later ones.` });
  if (!home && !d.buyersNamed) out.push({ key: "buyers", title: "What the records don't say", text: NO_BUYER_NAMES });
  return out;
}
