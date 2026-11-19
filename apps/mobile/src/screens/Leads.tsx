import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { ago, listLeads, money, runScout, setLeadStatus, type Lead } from "../data";

const SIGNAL_LABEL: Record<string, string> = {
  out_of_state: "Out-of-state owner",
  absentee: "Absentee owner",
  long_held: "Owned 15+ yrs",
  tax_foreclosure: "Tax foreclosure risk",
  blight: "Blight tickets",
  vacant: "Registered vacant",
  land_bank: "Land bank for sale",
  estate: "Estate / heirs",
};

/** SCOUT: off-market leads from county records in your ZIPs, plus land bank houses on the market. */
export default function Leads() {
  const nav = useNav();
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "off" | "on" | "saved">("all");

  const load = useCallback(async () => setLeads(await listLeads().catch(() => [])), []);
  useEffect(() => {
    load();
  }, [load, nav.version]);

  async function scout() {
    setBusy(true);
    setMsg(null);
    const r = await runScout();
    setBusy(false);
    setMsg(r.error ?? (r.found ? `Scout found ${r.found} leads in ${nav.profile.markets.join(", ")}.` : "No new leads right now. Scout checks again next run."));
    load();
  }

  const shown = (leads ?? []).filter((l) => (filter === "all" ? true : filter === "saved" ? l.status === "saved" : l.market === filter));

  return (
    <View style={{ gap: 14 }}>
      <View style={ui.between}>
        <Text style={ui.h1}>Leads</Text>
        <Text style={ui.agent}>SCOUT</Text>
      </View>
      <Text style={ui.note}>
        Scout reads Detroit's county records for your ZIPs ({nav.profile.markets.join(", ") || "set them in Me"}): owners who live elsewhere, long-time owners, tax and blight trouble, vacant
        registrations, and land bank houses listed for sale.
      </Text>
      <Pressable style={[ui.button, busy && { opacity: 0.7 }]} onPress={scout} disabled={busy} accessibilityRole="button">
        {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>RUN SCOUT NOW</Text>}
      </Pressable>
      {msg && <Text style={[ui.note, { color: msg.startsWith("Scout found") || msg.startsWith("No new") ? C.green : C.red }]}>{msg}</Text>}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {(
          [
            ["all", "All"],
            ["off", "Off-market"],
            ["on", "Listed for sale"],
            ["saved", "Saved"],
          ] as const
        ).map(([k, label]) => (
          <Pressable key={k} style={[ui.chip, filter === k && ui.chipOn]} onPress={() => setFilter(k)}>
            <Text style={ui.chipText}>{label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      {leads === null && <ActivityIndicator color={C.gold} />}
      {leads && shown.length === 0 && <Text style={ui.note}>No leads yet. Tap RUN SCOUT NOW.</Text>}

      <View style={{ flexDirection: nav.wide ? "row" : "column", flexWrap: "wrap", gap: 10 }}>
        {shown.map((l) => (
          <View key={l.id} style={[ui.card, nav.wide && { width: "49%" }]}>
            <View style={ui.between}>
              <Text style={[ui.chipText, { color: l.market === "on" ? C.green : C.gold }]}>{l.market === "on" ? `LISTED ${money(l.list_price)}` : "OFF-MARKET"}</Text>
              <Text style={ui.note}>
                score {l.score} · {ago(l.found_at)}
              </Text>
            </View>
            <Text style={{ color: C.ink, fontSize: 18, fontWeight: "800" }}>{l.address}</Text>
            <Text style={ui.note}>
              Detroit {l.zip}
              {l.owner ? ` · owner ${l.owner}` : ""}
              {l.owner_mailing ? ` · mails to ${l.owner_mailing}` : ""}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
              {l.signals.map((s) => (
                <View key={s} style={ui.chip}>
                  <Text style={[ui.chipText, { fontSize: 11 }]}>{SIGNAL_LABEL[s] ?? s}</Text>
                </View>
              ))}
            </View>
            <View style={[ui.row, { marginTop: 8 }]}>
              <Pressable style={[ui.button, ui.small, { flex: 2 }]} onPress={() => nav.go({ tab: "search", address: l.address })}>
                <Text style={ui.buttonText}>ANALYZE</Text>
              </Pressable>
              <Pressable
                style={[ui.ghost, ui.small, { flex: 1 }]}
                onPress={async () => {
                  await setLeadStatus(l.id, l.status === "saved" ? "new" : "saved");
                  load();
                }}
              >
                <Text style={ui.ghostText}>{l.status === "saved" ? "SAVED" : "SAVE"}</Text>
              </Pressable>
              <Pressable
                style={[ui.ghost, ui.small, { flex: 1 }]}
                onPress={async () => {
                  await setLeadStatus(l.id, "dismissed");
                  load();
                }}
              >
                <Text style={ui.ghostText}>HIDE</Text>
              </Pressable>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}
