import { createElement } from "react";
import { View } from "react-native";
import { AGENT, type AgentKey } from "./agentIdentity";
import { themeMode } from "./theme";

/** An agent's color in the current theme. */
export const agentColor = (k: AgentKey) => AGENT[k].color[themeMode()];

/** Web: the agent's drawn mark in a tinted circle with a thin ring of its color. */
export default function AgentMark({ agent, size = 36 }: { agent: AgentKey; size?: number }) {
  const color = agentColor(agent);
  const i = Math.round(size * 0.58);
  return (
    <View
      aria-hidden
      style={{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", backgroundColor: color + "26", borderWidth: 1.5, borderColor: color + "61", flexShrink: 0 }}
    >
      {createElement(
        "svg",
        { width: i, height: i, viewBox: "0 0 24 24", fill: "none", stroke: color, strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round" },
        ...AGENT[agent].mark.map((p, n) =>
          typeof p === "string"
            ? createElement("path", { key: n, d: p })
            : createElement("circle", { key: n, cx: p[0], cy: p[1], r: p[2], ...(p[3] ? { fill: color, stroke: "none" } : null) }),
        ),
      )}
    </View>
  );
}
