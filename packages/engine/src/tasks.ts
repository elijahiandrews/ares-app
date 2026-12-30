/** Follow-ups on a deal: which agent reminders say the same thing as a step on Closer's checklist. */

/** The checklist step that already covers an agent's reminder (`market:<deal>` is Closer's `close:<deal>:market`), or null. */
export function sameStep(key: string): string | null {
  const m = /^(market|title):(.+)$/.exec(key);
  return m ? `close:${m[2]}:${m[1]}` : null;
}
