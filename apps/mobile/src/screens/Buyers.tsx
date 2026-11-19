import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { supabase } from "../supabase";
import { C, ui } from "../theme";
import { addFollowup, listNetwork, logEvent, setStage, type DealRow, type NetworkContact } from "../data";
import { buyerPitch } from "../compose";
import { useNav } from "../nav";

/** Same buyer, however the county or the user typed the name. */
const key = (name: string) =>
  name.toUpperCase().replace(/[.,'&]/g, " ").replace(/\bL\s*L\s*C\b/g, "LLC").replace(/\s+/g, " ").trim();

interface Row {
  name: string;
  why: string;
  source: "network" | "county";
}

/**
 * MATCHMAKER: buyers from your network whose buy box fits, plus investors who bought within 1 mile.
 * ENVOY: one tap opens your own Messages/Mail with the deal package written in; you hit send. Then a follow-up is set.
 */
export default function Buyers({ deal, onDeal }: { deal: DealRow; onDeal: (d: DealRow) => void }) {
  const nav = useNav();
  const [contacts, setContacts] = useState<Record<string, NetworkContact>>({});
  const [adding, setAdding] = useState<string | null>(null);
  const [sent, setSent] = useState<Record<string, boolean>>({});
  const [need, setNeed] = useState<string | null>(null);

  async function load() {
    const list = await listNetwork().catch(() => []);
    const map: Record<string, NetworkContact> = {};
    for (const c of list) map[key(c.name)] = c;
    setContacts(map);
    return map;
  }
  useEffect(() => {
    load();
  }, []);

  const a = deal.answer;
  const rows: Row[] = [
    ...(a?.network ?? []).map((n) => ({ name: n.name, why: `Your buyer · ${n.why}`, source: "network" as const })),
    ...(a?.buyers ?? [])
      .filter((b) => !(a?.network ?? []).some((n) => key(n.name) === key(b.name)))
      .map((b) => ({ name: b.name, why: b.why, source: "county" as const })),
  ];

  async function send(r: Row, c: NetworkContact, channel: "text" | "email") {
    if (!deal.contract_path) {
      setNeed(r.name);
      return;
    }
    setNeed(null);
    const body = buyerPitch(deal, c.name);
    const o = await nav.compose({
      channel,
      toName: c.name,
      toAddress: channel === "text" ? c.phone! : c.email!,
      subject: `Off-market: ${deal.address}, Detroit`,
      body,
      dealId: deal.id,
      agent: "envoy",
    });
    if (o.note) nav.toast(o.note);
    if (!o.ok) return;
    setSent((s) => ({ ...s, [r.name]: true }));
    // record it, set the follow-up, move the deal along
    await Promise.all([
      logEvent(deal.id, { kind: channel, agent: "envoy", party: c.name, body: `Deal package (${channel}) ${(o.status === "queued" ? "sent to your phone for" : o.status === "sent" ? "sent to" : o.status === "copied" ? "copied for" : "opened for")} ${c.name}` }),
      addFollowup(deal.id, c.name, `Follow up with ${c.name} on ${deal.address}`, 2),
      supabase.from("buyer_contacts").update({ last_contacted_at: new Date().toISOString() }).eq("id", c.id),
      supabase.from("audit_log").insert({
        user_id: (await supabase.auth.getUser()).data.user?.id,
        agent: "envoy",
        deal_id: deal.id,
        action: `opened ${channel} to ${c.name}`,
        inputs: { address: deal.address },
        approved_by_user: true,
      }),
    ]).catch(() => {});
    if (deal.stage === "under_contract") onDeal(await setStage(deal, "marketing", {}, "envoy"));
  }

  if (!a) return <Text style={ui.note}>Refresh the numbers to see buyers.</Text>;
  if (rows.length === 0) return <Text style={ui.body}>No investor purchases within 1 mile yet, and nobody in your buyer list fits. Add buyers in the Buyers tab.</Text>;

  return (
    <View>
      {rows.map((r) => {
        const c = contacts[key(r.name)];
        return (
          <View key={r.source + r.name} style={[ui.divider, { gap: 4 }]}>
            <View style={ui.between}>
              <Text style={{ color: C.ink, fontSize: 16, fontWeight: "700", flex: 1 }}>{r.name}</Text>
              <Text style={[ui.agent, { color: r.source === "network" ? C.green : C.gold }]}>{r.source === "network" ? "YOUR LIST" : "WITHIN 1 MI"}</Text>
            </View>
            <Text style={ui.note}>{r.why}</Text>
            {c?.do_not_contact ? (
              <Text style={ui.note}>Asked not to be contacted.</Text>
            ) : c && (c.phone || c.email) ? (
              <View style={[ui.row, { marginTop: 6 }]}>
                {c.phone && (
                  <Pressable style={[ui.button, ui.small, { flex: 1 }]} onPress={() => send(r, c, "text")} accessibilityRole="button">
                    <Text style={ui.buttonText}>TEXT DEAL</Text>
                  </Pressable>
                )}
                {c.email && (
                  <Pressable style={[c.phone ? ui.ghost : ui.button, ui.small, { flex: 1 }]} onPress={() => send(r, c, "email")} accessibilityRole="button">
                    <Text style={c.phone ? ui.ghostText : ui.buttonText}>EMAIL DEAL</Text>
                  </Pressable>
                )}
              </View>
            ) : adding === r.name ? (
              <AddContact
                name={r.name}
                onSaved={async () => {
                  setAdding(null);
                  const c2 = (await load())[key(r.name)];
                  if (c2 && (c2.phone || c2.email)) send(r, c2, c2.phone ? "text" : "email");
                }}
              />
            ) : (
              <Pressable style={[ui.ghost, ui.small, { marginTop: 6 }]} onPress={() => setAdding(r.name)} accessibilityRole="button">
                <Text style={ui.ghostText}>ADD CONTACT</Text>
              </Pressable>
            )}
            {need === r.name && <Text style={ui.error}>Attach the seller-signed contract in Documents first.</Text>}
            {sent[r.name] && <Text style={[ui.note, { color: C.green }]}>Ready to send from your phone. Follow-up set for 2 days.</Text>}
          </View>
        );
      })}
      <Text style={[ui.note, { marginTop: 10 }]}>Nothing sends on its own. Each button opens your Messages or Mail with the contract, photos and numbers written in; you hit send.</Text>
    </View>
  );
}

function AddContact({ name, onSaved }: { name: string; onSaved: () => void }) {
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    const p = phone.replace(/[^\d+]/g, "");
    const e = email.trim();
    if (!p && !e) return setErr("Add a phone or an email.");
    if (e && !/^\S+@\S+\.\S+$/.test(e)) return setErr("That email doesn't look right.");
    const { error } = await supabase.from("buyer_contacts").insert({ name, phone: p || null, email: e || null, source: "added from a deal" });
    if (error) return setErr("Couldn't save. Try again.");
    onSaved();
  }

  return (
    <View style={{ gap: 8, marginTop: 6 }}>
      <TextInput style={ui.input} placeholder="Phone" placeholderTextColor={C.muted} keyboardType="phone-pad" value={phone} onChangeText={setPhone} />
      <TextInput style={ui.input} placeholder="Email" placeholderTextColor={C.muted} keyboardType="email-address" autoCapitalize="none" value={email} onChangeText={setEmail} />
      {err && <Text style={ui.error}>{err}</Text>}
      <Pressable style={ui.button} onPress={save} accessibilityRole="button">
        <Text style={ui.buttonText}>SAVE AND SEND</Text>
      </Pressable>
    </View>
  );
}
