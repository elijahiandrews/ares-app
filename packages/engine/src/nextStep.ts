/**
 * A deal's next step never carries a price (Dec 24). The agents used to save "Reach the owner: offer up to $X" when
 * they added a deal; repricing then moved the max offer and left the old amount in the sentence, above the right one.
 * The max offer has its own place on every screen, so the step says only what to do.
 */
export const REACH_OWNER_STEP = "Reach the owner";

/** The step as shown: the old saved amount is dropped, everything else is left as written. */
export function nextStepText(step: string | null | undefined): string | null {
  const s = (step ?? "").replace(/^(Reach the owner): offer up to \$[\d,]+$/, "$1").trim();
  return s || null;
}
