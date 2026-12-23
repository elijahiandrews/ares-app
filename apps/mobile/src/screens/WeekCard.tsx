import { useCallback, useEffect, useState } from "react";
import AgentTag from "../AgentTag";
import { Pressable, Text, View } from "react-native";
import { useNav } from "../nav";
import { supabase } from "../supabase";
import { useVisiblePoll } from "../freshness";
import { C, ui } from "../theme";

/** The `my_week()` RPC (migration 0027_growth.sql): the signed-in account's last 7 days. Real counts only. */
type Week = {
  found: number;
  valued: number;
  fit: number;
  added: number;
  drafts: number;
  briefs: number;
  calls: number;
  texts: number;
  done: number;
  approved: number;
  advanced: number;
};

const n = (v: number) => Math.round(v).toLocaleString("en-US");
const plural = (v: number, one: string, many = `${one}s`) => `${n(v)} ${v === 1 ? one : many}`;

/** "This week": what the agents did for this account in the last 7 days, and what the user did with it. */
export default function WeekCard() {
  const nav = useNav();
  const [week, setWeek] = useState<Week | null | undefined>(undefined);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("my_week");
    // Before migration 0027 is applied the RPC doesn't exist: hide the card rather than show an error.
    setWeek(error ? null : ((data as Week | null) ?? null));
  }, []);
  useEffect(() => {
    load();
  }, [load, nav.version]);
  useVisiblePoll(load, 5 * 60000, [load]);

  if (!week) return null;
  const agentWork = week.found + week.valued + week.added + week.drafts + week.briefs;
  if (agentWork === 0) return null; // a brand-new account: nothing honest to show yet

  const yours = week.calls + week.texts + week.approved + week.done + week.advanced;
  const agentBits = [
    week.found ? `found ${plural(week.found, "lead")}` : "",
    week.valued ? `valued ${plural(week.valued, "house")} from county sales` : "",
    week.added ? `added ${n(week.added)} that fit your buy box to your pipeline` : "",
    week.drafts ? `drafted ${plural(week.drafts, "reply", "replies")}` : "",
  ].filter(Boolean);
  const youBits = [
    week.approved ? plural(week.approved, "max offer") + " approved" : "",
    week.calls ? plural(week.calls, "call") : "",
    week.texts ? plural(week.texts, "text") : "",
    week.advanced ? `${plural(week.advanced, "deal")} moved forward` : "",
    week.done ? `${plural(week.done, "follow-up")} done` : "",
  ].filter(Boolean);

  return (
    <View style={[ui.card, { gap: 10 }]}>
      <View style={ui.between}>
        <Text style={ui.label}>THIS WEEK</Text>
        <AgentTag agent="logger" />
      </View>
      <View style={{ flexDirection: "row", gap: 12 }}>
        {[
          { label: "Leads found", value: week.found },
          { label: "Houses valued", value: week.valued },
          { label: "Added to pipeline", value: week.added },
        ].map((s) => (
          <View key={s.label} style={{ flex: 1 }}>
            <Text style={{ color: s.value ? C.hot : C.muted, fontSize: 22, fontWeight: "800" }}>{n(s.value)}</Text>
            <Text style={[ui.note, { fontSize: 12 }]} numberOfLines={1}>{s.label}</Text>
          </View>
        ))}
      </View>
      {agentBits.length > 0 && <Text style={ui.body}>In the last 7 days your agents {agentBits.join(", ")}.</Text>}
      {yours > 0 ? (
        <Text style={ui.note}>You: {youBits.join(" · ")}.</Text>
      ) : (
        week.added > 0 && (
          <Pressable onPress={() => nav.go({ tab: "deals" })} accessibilityRole="button">
            <Text style={ui.note}>Deals only move when you act on them. Pick the best one and approve its max offer.</Text>
            <Text style={[ui.note, { color: C.gold, marginTop: 4 }]}>Open your deals →</Text>
          </Pressable>
        )
      )}
    </View>
  );
}
