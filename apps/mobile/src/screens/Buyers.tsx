import { useEffect, useState } from "react";
import { Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { RankedBuyer } from "@ares/engine";
import type { LiveAnswer } from "../api";
import { supabase } from "../supabase";
import { contractLink, ensureDeal, photoLinks, zillowUrl, type Deal } from "../deal";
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
export function dealText(r: LiveAnswer, deal: Deal, buyer?: string) {
  const price = r.offer.maxOffer + r.offer.fee;
  const s = r.subject;
  const comps = r.valuation.renovatedComps.slice(0, 3).map((c) => `${c.address} ${$(c.price)} (${c.saleDate})`).join("; ");
  return [
    buyer ? `Hi ${buyer.split(" ")[0]}, ` + "I have an off-market house you may want." : "Off-market house you may want:",
    `${s.address}, Detroit ${s.zip}. ${s.sqft.toLocaleString("en-US")} sq ft${s.yearBuilt ? `, built ${s.yearBuilt}` : ""}.`,
    `Fixed-up value ${$(r.valuation.lowArv)}-${$(r.valuation.highArv)} from county sales: ${comps}.`,
    `Rehab est. ${$(r.offer.rehab)}. Your price: ${$(price)}.`,
    deal.contract_path ? `Signed contract: ${contractLink(deal)}` : "",
    ...photoLinks(deal).slice(0, 6).map((u, i) => `Photo ${i + 1}: ${u}`),
    `Zillow: ${zillowUrl(s.address, s.zip)}`,
    "Want photos and a walkthrough? Reply STOP and I won't send more.",
  ]
    .filter(Boolean)
    .join("\n");
}

async function logSend(r: LiveAnswer, deal: Deal, buyer: string, channel: "text" | "email") {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return;
  await supabase.from("deals").update({ status: "sent to buyers", next_step: "Follow up with buyers", updated_at: new Date().toISOString() }).eq("id", deal.id);
  await supabase.from("audit_log").insert({
    user_id: u.user.id,
    agent: "matchmaker",
    deal_id: deal.id,
    action: `opened ${channel} to ${buyer}`,
    inputs: { address: r.subject.address, price: r.offer.maxOffer + r.offer.fee, contract: !!deal.contract_path, photos: deal.photo_paths.length },
    approved_by_user: true,
  });
}

export default function Buyers({ result, deal }: { result: LiveAnswer; deal: Deal | null }) {
  const [contacts, setContacts] = useState<Record<string, Contact>>({});
  const [adding, setAdding] = useState<string | null>(null);
  const [sent, setSent] = useState<Record<string, boolean>>({});
  const [need, setNeed] = useState<string | null>(null);

  async function load() {
    const { data } = await supabase.from("buyer_contacts").select("id,name,email,phone,do_not_contact");
    const map: Record<string, Contact> = {};
    for (const c of (data ?? []) as Contact[]) map[key(c.name)] = c;
    setContacts(map);
    return map;
  }
  useEffect(() => {
    load();
  }, []);

  async function send(b: RankedBuyer, c: Contact, channel: "text" | "email") {
    if (!deal?.contract_path) {
      setNeed(b.name);
      return;
    }
    setNeed(null);
    const d = deal ?? (await ensureDeal(result));
    const body = dealText(result, d, c.name);
    const url =
      channel === "text"
        ? `sms:${c.phone}${Platform.OS === "ios" ? "&" : "?"}body=${encodeURIComponent(body)}`
        : `mailto:${c.email}?subject=${encodeURIComponent(`Off-market: ${result.subject.address}, Detroit`)}&body=${encodeURIComponent(body)}`;
    await Linking.openURL(url);
    setSent((s) => ({ ...s, [b.name]: true }));
    logSend(result, d, b.name, channel).catch(() => {});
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
                onSaved={async () => {
                  setAdding(null);
                  const c2 = (await load())[key(b.name)];
                  // saving a contact goes straight to the message with the deal package
                  if (c2 && (c2.phone || c2.email)) send(b, c2, c2.phone ? "text" : "email");
                }}
              />
            ) : (
              <Pressable style={[ui.ghost, { marginTop: 6 }]} onPress={() => setAdding(b.name)} accessibilityRole="button">
                <Text style={ui.ghostText}>ADD CONTACT</Text>
              </Pressable>
            )}
            {need === b.name && <Text style={ui.error}>Attach the seller-signed contract in Deal package above, then tap Text again.</Text>}
            {sent[b.name] && <Text style={[ui.note, { color: C.green }]}>Opened with the contract, photos and numbers. Saved to your deals.</Text>}
          </View>
        );
      })}
      <Text style={[ui.note, { marginTop: 10 }]}>
        Nothing sends on its own. Text and Email open your phone's own app with the contract, photos and numbers written in; you hit send.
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
