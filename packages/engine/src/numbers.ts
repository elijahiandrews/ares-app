// Giving every account its own AcqDesk number (Elijah, Dec 31: "making sure that every new user is able to have a phone
// number"). The rules, kept apart from Telnyx so they can be tested: where to look, what a number may cost, what a
// refused order means, and the steps that buy exactly one number however often the button is tapped.
// Import it as packages/engine/src/numbers, not through the engine index, so other function bundles don't change.

/** One place to look for a number. Both null means anywhere in the US. */
export interface NumberSearch {
  area: string | null;
  state: string | null;
}
/** The area code they asked for, then their state, then any US number. */
export function numberSearches(area: string | null | undefined, state: string | null | undefined): NumberSearch[] {
  const a = /^[2-9]\d\d$/.test(area ?? "") ? area! : null;
  const s = /^[A-Za-z]{2}$/.test(state ?? "") ? state!.toUpperCase() : null;
  return [...(a ? [{ area: a, state: null }] : []), ...(s ? [{ area: null, state: s }] : []), { area: null, state: null }];
}

export interface FoundNumber {
  phone: string;
  monthly: number | null;
  upfront: number | null;
}
/** An ordinary local number is about $1 a month. Anything above these is a premium number, and nobody agreed to buy one. */
export const NUMBER_MAX_MONTHLY = 2;
export const NUMBER_MAX_UPFRONT = 2;
export const ordinaryNumber = (n: FoundNumber) => (n.monthly ?? 0) <= NUMBER_MAX_MONTHLY && (n.upfront ?? 0) <= NUMBER_MAX_UPFRONT;

/**
 * What a refused order means. gone: this number can't be had, try the next. blocked: our Telnyx account can't buy any
 * (balance, account level, number limit), so trying more is pointless. unsure: no clear answer, the order may have gone through.
 */
export type OrderProblem = "gone" | "blocked" | "unsure";
export function orderProblem(status: number | null, message = ""): OrderProblem {
  if (!status || status >= 500 || status === 408) return "unsure";
  if ([401, 402, 403, 429].includes(status)) return "blocked";
  return /balance|credit|insufficient|limit|permitted|not allowed|account level|verif|upgrade|exceed/i.test(message) ? "blocked" : "gone";
}

/** A number still missing from our Telnyx account after this long isn't coming: 2 minutes with no order on file, 10 with one. */
export function numberStale(createdAt: string, ordered: boolean, now = Date.now()): boolean {
  return now - new Date(createdAt).getTime() > (ordered ? 10 : 2) * 60_000;
}

export interface SavedLine {
  from_number: string;
  provider_number_id: string | null;
  voice_ready: boolean;
  created_at: string;
}
export interface NumberSteps {
  line(): Promise<SavedLine | null>;
  owned(phone: string): Promise<boolean>;
  find(s: NumberSearch): Promise<FoundNumber[]>;
  /** Save the number as this account's before buying it. False when the account or someone else already holds it. */
  claim(phone: string): Promise<boolean>;
  drop(phone: string): Promise<void>;
  /** Buys it. Throws { status, message } when Telnyx refuses. */
  order(phone: string): Promise<string | null>;
  ordered(phone: string, orderId: string): Promise<void>;
}
export type NumberResult = { ok: true; phone: string; fresh: boolean } | { ok: false; why: "none" | "blocked"; detail?: string };

/**
 * One number per account, bought once. The number is saved before it is ordered, and the table allows one row per
 * account, so a second tap or a second tab finds the first one's row instead of buying another.
 */
export async function giveNumber(d: NumberSteps, area: string | null, state: string | null, now = Date.now()): Promise<NumberResult> {
  const have = await d.line();
  if (have) {
    if (have.voice_ready || !numberStale(have.created_at, !!have.provider_number_id, now) || (await d.owned(have.from_number))) return { ok: true, phone: have.from_number, fresh: false };
    await d.drop(have.from_number); // an order that never came through
  }
  const tried = new Set<string>();
  for (const s of numberSearches(area, state)) {
    for (const n of (await d.find(s)).filter(ordinaryNumber)) {
      if (tried.has(n.phone)) continue;
      if (tried.size >= 6) return { ok: false, why: "none" };
      tried.add(n.phone);
      if (!(await d.claim(n.phone))) {
        const mine = await d.line();
        if (mine) return { ok: true, phone: mine.from_number, fresh: false };
        continue; // another account took this one a moment ago
      }
      let orderId: string | null;
      try {
        orderId = await d.order(n.phone);
      } catch (e) {
        const x = e as { status?: number; message?: string };
        const p = orderProblem(x.status ?? null, x.message);
        // no clear answer: keep the row. It either turns up in our account or goes stale, and never costs a second number
        if (p === "unsure") return { ok: true, phone: n.phone, fresh: true };
        await d.drop(n.phone);
        if (p === "blocked") return { ok: false, why: "blocked", detail: `${x.status} ${x.message ?? ""}`.trim() };
        continue;
      }
      if (orderId) await d.ordered(n.phone, orderId);
      return { ok: true, phone: n.phone, fresh: true };
    }
  }
  return { ok: false, why: "none" };
}
