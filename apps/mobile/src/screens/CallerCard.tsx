import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { normalizePhone } from "@ares/engine";
import { useNav } from "../nav";
import { supabase } from "../supabase";
import { C, ui } from "../theme";

/**
 * Setup no longer asks for a name and phone, so the first call script does, once, where they're used: the name goes in
 * the opener, and the phone is the one Acq.Desk rings to connect a call. Gone once both are saved; nothing waits on it.
 */
export default function CallerCard() {
  const nav = useNav();
  const p = nav.profile;
  const [name, setName] = useState(p.full_name ?? "");
  const [phone, setPhone] = useState(p.phone ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if ((p.full_name && p.phone) || p.team?.role === "member") return null;

  const save = async () => {
    const digits = (normalizePhone(phone) ?? "").replace(/\D/g, "").slice(-10);
    if (name.trim().length < 2) return setErr("Enter your name.");
    if (digits.length !== 10) return setErr("Enter a 10-digit phone number.");
    setBusy(true);
    setErr(null);
    const { data, error } = await supabase.from("profiles").update({ full_name: name.trim(), phone: digits }).eq("id", p.id).select("*").single();
    setBusy(false);
    if (error || !data) return setErr("Couldn't save. Try again.");
    nav.setProfile({ ...data, team: p.team });
  };

  return (
    <View style={{ gap: 8, borderColor: C.gold, borderWidth: 1, borderRadius: 18, padding: 16 }}>
      <Text style={[ui.body, { fontWeight: "700" }]}>Who's calling?</Text>
      <Text style={ui.note}>Your name goes in the script. Your phone is the one Acq.Desk rings when it connects a call for you.</Text>
      <TextInput accessibilityLabel="Your name" style={ui.input} placeholder="Your name" placeholderTextColor={C.muted} value={name} onChangeText={setName} autoComplete="name" />
      <TextInput accessibilityLabel="Your phone number" style={ui.input} placeholder="Your phone number" placeholderTextColor={C.muted} keyboardType="phone-pad" autoComplete="tel" value={phone} onChangeText={setPhone} />
      <Pressable style={[ui.button, busy && { opacity: 0.6 }]} onPress={save} disabled={busy} accessibilityRole="button">
        {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Save</Text>}
      </Pressable>
      {err && <Text accessibilityRole="alert" style={ui.error}>{err}</Text>}
    </View>
  );
}
