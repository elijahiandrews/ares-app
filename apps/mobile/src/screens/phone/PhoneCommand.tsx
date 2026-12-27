import { useEffect, useRef, useState } from "react";
import AgentTag from "../../AgentTag";
import AgentMark, { agentColor } from "../../AgentMark";
import { agentKey } from "../../agentIdentity";
import {
  Animated,
  Modal,
  Platform,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNav } from "../../nav";
import { C, ON_LIGHT, ui } from "../../theme";
import AgentNetwork, {
  type NetEvent,
  type NetStats,
} from "../web/AgentNetwork";

const AGENTS = [
  "scout",
  "pricer",
  "offer",
  "matchmaker",
  "envoy",
  "logger",
  "auditor",
  "closer",
] as const;
const LABEL: Record<string, string> = {
  scout: "Scout",
  pricer: "Analyst",
  offer: "Offer",
  matchmaker: "Matchmaker",
  envoy: "Envoy",
  logger: "Logger",
  auditor: "Auditor",
  closer: "Closer",
};
const JOB: Record<string, string> = {
  scout: "Finds leads",
  pricer: "Values houses",
  offer: "Sets offers",
  matchmaker: "Shows nearby sales",
  envoy: "Texts",
  logger: "Keeps the log",
  auditor: "Checks numbers",
  closer: "Closing checklists",
};
const agentOf = (e: NetEvent) =>
  e.agent && (AGENTS as readonly string[]).includes(e.agent)
    ? e.agent
    : "logger";
const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });

/** The command center on a phone: the eight agents, who's working right now, and the live system log. */
export default function PhoneCommand({
  events,
  stats,
  afterVisual,
}: {
  events: NetEvent[] | null;
  stats: NetStats;
  /** shown right below the agent network visual (Your 3 deals today on the phone home) */
  afterVisual?: React.ReactNode;
}) {
  const { width, height } = useWindowDimensions();
  const [full, setFull] = useState(false);
  const [boxW, setBoxW] = useState(Math.min(width - 40, 700));
  const evs = events ?? [];
  return (
    <View style={{ gap: 12 }}>
      {Platform.OS === "web" && (
        <View onLayout={(e) => setBoxW(e.nativeEvent.layout.width)}>
          <Pressable
            onPress={() => setFull(true)}
            accessibilityRole="button"
            accessibilityLabel="Open the agent network full screen"
          >
            <AgentNetwork
              events={evs}
              stats={stats}
              height={Math.round(boxW * 0.5625)}
            />
          </Pressable>
          <Pressable
            onPress={() => setFull(true)}
            style={{
              position: "absolute",
              right: 8,
              bottom: 8,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              backgroundColor: "rgba(255,255,255,0.92)",
              borderRadius: 999,
              borderColor: ON_LIGHT.green,
              borderWidth: 1,
              paddingHorizontal: 8,
              paddingVertical: 5,
            }}
            accessibilityRole="button"
          >
            <Feather name="maximize-2" size={12} color={ON_LIGHT.green} />
            <Text
              style={{
                color: ON_LIGHT.green,
                fontSize: 10,
                fontWeight: "800",
                letterSpacing: 1.5,
              }}
            >
              FULL SCREEN
            </Text>
          </Pressable>
        </View>
      )}

      {afterVisual}


      <AgentGrid events={events} />

      <View style={[ui.card, { gap: 0 }]}>
        <View style={[ui.between, { marginBottom: 4 }]}>
          <Text style={ui.label}>System log</Text>
          <AgentTag agent="logger" />
        </View>
        {events === null && <Text style={ui.note}>Loading…</Text>}
        {events && evs.length === 0 && (
          <Text style={ui.note}>
            Your agents are starting up. Their work shows here as it happens.
          </Text>
        )}
        {evs.slice(0, 8).map((e, i) => (
          <View
            key={e.id}
            style={[
              { flexDirection: "row", gap: 10, paddingVertical: 8 },
              i > 0 && { borderTopColor: C.line, borderTopWidth: 1 },
            ]}
          >
            <AgentMark agent={agentKey(agentOf(e))} size={28} />
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={{ fontSize: 12 }}>
                <Text style={{ color: agentColor(agentKey(agentOf(e))), fontWeight: "700" }}>{LABEL[agentOf(e)]}</Text>
                <Text style={{ color: C.muted }}> · {hhmm(e.created_at)}</Text>
              </Text>
              <Text style={{ color: C.ink, fontSize: 14, lineHeight: 20 }}>{e.body}</Text>
            </View>
          </View>
        ))}
      </View>

      {full && Platform.OS === "web" && (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setFull(false)}
        >
          <View
            style={{ flex: 1, backgroundColor: C.bg, justifyContent: "center" }}
          >
            <AgentNetwork
              events={evs}
              stats={stats}
              height={Math.min(height, Math.round(width * 0.5625))}
            />
            <Pressable
              onPress={() => setFull(false)}
              style={{
                position: "absolute",
                top: 16,
                right: 16,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                backgroundColor: "rgba(255,255,255,0.92)",
                borderRadius: 999,
                borderColor: ON_LIGHT.green,
                borderWidth: 1,
                paddingHorizontal: 12,
                paddingVertical: 8,
              }}
              accessibilityRole="button"
            >
              <Feather name="minimize-2" size={14} color={ON_LIGHT.green} />
              <Text
                style={{
                  color: ON_LIGHT.green,
                  fontSize: 12,
                  fontWeight: "800",
                  letterSpacing: 1.5,
                }}
              >
                EXIT
              </Text>
            </Pressable>
            {width < height && (
              <Text
                style={[
                  ui.note,
                  { position: "absolute", bottom: 24, alignSelf: "center" },
                ]}
              >
                Turn your phone sideways for the full view
              </Text>
            )}
          </View>
        </Modal>
      )}
    </View>
  );
}

