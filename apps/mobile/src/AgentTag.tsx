import { Text, View } from "react-native";
import { AGENT, type AgentKey } from "./agentIdentity";
import { showsAgent } from "@ares/engine/src/appMode";
import { useNav } from "./nav";
import AgentMark, { agentColor } from "./AgentMark";

/** Whose work a card is: the agent's mark and name in its own color (redesign, Dec 22; it replaces the red capital tag). */
export default function AgentTag({ agent, size = 26 }: { agent: AgentKey; size?: number }) {
  const nav = useNav();
  if (!showsAgent(nav.app, agent)) return null; // an agent this version of the app doesn't have (Homebuyer)
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }} accessibilityLabel={`${AGENT[agent].name}'s work`}>
      <AgentMark agent={agent} size={size} />
      <Text style={{ color: agentColor(agent), fontSize: 13, fontWeight: "700" }}>{AGENT[agent].name}</Text>
    </View>
  );
}
