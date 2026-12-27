// An Edge Function worker is stopped once it has used 2 seconds of processor time, and a worker that is called again keeps
// what it has already used. The heavy parts (reading a county's sales, working out a value) are timed here, so a run can
// stop taking on houses while there is time left to save its work; the queue starts the rest on a later run.
let used = 0;

/** Room for the parts that aren't timed: starting up, saving, notes and reminders. */
export const WORK_LIMIT_MS = 700;

export function timed<T>(fn: () => T): T {
  const t = performance.now();
  try {
    return fn();
  } finally {
    used += performance.now() - t;
  }
}
/** True once this worker should take on no more houses. */
export const workSpent = () => used >= WORK_LIMIT_MS;
export const resetWork = () => void (used = 0); // tests only
