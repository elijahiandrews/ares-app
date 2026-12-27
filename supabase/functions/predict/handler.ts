// Saves nationwide predictions, one batch of houses per call (engine `predictions.ts`, migration 0074). pg_cron calls it
// only while some area is due. It reads and writes our own database only: no accounts, nothing shown.
// {"action":"grade_detroit"} (twice a week, migration 0076) reads the city's recorded sales and grades Detroit's saved
// predictions with them. Every other place is graded inside the database, from the sales loaded each night.
import { predictHomes, type PredictionWork } from "../../../packages/engine/src/predictions";
import { fetchDetroitGradeSales } from "../../../packages/engine/src/sources/detroit";
import { fromCron } from "../_shared/cron";
import { insert, rpc } from "../_shared/db";
import { timed, workSpent } from "../_shared/workBudget";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export async function handle(req: Request): Promise<Response> {
  if (!(await fromCron(req))) return json({ error: "not allowed" }, 403);
  const body = (await req.json().catch(() => ({}))) as { action?: string };
  if (body.action === "grade_detroit") {
    try {
      const sales = await fetchDetroitGradeSales();
      return json({ ok: true, sales: sales.length, graded: await rpc<number>("grade_predictions", { p_market: "detroit", p_sales: sales }) });
    } catch (e) {
      console.error("grade_detroit", e);
      await insert("prediction_grade_runs", { market: "detroit", error: String(e).slice(0, 200) }, { returning: false }).catch(() => null);
      return json({ error: "internal error" }, 500);
    }
  }
  // an area handed out to a worker that is then cut off would wait a week: leave it for the next worker
  if (workSpent()) return json({ ok: true, idle: true, resting: true });
  try {
    const work = await rpc<PredictionWork | null>("prediction_work", { p_houses: 100 });
    if (!work) return json({ ok: true, idle: true });
    const rows = timed(() => predictHomes(work));
    const saved = rows.length ? await rpc<number>("save_home_predictions", { p_market: work.market, p_rows: rows }) : 0;
    return json({ ok: true, market: work.market, area: work.area, houses: work.houses.length, saved });
  } catch (e) {
    console.error("predict", e);
    return json({ error: "internal error" }, 500);
  }
}