/** The eight agents: today's action count each, and who's working right now. On the phone home and the web command center. */
export function AgentGrid({ events }: { events: NetEvent[] | null }) {
  const off = !!useNav().agentsOff;
  const evs = events ?? [];
  const today = new Date().toDateString();
  const count: Record<string, number> = {};
  const last: Record<string, string> = {};
  for (const e of evs) {
    const a = agentOf(e);
    if (new Date(e.created_at).toDateString() === today)
      count[a] = (count[a] ?? 0) + 1;
    if (!last[a]) last[a] = e.created_at;
  }
  const busy = (a: string) =>
    !!last[a] && Date.now() - new Date(last[a]).getTime() < 15 * 60_000;

  // the "LIVE" dot breathes
  const pulse = useRef(new Animated.Value(0.35)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 800,
          useNativeDriver: Platform.OS !== "web",
        }),
        Animated.timing(pulse, {
          toValue: 0.35,
          duration: 800,
          useNativeDriver: Platform.OS !== "web",
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <View style={[ui.card, { gap: 10 }]}>
      <View style={ui.between}>
        <Text style={ui.label}>Your agents</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Animated.View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: off ? C.silver : C.green,
              opacity: pulse,
            }}
          />
          <Text style={[ui.agent, { color: off ? C.muted : C.green }]}>{off ? "OFF" : "LIVE"}</Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {AGENTS.map((a) => {
          const on = busy(a);
          return (
            <View
              key={a}
              style={{
                width: "48%",
                flexGrow: 1,
                borderColor: on ? C.gold : C.line,
                borderWidth: 1,
                borderRadius: 16,
                padding: 12,
                backgroundColor: on ? C.tint : "transparent",
                gap: 6,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <AgentMark agent={agentKey(a)} size={28} />
                <Text style={{ color: C.ink, fontWeight: "700", fontSize: 14, flex: 1 }} numberOfLines={1}>
                  {LABEL[a]}
                </Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 6 }}>
                <Text style={{ color: on ? C.gold : C.muted, fontSize: 12, flex: 1 }} numberOfLines={1}>
                  {on
                    ? `Working · ${hhmm(last[a])}`
                    : last[a]
                      ? `Last ${hhmm(last[a])}`
                      : JOB[a]}
                </Text>
                <Text accessibilityLabel={`${count[a] ?? 0} today`} style={{ color: C.hot, fontWeight: "800", fontSize: 16 }}>
                  {count[a] ?? 0}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
      <Text style={[ui.note, { fontSize: 12 }]}>
        Numbers are today's actions. Your agents get to work when something changes.
      </Text>
    </View>
  );
}
