import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, TextInput, View } from "react-native";
import { ago, linkedPhone, type Device } from "../phoneLink";
import { useNav } from "../nav";
import { supabase, type Profile } from "../supabase";
import { C, ui } from "../theme";

const num = (s: string) => {
  const d = s.replace(/[^\d.]/g, "");
  return d ? Number(d) : null;
};

/** Your buy box, local repair prices and markets. Every number in the app uses these. */
export default function Me() {
  const nav = useNav();
  const p = nav.profile;
  const [f, setF] = useState({
    fullName: p.full_name ?? "",
    phone: p.phone ?? "",
    markets: (p.markets ?? []).join(", "),
    buyerPct: String(Math.round(Number(p.buyer_percent_of_arv) * 100)),
    fee: String(p.min_fee ?? 10000),
    light: String(p.rehab_light ?? 25),
    medium: String(p.rehab_medium ?? 40),
    heavy: String(p.rehab_heavy ?? 60),
    homeState: p.home_state ?? "MI",
  });
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState<Device | null | undefined>(undefined);
  useEffect(() => {
    linkedPhone().then(setPhone).catch(() => setPhone(null));
  }, []);
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setMsg(null);
    const pct = num(f.buyerPct);
    const patch = {
      full_name: f.fullName.trim() || null,
      phone: f.phone.replace(/[^\d+]/g, "") || null,
      markets: f.markets.split(/[,\s]+/).filter((z) => /^\d{5}$/.test(z)),
      buyer_percent_of_arv: pct && pct > 1 && pct <= 100 ? pct / 100 : p.buyer_percent_of_arv,
      min_fee: num(f.fee) ?? p.min_fee,
      rehab_light: num(f.light) ?? p.rehab_light,
      rehab_medium: num(f.medium) ?? p.rehab_medium,
      rehab_heavy: num(f.heavy) ?? p.rehab_heavy,
      home_state: f.homeState.trim().toUpperCase().slice(0, 2) || p.home_state,
    };
    const { data, error } = await supabase.from("profiles").update(patch).eq("id", p.id).select("*").single();
    setBusy(false);
    if (error || !data) return setMsg("Couldn't save. Try again.");
    nav.setProfile(data as Profile);
    setMsg("Saved. New searches use these numbers.");
  }

  const field = (label: string, key: keyof typeof f, opts: { kb?: "number-pad" | "phone-pad"; hint?: string } = {}) => (
    <View style={{ gap: 4, flex: 1 }}>
      <Text style={ui.note}>{label}</Text>
      <TextInput style={ui.input} value={f[key]} onChangeText={(t) => setF({ ...f, [key]: t })} keyboardType={opts.kb} placeholderTextColor={C.muted} placeholder={opts.hint} />
    </View>
  );

  return (
    <View style={{ gap: 14 }}>
      {!nav.wide && (
        <Pressable onPress={() => nav.go({ tab: "home" })} hitSlop={10}>
          <Text style={{ color: C.gold, fontWeight: "700" }}>‹ Today</Text>
        </Pressable>
      )}
      <Text style={ui.h1}>{nav.wide ? "Settings" : "Me"}</Text>

      <View style={ui.card}>
        <Text style={ui.label}>YOUR BUY BOX</Text>
        <View style={ui.row}>
          {field("Buyers pay (% of fixed-up value)", "buyerPct", { kb: "number-pad" })}
          {field("Your fee ($)", "fee", { kb: "number-pad" })}
        </View>
        {field("Your ZIPs (Scout and buyer matching)", "markets", { hint: "48202, 48206" })}
      </View>

      <View style={ui.card}>
        <Text style={ui.label}>YOUR LOCAL REPAIR PRICES ($ PER SQ FT)</Text>
        <Text style={ui.note}>From your contractors' quotes. Every repair estimate uses these; houses built before 1950 add 15%.</Text>
        <View style={ui.row}>
          {field("Light", "light", { kb: "number-pad" })}
          {field("Medium", "medium", { kb: "number-pad" })}
          {field("Heavy", "heavy", { kb: "number-pad" })}
        </View>
      </View>

      <View style={ui.card}>
        <Text style={ui.label}>PHONE LINK</Text>
        {Platform.OS === "web" ? (
          <Text style={[ui.body, { color: phone ? C.green : C.ink }]}>
            {phone === undefined ? "Checking…" : phone ? `${phone.label ?? "Phone"} linked · ${ago(phone.last_seen)}` : "No phone linked yet."}
          </Text>
        ) : (
          <Text style={[ui.body, { color: C.green }]}>This phone is linked.</Text>
        )}
        <Text style={ui.note}>
          Sign in to A.R.E.S. on your phone and it links to this account automatically. Messages you send from the web dashboard pop up on your phone, edited and ready, and go out from your
          own number and email when you tap send.
        </Text>
      </View>

      <View style={ui.card}>
        <Text style={ui.label}>ACCOUNT</Text>
        {field("Name", "fullName")}
        {field("Phone", "phone", { kb: "phone-pad" })}
        {field("State your contracts follow", "homeState")}
      </View>

      {msg && <Text style={[ui.note, { color: msg.startsWith("Saved") ? C.green : C.red }]}>{msg}</Text>}
      <Pressable style={ui.button} onPress={save} disabled={busy} accessibilityRole="button">
        {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>SAVE</Text>}
      </Pressable>
      <Pressable style={ui.ghost} onPress={() => supabase.auth.signOut({ scope: "local" })} accessibilityRole="button">
        <Text style={ui.ghostText}>SIGN OUT</Text>
      </Pressable>
      <Text style={[ui.note, { textAlign: "center" }]}>Version {(process.env.EXPO_PUBLIC_BUILD ?? "dev").slice(0, 7)}</Text>
    </View>
  );
}
