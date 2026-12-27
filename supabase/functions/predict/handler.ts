// Saves nationwide predictions, one batch of houses per call (engine `predictions.ts`, migration 0074). pg_cron calls it
// only while some area is due. It reads and writes our own database only: no county calls, no accounts, nothing shown.
import { predictHomes, type PredictionWork } from "../../../packages/engine/src/predictions";
import { fromCron } from "../_shared/cron";
import { rpc } from "../_shared/db";
import { timed, workSpent } from "../_shared/workBudget";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export async function handle(req: Request): Promise<Response> {
  if (!(await fromCron(req))) return json({ error: "not allowed" }, 403);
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
