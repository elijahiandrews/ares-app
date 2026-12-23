import { Text, View } from "react-native";
import { AGENT, type AgentKey } from "./agentIdentity";
import AgentMark, { agentColor } from "./AgentMark";

/** Whose work a card is: the agent's mark and name in its own color (redesign, Dec 22; it replaces the red capital tag). */
export default function AgentTag({ agent, size = 26 }: { agent: AgentKey; size?: number }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }} accessibilityLabel={`${AGENT[agent].name}'s work`}>
      <AgentMark agent={agent} size={size} />
      <Text style={{ color: agentColor(agent), fontSize: 13, fontWeight: "700" }}>{AGENT[agent].name}</Text>
    </View>
  );
}
