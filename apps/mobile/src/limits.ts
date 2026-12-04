/** Thrown when the server refuses an analysis or a saved deal because of the plan. */
export class PlanLimit extends Error {
  code: "plan_cap" | "analysis_cap";
  constructor(message: string, code: "plan_cap" | "analysis_cap" = "plan_cap") {
    super(message);
    this.name = "PlanLimit";
    this.code = code;
  }
}

export function planLimitFrom(text: string | null | undefined, code?: string | null): PlanLimit | null {
  if (code === "plan_cap" || code === "analysis_cap") {
    return new PlanLimit(text || "You've used what this plan includes today.", code);
  }
  if (text && /PLAN_CAP|today's analyses|saved the deals included/i.test(text)) {
    return new PlanLimit(text.replace(/^PLAN_CAP:\s*/, ""));
  }
  return null;
}
