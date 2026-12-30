// Which of a desk's deals are due today and which can rest (engine focusHints), read the same way as the app's list, so
// "what should I work on" gets one answer by voice, by text and on the screen.
import { focusHints, REST_DAYS, type TryEvent } from "../../../packages/engine/src/focus";
import { eq, select } from "./db";

export async function deskFocusHints(userId: string): Promise<ReturnType<typeof focusHints>> {
  const since = new Date(Date.now() - REST_DAYS * 86_400_000).toISOString();
  const read = (filter: string) => select<TryEvent>(`deal_events?user_id=${eq(userId)}&deal_id=not.is.null&${filter}&select=deal_id,kind,created_at,due_at,done_at,task_key&limit=1000`);
  const [tried, open] = await Promise.all([
    read(`kind=in.(call,text,email)&created_at=gte.${since}&order=created_at.desc`),
    read("kind=eq.followup&done_at=is.null&or=(task_key.is.null,task_key.like.seller-followup:*)&order=due_at"),
  ]);
  return focusHints([...tried, ...open]);
}
