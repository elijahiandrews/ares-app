/** Follow-ups on a deal: which agent reminders say the same thing as a step on Closer's checklist. */

/** The checklist step that already covers an agent's reminder (`market:<deal>` is Closer's `close:<deal>:market`), or null. */
export function sameStep(key: string): string | null {
  const m = /^(market|title):(.+)$/.exec(key);
  return m ? `close:${m[2]}:${m[1]}` : null;
}

const AFTER = ["under_contract", "marketing", "assigned", "at_title", "closed", "dead"];

/**
 * Is this open follow-up behind the deal already? Reaching the seller is over once there's a contract, the buyer text once
 * it's out, finding a buyer once there is one. (The AI test user had 29 tasks due on day 19, most for steps already done.)
 */
export function passedStep(stage: string, t: { task_key?: string | null; body?: string | null }): boolean {
  const at = AFTER.indexOf(stage);
  if (at < 0) return false;
  if (stage === "dead" || stage === "closed") return true;
  const key = t.task_key ?? "", body = t.body ?? "";
  if (key.startsWith("seller-followup:") || (!key && /^(Follow up with the seller on your|Send seller email \d of 4)/.test(body))) return true;
  if (at >= 1 && (/^close:.+:market$/.test(key) || key.startsWith("market:"))) return true;
  return at >= 2 && (/^close:.+:(show|buyer)$/.test(key) || key.startsWith("no-buyer:"));
}
