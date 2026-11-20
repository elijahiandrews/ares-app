import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNav } from "../../nav";
import { C, ui } from "../../theme";
import { completeFollowup, dueFollowups, expectedFee, listDeals, listNetwork, listParties, logEvent, money, stageLabel, type DealEvent, type DealRow } from "../../data";
import { stageColor } from "../Deals";

type Due = DealEvent & { deals: { address: string } | null };

/** PHONE HOME: what to do right now. Follow-ups with one-tap call/text, and the next move on each deal. */
export default function Today() {
  const nav = useNav();
  const [deals, setDeals] = useState<DealRow[] | null>(null);
  const [due, setDue] = useState<Due[]>([]);
  const [phones, setPhones] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const [d, f, net] = await Promise.all([listDeals().catch(() => []), dueFollowups().catch(() => []), listNetwork().catch(() => [])]);
    setDeals(d);
    setDue(f);
    // who each follow-up is with -> their number, from the buyer list and the deal's people
    const map: Record<string, string> = {};
    for (const c of net) if (c.phone) map[c.name] = c.phone;
    const dealIds = [...new Set(f.map((x) => x.deal_id))].slice(0, 10);
    for (const id of dealIds) for (const p of await listParties(id).catch(() => [])) if (p.phone) map[p.name] = map[p.name] ?? p.phone;
    setPhones(map);
  }, []);
  useEffect(() => {
    load();
  }, [load, nav.version]);

  const active = (deals ?? []).filter((d) => d.stage !== "closed" && d.stage !== "dead");
  const pipeline = active.filter((d) => ["under_contract", "marketing", "assigned", "at_title"].includes(d.stage)).reduce((a, d) => a + (expectedFee(d) ?? 0), 0);

  const act = async (f: Due, channel: "call" | "text") => {
    const phone = f.party ? phones[f.party] : undefined;
    if (!phone || !f.party) return nav.go({ tab: "deals", dealId: f.deal_id });
    const o = await nav.compose({ channel, toName: f.party, toAddress: phone, body: channel === "text" ? `Hi ${f.party.split(" ")[0]}, following up on ${f.deals?.address ?? "the house"}.` : "", dealId: f.deal_id, agent: "envoy" });
    if (o.note) nav.toast(o.note);
    if (o.ok) {
      await logEvent(f.deal_id, { kind: channel, agent: "logger", party: f.party, body: channel === "call" ? `Called ${f.party}` : `Texted ${f.party} (follow-up)` });
      await completeFollowup(f.id);
      load();
    }
  };

  return (
    <View style={{ gap: 16 }}>
      <View style={ui.between}>
        <Text style={[ui.brand, { fontSize: 28, letterSpacing: 8, marginTop: 4 }]}>A.R.E.S.</Text>
        <Pressable onPress={() => nav.go({ tab: "me" })} hitSlop={10} accessibilityLabel="Settings">
          <View style={{ width: 36, height: 36, borderRadius: 18, borderColor: C.gold, borderWidth: 1, alignItems: "center", justifyContent: "center" }}>
            <Feather name="user" size={17} color={C.gold} />
          </View>
        </Pressable>
      </View>

      <View style={[ui.row, { gap: 8 }]}>
        <Stat label="ACTIVE" value={String(active.length)} />
        <Stat label="DUE" value={String(due.length)} hot={due.length > 0} />
        <Stat label="EXPECTED FEES" value={money(pipeline)} />
      </View>

      <View style={{ gap: 8 }}>
        <Text style={ui.label}>TODAY</Text>
        {deals === null && <ActivityIndicator color={C.gold} />}
        {deals && due.length === 0 && <Text style={ui.note}>Nothing due. Follow-ups land here when you send deals to buyers.</Text>}
        {due.map((f) => {
          const phone = f.party ? phones[f.party] : undefined;
          return (
            <View key={f.id} style={[ui.card, { gap: 8 }]}>
              <Pressable onPress={() => nav.go({ tab: "deals", dealId: f.deal_id })}>
                <Text style={{ color: C.ink, fontWeight: "700", fontSize: 15 }}>{f.body}</Text>
                {f.deals?.address && !f.body?.includes(f.deals.address) ? <Text style={ui.note}>{f.deals.address}</Text> : null}
              </Pressable>
              <View style={ui.row}>
                {phone ? (
                  <>
                    <Pressable style={[ui.button, ui.small, { flex: 1, flexDirection: "row", gap: 6 }]} onPress={() => act(f, "call")}>
                      <Feather name="phone" size={14} color={C.bg} />
                      <Text style={ui.buttonText}>CALL</Text>
                    </Pressable>
                    <Pressable style={[ui.ghost, ui.small, { flex: 1, flexDirection: "row", gap: 6 }]} onPress={() => act(f, "text")}>
                      <Feather name="message-square" size={14} color={C.ink} />
                      <Text style={ui.ghostText}>TEXT</Text>
                    </Pressable>
                  </>
                ) : (
                  <Pressable style={[ui.ghost, ui.small, { flex: 2 }]} onPress={() => nav.go({ tab: "deals", dealId: f.deal_id })}>
                    <Text style={ui.ghostText}>OPEN DEAL</Text>
                  </Pressable>
                )}
                <Pressable
                  style={[ui.ghost, ui.small, { flex: 1 }]}
                  onPress={async () => {
                    await completeFollowup(f.id);
                    load();
                  }}
                >
                  <Text style={ui.ghostText}>DONE</Text>
                </Pressable>
              </View>
            </View>
          );
        })}
      </View>

      <View style={{ gap: 8 }}>
        <Text style={ui.label}>NEXT MOVES</Text>
        {deals && active.length === 0 && (
          <Pressable style={ui.card} onPress={() => nav.go({ tab: "search" })}>
            <Text style={ui.body}>No deals yet. Tap Analyze below to price your first house.</Text>
          </Pressable>
        )}
        {active.slice(0, 6).map((d) => (
          <Pressable key={d.id} style={[ui.card, ui.between]} onPress={() => nav.go({ tab: "deals", dealId: d.id })}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[ui.chipText, { color: stageColor(d.stage), fontSize: 10 }]}>{stageLabel(d.stage).toUpperCase()}</Text>
              <Text style={{ color: C.ink, fontWeight: "800", fontSize: 16 }}>{d.address}</Text>
              {d.next_step && <Text style={{ color: C.gold, fontSize: 13 }}>{d.next_step}</Text>}
            </View>
            <Feather name="chevron-right" size={20} color={C.muted} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function Stat({ label, value, hot }: { label: string; value: string; hot?: boolean }) {
  return (
    <View style={[ui.card, { flex: 1, padding: 12, gap: 2 }]}>
      <Text style={[ui.label, { fontSize: 10 }]}>{label}</Text>
      <Text style={{ color: hot ? C.red : C.hot, fontSize: 20, fontWeight: "800" }}>{value}</Text>
    </View>
  );
}
