import { useCallback, useEffect, useState } from "react";
import { isNoAccess } from "../../billing";
import { useVisiblePoll } from "../../freshness";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNav } from "../../nav";
import { supabase } from "../../supabase";
import { C, ui } from "../../theme";

const EVERY_MIN = 15; // each account's agents check in this often (see the agents function)
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** WEB SIDEBAR: when the agents last checked in, when they check in next, today's actions, and a Run-now button. */
export default function AgentStatus({ compact = false }: { compact?: boolean }) {
  const nav = useNav();
  const [ranAt, setRanAt] = useState<string | null>(null);
  const [today, setToday] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [, tick] = useState(0);

  const load = useCallback(async () => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const [{ data: p }, { count }] = await Promise.all([
      supabase.from("profiles").select("agents_ran_at").eq("id", nav.profile.id).maybeSingle(),
      supabase.from("deal_events").select("id", { count: "exact", head: true }).neq("kind", "followup").gte("created_at", start.toISOString()),
    ]);
    setRanAt((p as { agents_ran_at?: string | null } | null)?.agents_ran_at ?? null);
    setToday(count ?? 0);
  }, [nav.profile.id]);

  useEffect(() => {
    load();
  }, [load, nav.version]);
  useVisiblePoll(load, 30000, [load]); // no queries while the tab is hidden
  useVisiblePoll(() => tick((n) => n + 1), 15000); // keep "in N min" fresh

  const run = async () => {
    setRunning(true);
    try {
      const { data, error } = await supabase.functions.invoke<Record<string, number | string | boolean>>("agents", { body: { action: "run" } });
      if (error) throw error;
      if (data?.error) {
        nav.toast(String(data.error));
        if (isNoAccess(String(data.error))) nav.go({ tab: "billing" });
      }
      else {
        const bits: string[] = [];
        if (Number(data?.scout)) bits.push(`found ${data!.scout} new leads`);
        if (Number(data?.priced)) bits.push(`valued ${data!.priced}`);
        if (Number(data?.added)) bits.push(`added ${data!.added} to your pipeline`);
        if (Number(data?.tasks)) bits.push(`${data!.tasks} new tasks`);
        nav.toast(bits.length ? `Your agents ${bits.join(", ")}.` : "Your agents checked everything. Nothing new right now.");
      }
    } catch {
      nav.toast("Your agents couldn't run just now. They'll try again on their next check-in.");
    } finally {
      setRunning(false);
      load();
      nav.touch();
    }
  };

  const next = ranAt ? new Date(ranAt).getTime() + EVERY_MIN * 60000 - Date.now() : null;
  const nextText = running ? "Working now…" : next == null ? "Starting up" : next <= 60000 ? "Next check-in any minute" : `Next check-in in ${Math.ceil(next / 60000)} min`;

  const off = nav.agentsOff;
  // no plan, no agents: never "8 online" while nothing runs
  if (off)
    return compact ? (
      <View style={{ alignItems: "center", gap: 8, marginVertical: 12 }} accessibilityLabel={off.title}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: C.silver }} />
        <Pressable onPress={() => nav.go({ tab: "billing" })} style={[ui.button, { width: 40, height: 40, paddingVertical: 0, paddingHorizontal: 0 }]} accessibilityRole="button" accessibilityLabel={off.button}>
          <Feather name="power" size={15} color={C.bg} />
        </Pressable>
      </View>
    ) : (
      <View style={[ui.card, { margin: 12, padding: 14, gap: 8 }]}>
        <View style={ui.between}>
          <Text style={[ui.label, { fontSize: 11 }]}>YOUR AGENTS</Text>
          <Text style={[ui.agent, { color: C.muted, fontSize: 10 }]}>OFF</Text>
        </View>
        <Text style={[ui.note, { fontSize: 12 }]}>{off.body}</Text>
        <Pressable onPress={() => nav.go({ tab: "billing" })} style={[ui.button, { paddingVertical: 11 }]} accessibilityRole="button">
          <Text style={[ui.buttonText, { fontSize: 12 }]}>{off.button}</Text>
        </Pressable>
      </View>
    );

  // collapsed sidebar: the online dot, today's actions and a play button, same data and same run
  if (compact)
    return (
      <View style={{ alignItems: "center", gap: 8, marginVertical: 12 }} accessibilityLabel={`Your agents: 8 online, ${today ?? 0} actions today. ${nextText}`}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: C.green }} />
        <Text style={{ color: C.hot, fontSize: 18, fontWeight: "800" }}>{today ?? "—"}</Text>
        <Pressable onPress={run} disabled={running} style={[ui.button, { width: 40, height: 40, paddingVertical: 0, paddingHorizontal: 0, opacity: running ? 0.7 : 1 }]} accessibilityRole="button" accessibilityLabel="Run agents now">
          {running ? <ActivityIndicator size="small" color={C.bg} /> : <Feather name="play" size={15} color={C.bg} />}
        </Pressable>
      </View>
    );

  return (
    <View style={[ui.card, { margin: 12, padding: 14, gap: 8 }]}>
      <View style={ui.between}>
        <Text style={[ui.label, { fontSize: 11 }]}>YOUR AGENTS</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: C.green }} />
          <Text style={[ui.agent, { color: C.green, fontSize: 10 }]}>8 ONLINE</Text>
        </View>
      </View>
      <View>
        <Text style={{ color: C.hot, fontSize: 26, fontWeight: "800" }}>{today ?? "—"}</Text>
        <Text style={[ui.note, { fontSize: 12 }]}>actions today</Text>
      </View>
      <View style={{ gap: 2 }}>
        <Text style={{ color: C.ink, fontSize: 13, fontWeight: "700" }}>{nextText}</Text>
        {ranAt && <Text style={[ui.note, { fontSize: 12 }]}>Last check-in {hhmm(ranAt)}</Text>}
      </View>
      <Pressable onPress={run} disabled={running} style={[ui.button, { paddingVertical: 11, flexDirection: "row", gap: 8, opacity: running ? 0.7 : 1 }]} accessibilityRole="button">
        {running ? <ActivityIndicator size="small" color={C.bg} /> : <Feather name="play" size={13} color={C.bg} />}
        <Text style={[ui.buttonText, { fontSize: 12 }]}>{running ? "RUNNING…" : "RUN AGENTS NOW"}</Text>
      </Pressable>
    </View>
  );
}
