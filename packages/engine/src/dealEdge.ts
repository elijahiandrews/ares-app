/**
 * Deal edge: which few houses are the best buys, by a rule that was graded against what companies really bought.
 *
 *   edge = return on cost  x  how often companies' purchases nearby have already resold for a real gain
 *
 * Experienced buyers earn their money when they buy, so the price matters as much as the value; a high max offer alone
 * mostly finds expensive houses. NOT wired to "Your 3 deals today": nothing calls this yet. How it was graded, and what
 * must pass first: bench/deal-edge.sql and the project doc "Deal Edge Plan".
 */
export const DEAL_EDGE = {
  /** Nearby sales to people (not companies) the value needs. */
  minComps: 8,
  /** 75th over 25th percentile of those sales' price per sq ft; past this they don't agree. Detroit needs its own. */
  maxSpread: 1.6,
  maxSpreadByMarket: { detroit: 2.2 } as Record<string, number>,
  rehabPerSqft: 40,
  /** A place with few company purchases is pulled toward 1 in 10. */
  priorFlips: 1,
  priorBuys: 10,
};

export interface EdgeCandidate {
  id: string;
  market: string;
  sqft: number;
  /** Fixed-up value from sales before today. */
  value: number | null;
  spread: number | null;
  comps: number;
  /** The asking price or, without one, what companies pay nearby (`investorPrice`). Never our own max offer. */
  price: number | null;
  /** The user's or contractor's repair number when there is one. */
  rehab?: number | null;
  /** Company purchases within a mile, at least 90 days old, and how many already resold $30,000 or more higher. */
  companyBuys: number;
  provenFlips: number;
}

export interface Edge { score: number; room: number; returnOnCost: number; flipRate: number }

/** Null means "not good enough to recommend", which is an answer: fewer than three picks beats a weak one. */
export function dealEdge(c: EdgeCandidate): Edge | null {
  const nums = [c.sqft, c.value, c.price, c.spread];
  if (nums.some((n) => n == null || !Number.isFinite(n) || n <= 0)) return null;
  if (c.comps < DEAL_EDGE.minComps || c.spread! > (DEAL_EDGE.maxSpreadByMarket[c.market] ?? DEAL_EDGE.maxSpread)) return null;
  const rehab = c.rehab ?? c.sqft * DEAL_EDGE.rehabPerSqft;
  const cost = c.price! + rehab;
  const room = c.value! - cost;
  if (!(room > 0)) return null;
  const returnOnCost = room / cost;
  const flipRate = (c.provenFlips + DEAL_EDGE.priorFlips) / (c.companyBuys + DEAL_EDGE.priorBuys);
  return { score: returnOnCost * flipRate, room, returnOnCost, flipRate };
}

/** The best `n`, highest edge first; ties break by id so the list doesn't shuffle. */
export function pickByEdge<T extends EdgeCandidate>(houses: T[], n = 3): (T & { edge: Edge })[] {
  return houses
    .flatMap((h) => { const edge = dealEdge(h); return edge ? [{ ...h, edge }] : []; })
    .sort((a, b) => b.edge.score - a.edge.score || a.id.localeCompare(b.id))
    .slice(0, Math.max(0, n));
}
