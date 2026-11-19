import { useEffect, useState } from "react";
import { Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { RankedBuyer } from "@ares/engine";
import type { LiveAnswer } from "../api";
import { supabase } from "../supabase";
import { C, money as $, ui } from "../theme";

interface Contact {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  do_not_contact: boolean;
}

/** Same buyer, however the county or the user typed the name. */
const key = (name: string) =>
  name.toUpperCase().replace(/[.,'&]/g, " ").replace(/\bL\s*L\s*C\b/g, "LLC").replace(/\s+/g, " ").trim();

/** The deal, written the way an investor reads it. */
export function dealText(r: LiveAnswer, buyer?: string) {
  const price = r.offer.maxOffer + r.offer.fee;
  const s = r.subject;
  const comps = r.valuation.renovatedComps.slice(0, 3).map((c) => `${c.address} ${$(c.price)} (${c.saleDate})`).join("; ");
  return [
    buyer ? `Hi ${buyer.split(" ")[0]}, ` + "I have an off-market house you may want." : "Off-market house you may want:",
    `${s.address}, Detroit ${s.zip}. ${s.sqft.toLocaleString("en-US")} sq ft${s.yearBuilt ? `, built ${s.yearBuilt}` : ""}.`,
    `Fixed-up value ${$(r.valuation.lowArv)}-${$(r.valuation.highArv)} from county sales: ${comps}.`,
    `Rehab est. ${$(r.offer.rehab)}. Your price: ${$(price)}.`,
    "Want photos and a walkthrough? Reply STOP and I won't send more.",
  ].join("\n");
}

async function logSend(r: LiveAnswer, buyer: string, channel: "text" | "email") {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return;
  const price = r.offer.maxOffer + r.offer.fee;
  // one deal per address per user; reuse it if it exists
  let { data: deal } = await supabase.from("deals").select("id").eq("address", r.subject.address).maybeSingle();
  if (!deal) {
    const ins = await supabase
      .from("deals")
      .insert({ user_id: u.user.id, address: r.subject.address, status: "sent to buyers", buyer_price: price, next_step: "Follow up with buyers" })
      .select("id")
      .single();
    deal = ins.data;
  }
  await supabase.from("audit_log").insert({
    user_id: u.user.id,
    agent: "matchmaker",
    deal_id: deal?.id ?? null,
    action: `opened ${channel} to ${buyer}`,
    inputs: { address: r.subject.address, price },
    approved_by_user: true,
  });
}

export default function Buyers({ result }: { result: LiveAnswer }) {
  const [contacts, setContacts] = useState<Record<string, Contact>>({});
  const [adding, setAdding] = useState<string | null>(null);
  const [sent, setSent] = useState<Record<string, boolean>>({});

  async function load() {
    const { data } = await supabase.from("buyer_contacts").select("id,name,email,phone,do_not_contact");
    const map: Record<string, Contact> = {};
    for (const c of (data ?? []) as Contact[]) map[key(c.name)] = c;
    setContacts(map);
  }
  useEffect(() => {
    load();
  }, []);

  async function send(b: RankedBuyer, c: Contact, channel: "text" | "email") {
    const body = dealText(result, c.name);
    const url =
      channel === "text"
        ? `sms:${c.phone}${Platform.OS === "ios" ? "&" : "?"}body=${encodeURIComponent(body)}`
        : `mailto:${c.email}?subject=${encodeURIComponent(`Off-market: ${result.subject.address}, Detroit`)}&body=${encodeURIComponent(body)}`;
    await Linking.openURL(url);
    setSent((s) => ({ ...s, [b.name]: true }));
    logSend(result, b.name, channel).catch(() => {});
  }

  if (result.buyers.length === 0) return <Text style={ui.body}>No investor purchases nearby yet.</Text>;

  return (
    <View>
      {result.buyers.map((b) => {
        const c = contacts[key(b.name)];
        return (
          <View key={b.name} style={s.buyer}>
            <Text style={s.buyerName}>{b.name}</Text>
            <Text style={ui.note}>{b.why}</Text>
            {c?.do_not_contact ? (
              <Text style={ui.note}>Asked not to be contacted.</Text>
            ) : c && (c.phone || c.email) ? (
              <View style={s.row}>
                {c.phone && (
                  <Pressable style={[ui.button, s.half]} onPress={() => send(b, c, "text")} accessibilityRole="button">
                    <Text style={ui.buttonText}>TEXT</Text>
                  </Pressable>
                )}
                {c.email && (
                  <Pressable style={[c.phone ? ui.ghost : ui.button, s.half]} onPress={() => send(b, c, "email")} accessibilityRole="button">
                    <Text style={c.phone ? ui.ghostText : ui.buttonText}>EMAIL</Text>
                  </Pressable>
                )}
              </View>
            ) : adding === b.name ? (
              <AddContact
                name={b.name}
                onSaved={() => {
                  setAdding(null);
                  load();
                }}
              />
            ) : (
              <Pressable style={[ui.ghost, { marginTop: 6 }]} onPress={() => setAdding(b.name)} accessibilityRole="button">
                <Text style={ui.ghostText}>ADD CONTACT</Text>
              </Pressable>
            )}
            {sent[b.name] && <Text style={[ui.note, { color: C.green }]}>Opened with the deal written out. Saved to your deals.</Text>}
          </View>
        );
      })}
      <Text style={[ui.note, { marginTop: 10 }]}>
        Nothing sends on its own. Text and Email open your phone's own app with the deal written out; you hit send.
      </Text>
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
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) return setErr("Sign in again.");
    const { error } = await supabase
      .from("buyer_contacts")
      .insert({ user_id: u.user.id, name, phone: p || null, email: e || null, source: "added by user" });
    if (error) return setErr("Couldn't save. Try again.");
    onSaved();
  }

  return (
    <View style={{ gap: 8, marginTop: 6 }}>
      <TextInput style={ui.input} placeholder="Phone" placeholderTextColor={C.muted} keyboardType="phone-pad" value={phone} onChangeText={setPhone} />
      <TextInput style={ui.input} placeholder="Email" placeholderTextColor={C.muted} keyboardType="email-address" autoCapitalize="none" value={email} onChangeText={setEmail} />
      {err && <Text style={ui.error}>{err}</Text>}
      <Pressable style={ui.button} onPress={save} accessibilityRole="button">
        <Text style={ui.buttonText}>SAVE CONTACT</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  buyer: { borderTopColor: C.line, borderTopWidth: 1, paddingTop: 10, marginTop: 6, gap: 4 },
  buyerName: { color: C.ink, fontSize: 16, fontWeight: "700" },
  row: { flexDirection: "row", gap: 8, marginTop: 6 },
  half: { flex: 1, padding: 12 },
});
