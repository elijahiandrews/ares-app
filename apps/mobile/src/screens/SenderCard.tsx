import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { letterMissing, normalizePhone } from "@ares/engine";
import { useNav } from "../nav";
import { supabase } from "../supabase";
import { C, ui } from "../theme";

/** The name, address and phone number every letter carries, as saved on the profile. */
export function useSender() {
  const p = useNav().profile;
  return { name: p.sender_name ?? null, phone: p.phone ?? null, address: p.sender_address ?? null };
}

/** Asks once for what a letter still needs. The owner sets it; a teammate is told so. */
export default function SenderCard() {
  const nav = useNav(), p = nav.profile, sender = useSender();
  const [f, setF] = useState({ name: p.sender_name ?? p.full_name ?? "", address: p.sender_address ?? "", phone: p.phone ?? "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const missing = letterMissing(sender);
  if (!missing.length) return null;
  if (p.team?.role === "member") return <Text style={ui.note}>Letters carry the desk owner's name, address and phone number. Ask them to open Leads and add {missing.join(", ")}.</Text>;
  const save = async () => {
    const phone = (normalizePhone(f.phone) ?? "").replace(/\D/g, "").slice(-10);
    if (f.name.trim().length < 2) return setErr("Add your name.");
    if (!/\d{5}(-\d{4})?$/.test(f.address.trim())) return setErr("Add your full mailing address, ending in the ZIP code.");
    if (phone.length !== 10) return setErr("Add a 10-digit phone number.");
    setBusy(true);
    setErr(null);
    const { data, error } = await supabase.from("profiles").update({ sender_name: f.name.trim(), sender_address: f.address.trim(), phone }).eq("id", p.id).select("*").single();
    setBusy(false);
    if (error || !data) return setErr("Couldn't save. Try again.");
    nav.setProfile({ ...data, team: p.team });
  };
  const field = (k: "name" | "address" | "phone", label: string) => (
    <TextInput accessibilityLabel={label} style={ui.input} placeholder={label} placeholderTextColor={C.muted} value={f[k]} onChangeText={(t) => setF({ ...f, [k]: t })} keyboardType={k === "phone" ? "phone-pad" : "default"} />
  );
  return (
    <View style={{ gap: 8 }}>
      <Text style={ui.note}>Owners need to know who is writing and how to reach you. Add this once:</Text>
      {field("name", "Your name")}
      {field("address", "Your mailing address (street, city, state ZIP)")}
      {field("phone", "Your phone number")}
      <Pressable style={[ui.button, { alignSelf: "flex-start", paddingHorizontal: 24 }, busy && { opacity: 0.6 }]} onPress={save} disabled={busy} accessibilityRole="button">
        {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Save</Text>}
      </Pressable>
      {err && <Text accessibilityRole="alert" style={ui.error}>{err}</Text>}
    </View>
  );
}
