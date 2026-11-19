// The live agent network is part of the web command center; the phone companion doesn't draw it.
import type { NetEvent, NetStats } from "./AgentNetwork";
export type { NetEvent, NetStats };
export default function AgentNetwork(_: { events: NetEvent[]; stats: NetStats; height: number }) {
  return null;
}
