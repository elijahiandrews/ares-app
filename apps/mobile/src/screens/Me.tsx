import { useEffect, useState } from "react";
import { PageHeader, Segmented } from "../PageHeader";
import type React from "react";
import { ActivityIndicator, Platform, Pressable, Switch, Text, TextInput, View, Linking } from "react-native";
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

/** One setting on the wide Settings screen: its name, a line about it, and its action on the right. */
const Row = ({ title, about, right, children }: { title: string; about?: React.ReactNode; right?: React.ReactNode; children?: React.ReactNode }) => (
  <View style={{ borderTopColor: C.line, borderTopWidth: 1, paddingVertical: 16, gap: 12 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={{ color: C.ink, fontSize: 15, fontWeight: "700" }}>{title}</Text>
        {about != null && <Text style={{ color: C.muted, fontSize: 14, lineHeight: 20 }}>{about}</Text>}
      </View>
      {right}
    </View>
    {children}
  </View>
);
const Act = ({ text, onPress }: { text: string; onPress: () => void }) => (
  <Pressable onPress={onPress} accessibilityRole="button" style={[ui.ghost, { paddingVertical: 11, paddingHorizontal: 20 }]}>
    <Text style={[ui.ghostText, { fontSize: 14 }]}>{text}</Text>
  </Pressable>
);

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
  const [at, setAt] = useState<string>("Your desk");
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
        <Text style={ui.label}>Account</Text>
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

  if (nav.wide) {
    // the wide layout, to the redesign's mockup: the four groups down the left, one tile per group, a row per setting
    const group = [ui.card, { borderRadius: 28, paddingVertical: 12, paddingHorizontal: 28, gap: 0 }];
    const h2 = { color: C.ink, fontSize: 20, fontWeight: "700" as const, paddingVertical: 14 };
    const groups = member ? (["Tools", "Connections", "Account"] as const) : (["Your desk", "Tools", "Connections", "Account"] as const);
    const pct = Math.round(Number(p.buyer_percent_of_arv || 0.7) * 100);
    return (
      <View style={{ gap: 24 }}>
        <PageHeader above="Settings" title="Settings" />
        <View style={{ flexDirection: "row", gap: 20, alignItems: "flex-start" }}>
          <View accessibilityRole="tablist" style={{ width: 200, gap: 4 }}>
            {groups.map((g) => (
              <Pressable key={g} onPress={() => setAt(g)} accessibilityRole="tab" accessibilityState={{ selected: at === g }} style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, justifyContent: "center", backgroundColor: at === g ? C.sunk : "transparent" }}>
                <Text style={{ color: at === g ? C.ink : C.muted, fontSize: 15, fontWeight: "600" }}>{g}</Text>
              </Pressable>
            ))}
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 16 }}>
            {member && <TeamCard />}
            {!member && (
              <View style={[group, at === "Your desk" && { borderColor: C.heroLine }]}>
                <Text accessibilityRole="header" style={h2}>Your desk</Text>
                <Row
                  title="Your buy box"
                  about={`${p.mode === "wholesaler" ? "Wholesaler" : p.mode === "homebuyer" ? "First-time homebuyer" : "Investor"} · ${p.markets.length ? `${p.markets.length} ${p.markets.length === 1 ? "ZIP" : "ZIPs"}` : "no ZIPs yet"}${p.mode === "homebuyer" ? "" : ` · max offer ${pct}% of fixed-up value`}`}
                  right={<Act text="Edit your buy box" onPress={() => nav.go({ tab: "buybox" })} />}
                />
                <Row title="Your local repair prices" about="Dollars per sq ft, from your contractors' quotes. Every repair estimate uses these. Houses built before 1950 add 15%.">
                  <View style={ui.row}>
                    {field("Light", "light", { kb: "number-pad" })}
                    {field("Medium", "medium", { kb: "number-pad" })}
                    {field("Full gut", "heavy", { kb: "number-pad" })}
                  </View>
                </Row>
                <Row title={hasPicks ? "Your title company and lender" : "Your account"} about={hasPicks ? "Closer names them in your closing checklist. Your team sees them too." : undefined}>
                  {hasPicks && (
                    <>
                      <View style={ui.row}>
                        {field("Title company or attorney", "titleCompany")}
                        {field("Their phone or email", "titleContact")}
                      </View>
                      <View style={ui.row}>
                        {field("Lender (leave blank if you pay cash)", "lender")}
                        {field("Their phone or email", "lenderContact")}
                      </View>
                    </>
                  )}
                  <View style={ui.row}>
                    {!hide && field("Your name", "fullName")}
                    {!hide && field("Your phone", "phone", { kb: "phone-pad" })}
                    {field("State your contracts follow", "homeState")}
                  </View>
                  {hide && <Text style={ui.note}>Name and phone are hidden while screenshot mode is on.</Text>}
                  {msg && <Text style={[ui.note, { color: msg.startsWith("Saved") ? C.green : C.red }]}>{msg}</Text>}
                  <Pressable style={[ui.button, { alignSelf: "flex-start", paddingHorizontal: 28 }]} onPress={save} disabled={busy} accessibilityRole="button">
                    {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>Save</Text>}
                  </Pressable>
                </Row>
              </View>
            )}

            {!member && (
              <View style={[group, at === "Tools" && { borderColor: C.heroLine }]}>
                <Text accessibilityRole="header" style={h2}>Tools</Text>
                <Row title="Bulk analyze" about="Value a whole list of addresses at once. Up to 500 on Acq.Desk Pro." right={<Act text="Open" onPress={() => nav.go({ tab: "bulk" })} />} />
                <Row title="My rentals" about="What your rentals are worth today, from county sales." right={<Act text="Open" onPress={() => nav.go({ tab: "rentals" })} />} />
                <Row title="What Acq.Desk has learned" about="Your rules, decisions and real numbers. Edit or delete any of it." right={<Act text="See or edit" onPress={() => nav.go({ tab: "brain" })} />} />
              </View>
            )}

            <View style={[group, at === "Connections" && { borderColor: C.heroLine }]}>
              <Text accessibilityRole="header" style={h2}>Connections</Text>
              <Row title="Calls and texts" about="Your texting and calling setup lives under Messages." right={<Act text="Open Messages" onPress={() => nav.go({ tab: "messages" })} />} />
              <Row
                title="Phone link"
                about={phone ? "Messages you approve on the computer go to this phone to send, from your own number and email." : "Sign in to Acq.Desk on your phone and it links to this account automatically."}
                right={
                  <View style={{ paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1, borderColor: phone ? C.green : C.line }}>
                    <Text style={{ color: phone ? C.green : C.muted, fontSize: 11, fontWeight: "700", letterSpacing: 0.6 }}>{phone === undefined ? "CHECKING" : phone ? "LINKED" : "NOT LINKED"}</Text>
                  </View>
                }
              />
              {!member && (
                <Row title="Gmail for buyer intros">
                  <GmailCard />
                </Row>
              )}
            </View>

            <View style={[group, at === "Account" && { borderColor: C.heroLine }]}>
              <Text accessibilityRole="header" style={h2}>Account</Text>
              {!member && <Row title="Plan and billing" about="Your plan, Founder seats, pausing and billing." right={<Act text="Manage billing" onPress={() => nav.go({ tab: "billing" })} />} />}
              {!member && (
                <Row title="Team">
                  <TeamCard />
                </Row>
              )}
              <Row
                title="Appearance"
                about="Light is the default. The button in the top bar switches it too. Kept on this device."
                right={<Segmented options={[["light", "Light"], ["dark", "Dark"]] as const} value={dark ? "dark" : "light"} onChange={(m) => setTheme(m)} />}
              />
              <Row
                title="Screenshot mode"
                about="Hides owner names, mailing addresses and your name and phone on this device, so you can show or record the app."
                right={<Switch value={hide} onValueChange={(v) => setScreenshotMode(v)} trackColor={{ true: C.gold, false: C.line }} accessibilityLabel="Screenshot mode" />}
              />
              <Row title="The homepage" about="acqdesk.app, as visitors see it." right={<Act text="View the homepage" onPress={() => (Platform.OS === "web" ? (window.location.href = "/?home") : Linking.openURL("https://acqdesk.app/?home"))} />} />
              <Row title="Sign out" about={hide ? undefined : p.email ?? undefined} right={<Act text="Sign out" onPress={() => signOutHere()} />} />
            </View>
            <Text style={ui.note}>Version {(process.env.EXPO_PUBLIC_BUILD ?? "dev").slice(0, 7)}</Text>
          </View>
        </View>
      </View>
    );
  }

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
          <Text style={ui.label}>Your buy box</Text>
          <Text style={ui.body}>
            {p.mode === "homebuyer" ? "First-time homebuyer" : p.mode === "wholesaler" ? "Wholesaler" : "Investor"} · {(p.markets ?? []).join(", ") || "no ZIPs yet"}
          </Text>
          <Text style={[ui.note, { color: C.gold }]}>Edit what your agents look for →</Text>
        </View>
      </Pressable>

      <View style={ui.card}>
        <Text style={ui.label}>Your local repair prices ($ per sq ft)</Text>
        <Text style={ui.note}>From your contractors' quotes. Every repair estimate uses these; houses built before 1950 add 15%.</Text>
        <View style={ui.row}>
          {field("Light", "light", { kb: "number-pad" })}
          {field("Medium", "medium", { kb: "number-pad" })}
          {field("Heavy", "heavy", { kb: "number-pad" })}
        </View>
      </View>

      {hasPicks && <View style={ui.card}>
        <Text style={ui.label}>Your title company and lender</Text>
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
          <Text style={ui.label}>What Acq.Desk has learned</Text>
          <Text style={[ui.note, { color: C.gold }]}>Your rules, decisions and real numbers. Edit or delete any of it →</Text>
        </View>
      </Pressable>

      <Pressable style={[ui.card, ui.between]} onPress={() => nav.go({ tab: "bulk" })} accessibilityRole="button">
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={ui.label}>Bulk analyze</Text>
          <Text style={[ui.note, { color: C.gold }]}>Value a whole list of addresses at once →</Text>
        </View>
      </Pressable>

      <Pressable style={[ui.card, ui.between]} onPress={() => nav.go({ tab: "rentals" })} accessibilityRole="button">
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={ui.label}>My rentals</Text>
          <Text style={[ui.note, { color: C.gold }]}>What your rentals are worth today, from county sales →</Text>
        </View>
      </Pressable>
      </>)}

      <Group title="Connections" />
      {!member && <GmailCard />}

      <View style={ui.card}>
        <Text style={ui.label}>Phone link</Text>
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
          <Text style={ui.label}>Plan & billing</Text>
          <Text style={[ui.note, { color: C.gold }]}>See your plan, Founder seats and billing →</Text>
        </View>
      </Pressable>
      </>)}

      <Pressable style={[ui.card, ui.between]} onPress={() => setTheme(dark ? "light" : "dark")} accessibilityRole="switch" accessibilityState={{ checked: dark }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={ui.label}>Dark mode</Text>
          <Text style={ui.note}>Light is the standard look. Dark is easier on the eyes at night. Kept on this device.</Text>
        </View>
        <Text style={{ color: dark ? C.green : C.muted, fontWeight: "800" }}>{dark ? "ON" : "OFF"}</Text>
      </Pressable>

      <Pressable style={[ui.card, ui.between]} onPress={() => setScreenshotMode(!hide)} accessibilityRole="switch" accessibilityState={{ checked: hide }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={ui.label}>Screenshot mode</Text>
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
        {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>Save</Text>}
      </Pressable>
      </>)}
      <View style={nav.wide ? { flexDirection: "row", gap: 10, alignItems: "center", flexWrap: "wrap" } : { gap: 14 }}>
      <Pressable
        style={ui.ghost}
        onPress={() => (Platform.OS === "web" ? (window.location.href = "/?home") : Linking.openURL("https://acqdesk.app/?home"))}
        accessibilityRole="link"
      >
        <Text style={ui.ghostText}>View the homepage</Text>
      </Pressable>
      <Pressable style={ui.ghost} onPress={() => signOutHere()} accessibilityRole="button">
        <Text style={ui.ghostText}>Sign out</Text>
      </Pressable>
      </View>
      <Text style={[ui.note, { textAlign: nav.wide ? "left" : "center" }]}>Version {(process.env.EXPO_PUBLIC_BUILD ?? "dev").slice(0, 7)}</Text>
    </View>
  );
}
