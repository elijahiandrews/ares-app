import { useEffect, useState } from "react";
import { PageHeader } from "../PageHeader";
import { ActivityIndicator, Platform, Pressable, Text, TextInput, View, Linking } from "react-native";
import { ago, linkedPhone, type Device } from "../phoneLink";
import { setScreenshotMode, useScreenshotMode } from "../privacy";
import { useNav } from "../nav";
import { signOutHere, supabase, type Profile } from "../supabase";
import { C, setTheme, ui, useTheme } from "../theme";
import TeamCard from "./TeamCard";
import GmailCard from "./GmailCard";

const num = (s: string) => {
  const d = s.replace(/[^\d.]/g, "");
  return d ? Number(d) : null;
};

/** A small heading between Settings groups (simplification, Dec 18: Your desk, Tools, Connections, Account). */
function Group({ title }: { title: string }) {
  return <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 20, fontWeight: "800", letterSpacing: -0.4, marginTop: 6 }}>{title}</Text>;
}

/** Local repair prices, phone link and account. The buy box has its own screen (BuyBox). */
export default function Me() {
  const hide = useScreenshotMode();
  const dark = useTheme() === "dark";
  const nav = useNav();
  const p = nav.profile;
  const [f, setF] = useState({
    fullName: p.full_name ?? "",
    phone: p.phone ?? "",
    light: String(p.rehab_light ?? 25),
    medium: String(p.rehab_medium ?? 40),
    heavy: String(p.rehab_heavy ?? 60),
    homeState: p.home_state ?? "MI",
    titleCompany: p.title_company ?? "",
    titleContact: p.title_contact ?? "",
    lender: p.lender ?? "",
    lenderContact: p.lender_contact ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState<Device | null | undefined>(undefined);
  useEffect(() => {
    linkedPhone().then(setPhone).catch(() => setPhone(null));
  }, []);
  const [msg, setMsg] = useState<string | null>(null);
  // a teammate works inside the owner's desk: the owner keeps the buy box, settings and billing
  const member = p.team?.role === "member";
  // migration 0051 adds these columns; until it's applied the card stays hidden and save() leaves them out
  const hasPicks = "title_company" in p;

  async function save() {
    setBusy(true);
    setMsg(null);
    const patch = {
      full_name: f.fullName.trim() || null,
      phone: f.phone.replace(/[^\d+]/g, "") || null,
      rehab_light: num(f.light) ?? p.rehab_light,
      rehab_medium: num(f.medium) ?? p.rehab_medium,
      rehab_heavy: num(f.heavy) ?? p.rehab_heavy,
      home_state: f.homeState.trim().toUpperCase().slice(0, 2) || p.home_state,
      ...(hasPicks
        ? {
            title_company: f.titleCompany.trim() || null,
            title_contact: f.titleContact.trim() || null,
            lender: f.lender.trim() || null,
            lender_contact: f.lenderContact.trim() || null,
          }
        : {}),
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
      <TextInput accessibilityLabel={label} style={ui.input} value={f[key]} onChangeText={(t) => setF({ ...f, [key]: t })} keyboardType={opts.kb} placeholderTextColor={C.muted} placeholder={opts.hint} />
    </View>
  );

  const accountCard = member ? null : (
      <View style={ui.card}>
        <Text style={ui.label}>ACCOUNT</Text>
        {hide ? (
          <Text style={ui.note}>Name and phone are hidden while screenshot mode is on.</Text>
        ) : (
          <>
            {field("Name", "fullName")}
            {field("Phone", "phone", { kb: "phone-pad" })}
          </>
        )}
        {field("State your contracts follow", "homeState")}
      </View>
  );

  return (
    <View style={{ gap: 14 }}>
      {!nav.wide && (
        <Pressable accessibilityRole="button" onPress={() => nav.go({ tab: "home" })} hitSlop={10}>
          <Text style={{ color: C.gold, fontWeight: "700" }}>‹ Today</Text>
        </Pressable>
      )}
      {nav.wide ? (
        <PageHeader above="Settings" title="Your desk, your way." sub={member ? "You're on a team desk. The owner keeps the buy box, prices and billing." : "Repair prices, the people you close with, your connections and your account."} />
      ) : (
        <Text accessibilityRole="header" style={ui.h1}>Settings</Text>
      )}

      <View style={nav.wide ? { flexDirection: "row", gap: 20, alignItems: "flex-start" } : { gap: 14 }}>
      <View style={nav.wide ? { flex: 1, minWidth: 0, gap: 14 } : { gap: 14 }}>
      {member && <TeamCard />}

      {!member && (<>
      <Group title="Your desk" />
      <Pressable style={[ui.card, ui.between]} onPress={() => nav.go({ tab: "buybox" })} accessibilityRole="button">
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={ui.label}>YOUR BUY BOX</Text>
          <Text style={ui.body}>
            {p.mode === "homebuyer" ? "First-time homebuyer" : p.mode === "wholesaler" ? "Wholesaler" : "Investor"} · {(p.markets ?? []).join(", ") || "no ZIPs yet"}
          </Text>
          <Text style={[ui.note, { color: C.gold }]}>Edit what your agents look for →</Text>
        </View>
      </Pressable>

      <View style={ui.card}>
        <Text style={ui.label}>YOUR LOCAL REPAIR PRICES ($ PER SQ FT)</Text>
        <Text style={ui.note}>From your contractors' quotes. Every repair estimate uses these; houses built before 1950 add 15%.</Text>
        <View style={ui.row}>
          {field("Light", "light", { kb: "number-pad" })}
          {field("Medium", "medium", { kb: "number-pad" })}
          {field("Heavy", "heavy", { kb: "number-pad" })}
        </View>
      </View>

      {hasPicks && <View style={ui.card}>
        <Text style={ui.label}>YOUR TITLE COMPANY AND LENDER</Text>
        <Text style={ui.note}>Closer names them in every closing checklist, so each step says exactly who to send it to. Your team sees them too.</Text>
        <View style={ui.row}>
          {field("Title company or attorney", "titleCompany")}
          {field("Phone or email", "titleContact")}
        </View>
        <View style={ui.row}>
          {field("Lender (leave blank if you pay cash)", "lender")}
          {field("Phone or email", "lenderContact")}
        </View>
      </View>}

      <TeamCard />
      </>)}
      {nav.wide && accountCard}
      </View>
      <View style={nav.wide ? { flex: 1, minWidth: 0, gap: 14 } : { gap: 14 }}>

      {!member && (<>
      <Group title="Tools" />
      <Pressable style={[ui.card, ui.between]} onPress={() => nav.go({ tab: "brain" })} accessibilityRole="button">
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={ui.label}>WHAT ACQ.DESK HAS LEARNED</Text>
          <Text style={[ui.note, { color: C.gold }]}>Your rules, decisions and real numbers. Edit or delete any of it →</Text>
        </View>
      </Pressable>

      <Pressable style={[ui.card, ui.between]} onPress={() => nav.go({ tab: "bulk" })} accessibilityRole="button">
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={ui.label}>BULK ANALYZE</Text>
          <Text style={[ui.note, { color: C.gold }]}>Value a whole list of addresses at once →</Text>
        </View>
      </Pressable>

      <Pressable style={[ui.card, ui.between]} onPress={() => nav.go({ tab: "rentals" })} accessibilityRole="button">
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={ui.label}>MY RENTALS</Text>
          <Text style={[ui.note, { color: C.gold }]}>What your rentals are worth today, from county sales →</Text>
        </View>
      </Pressable>
      </>)}

      <Group title="Connections" />
      {!member && <GmailCard />}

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
          Sign in to Acq.Desk on your phone and it links to this account automatically. Messages you send from the web dashboard pop up on your phone, edited and ready, and go out from your
          own number and email when you tap send.
        </Text>
      </View>

      <Group title="Account" />
      {!member && (<>
      <Pressable style={[ui.card, ui.between]} onPress={() => nav.go({ tab: "billing" })} accessibilityRole="button">
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={ui.label}>PLAN & BILLING</Text>
          <Text style={[ui.note, { color: C.gold }]}>See your plan, Founder seats and billing →</Text>
        </View>
      </Pressable>
      </>)}

      <Pressable style={[ui.card, ui.between]} onPress={() => setTheme(dark ? "light" : "dark")} accessibilityRole="switch" accessibilityState={{ checked: dark }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={ui.label}>DARK MODE</Text>
          <Text style={ui.note}>Light is the standard look. Dark is easier on the eyes at night. Kept on this device.</Text>
        </View>
        <Text style={{ color: dark ? C.green : C.muted, fontWeight: "800" }}>{dark ? "ON" : "OFF"}</Text>
      </Pressable>

      <Pressable style={[ui.card, ui.between]} onPress={() => setScreenshotMode(!hide)} accessibilityRole="switch" accessibilityState={{ checked: hide }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={ui.label}>SCREENSHOT MODE</Text>
          <Text style={ui.note}>Hides owner names, mailing addresses and your name and phone on this device, so you can show or record the app.</Text>
        </View>
        <Text style={{ color: hide ? C.green : C.muted, fontWeight: "800" }}>{hide ? "ON" : "OFF"}</Text>
      </Pressable>

      {!nav.wide && accountCard}
      </View>
      </View>

      {!member && (<>
      {msg && <Text style={[ui.note, { color: msg.startsWith("Saved") ? C.green : C.red }]}>{msg}</Text>}
      <Pressable style={[ui.button, nav.wide && { alignSelf: "flex-start", minWidth: 260 }]} onPress={save} disabled={busy} accessibilityRole="button">
        {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>SAVE</Text>}
      </Pressable>
      </>)}
      <View style={nav.wide ? { flexDirection: "row", gap: 10, alignItems: "center", flexWrap: "wrap" } : { gap: 14 }}>
      <Pressable
        style={ui.ghost}
        onPress={() => (Platform.OS === "web" ? (window.location.href = "/?home") : Linking.openURL("https://acqdesk.app/?home"))}
        accessibilityRole="link"
      >
        <Text style={ui.ghostText}>VIEW THE HOMEPAGE</Text>
      </Pressable>
      <Pressable style={ui.ghost} onPress={() => signOutHere()} accessibilityRole="button">
        <Text style={ui.ghostText}>SIGN OUT</Text>
      </Pressable>
      </View>
      <Text style={[ui.note, { textAlign: nav.wide ? "left" : "center" }]}>Version {(process.env.EXPO_PUBLIC_BUILD ?? "dev").slice(0, 7)}</Text>
    </View>
  );
}
