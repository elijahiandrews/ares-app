import { View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { AGENT, type AgentKey } from "./agentIdentity";
import { themeMode } from "./theme";

/** An agent's color in the current theme. */
export const agentColor = (k: AgentKey) => AGENT[k].color[themeMode()];

/** Phones: the closest ready-made icon in the agent's tinted circle (the drawn marks are web only). */
export default function AgentMark({ agent, size = 36 }: { agent: AgentKey; size?: number }) {
  const color = agentColor(agent);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", backgroundColor: color + "26", borderWidth: 1.5, borderColor: color + "61", flexShrink: 0 }}
    >
      <Feather name={AGENT[agent].feather} size={Math.round(size * 0.5)} color={color} />
    </View>
  );
}
