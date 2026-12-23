import { useEffect, useState } from "react";
import { Feather } from "@expo/vector-icons";
import { PageHeader, Segmented } from "../PageHeader";
import type React from "react";
import { ActivityIndicator, Platform, Pressable, Switch, Text, TextInput, View, Linking, useWindowDimensions } from "react-native";
import { ago, linkedPhone, type Device } from "../phoneLink";
import { setScreenshotMode, useScreenshotMode } from "../privacy";
import { useNav } from "../nav";
import { signOutHere, supabase, type Profile } from "../supabase";
import { C, setTheme, ui, useTheme } from "../theme";
import TeamCard from "./TeamCard";
import GmailCard from "./GmailCard";
import { switchPatch, VERSION_ORDER, VERSIONS, type AppMode } from "@ares/engine/src/appMode";

const num = (s: string) => {
  const d = s.replace(/[^\d.]/g, "");
  return d ? Number(d) : null;
};

/** A small heading between Settings groups (simplification, Dec 18: Your desk, Tools, Connections, Account). */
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
const Act = ({ text, onPress }: { text: string; onPress: () => void }) =>
  // phones show the mockup's chevron; the words stay as the button's name
  useWindowDimensions().width < 600 ? (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={text} hitSlop={12} style={{ width: 36, height: 36, alignItems: "center", justifyContent: "center" }}>
      <Feather name="chevron-right" size={20} color={C.muted} />
    </Pressable>
  ) : (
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
  // switching version changes every screen and how offers are worked out, so it takes a second tap that says so
  const [next, setNext] = useState<AppMode | null>(null);
  const [switching, setSwitching] = useState(false);
  async function switchTo(m: AppMode) {
    setSwitching(true);
    const { data, error } = await supabase.from("profiles").update(switchPatch(p, m)).eq("id", p.id).select("*").single();
    if (error || !data) {
      setSwitching(false);
      return nav.toast("Couldn't switch. Check your connection and try again.");
    }
    // leads are re-checked against the new version's math; if that doesn't answer, the agents do it on their next run
    await supabase.functions.invoke("lookup", { body: { action: "box_rescore" } }).catch(() => null);
    nav.setProfile({ ...(data as Profile), team: p.team } as Profile);
    nav.touch();
    nav.toast(`You're on the ${VERSIONS[m].name} version.`);
    nav.go({ tab: VERSIONS[m].start });
  }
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

  {
    const small = !nav.wide;
    // the wide layout, to the redesign's mockup: the four groups down the left, one tile per group, a row per setting
    const group = [ui.card, { borderRadius: small ? 24 : 28, paddingVertical: small ? 6 : 12, paddingHorizontal: small ? 20 : 28, gap: 0 }];
    const h2 = { color: C.ink, fontSize: 20, fontWeight: "700" as const, paddingVertical: 14 };
    const groups = member ? (["Tools", "Connections", "Account"] as const) : (["Your desk", "Tools", "Connections", "Account"] as const);
    const pct = Math.round(Number(p.buyer_percent_of_arv || 0.7) * 100);
    return (
      <View style={{ gap: 24 }}>
        <PageHeader above="Settings" title="Settings" />
        <View style={small ? { gap: 14 } : { flexDirection: "row", gap: 20, alignItems: "flex-start" }}>
          <View accessibilityRole="tablist" style={{ width: 200, gap: 4, display: small ? "none" : "flex" }}>
            {groups.map((g) => (
              <Pressable key={g} onPress={() => setAt(g)} accessibilityRole="tab" accessibilityState={{ selected: at === g }} style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, justifyContent: "center", backgroundColor: at === g ? C.sunk : "transparent" }}>
                <Text style={{ color: at === g ? C.ink : C.muted, fontSize: 15, fontWeight: "600" }}>{g}</Text>
              </Pressable>
            ))}
          </View>
          <View style={small ? { gap: 14 } : { flex: 1, minWidth: 0, gap: 16 }}>
            {member && <TeamCard />}
            {!member && (
              <View style={[group, at === "Your desk" && { borderColor: C.heroLine }]}>
                <Text accessibilityRole="header" style={h2}>Your desk</Text>
                <Row title="Your version" about={`${nav.app.name}: ${nav.app.who} It decides which screens you see and how your offer is worked out.`}>
                  <Segmented options={VERSION_ORDER.map((m) => [m, VERSIONS[m].name] as const)} value={next ?? nav.app.mode} onChange={(m) => setNext(m === nav.app.mode ? null : m)} />
                  {next && (
                    <View style={{ backgroundColor: C.hero, borderColor: C.heroLine, borderWidth: 1, borderRadius: 14, padding: 16, gap: 12 }}>
                      <Text style={{ color: C.ink, fontSize: 14, lineHeight: 20 }}>
                        Switch to {VERSIONS[next].name}? Your screens change and new offers use that version's math{next === "wholesaler" ? ", with your assignment fee taken off" : next === "homebuyer" ? ", inside your budget" : ""}. {nav.app.mode === "homebuyer" ? "Homes" : "Deals"} you already have keep their numbers. Your plan and price don't change.
                      </Text>
                      <View style={[ui.row, { flexWrap: "wrap" }]}>
                        <Pressable style={[ui.button, { paddingVertical: 12, paddingHorizontal: 22 }]} onPress={() => switchTo(next)} disabled={switching} accessibilityRole="button">
                          {switching ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>Switch to {VERSIONS[next].name}</Text>}
                        </Pressable>
                        <Pressable style={[ui.ghost, { paddingVertical: 11 }]} onPress={() => setNext(null)} disabled={switching} accessibilityRole="button">
                          <Text style={ui.ghostText}>Keep {nav.app.name}</Text>
                        </Pressable>
                      </View>
                    </View>
                  )}
                </Row>
                <Row
                  title={p.mode === "homebuyer" ? "Your budget" : "Your buy box"}
                  about={`${p.markets.length ? `${p.markets.length} ${p.markets.length === 1 ? "ZIP" : "ZIPs"}` : "no ZIPs yet"}${p.mode === "homebuyer" ? "" : ` · max offer ${pct}% of fixed-up value`}`}
                  right={<Act text={p.mode === "homebuyer" ? "Edit your budget" : "Edit your buy box"} onPress={() => nav.go({ tab: "buybox" })} />}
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
                {nav.app.tools.bulk && <Row title="Bulk analyze" about="Value a whole list of addresses at once. Up to 500 on Acq.Desk Pro." right={<Act text="Open" onPress={() => nav.go({ tab: "bulk" })} />} />}
                {nav.app.tools.rentals && <Row title="My rentals" about="What your rentals are worth today, from county sales." right={<Act text="Open" onPress={() => nav.go({ tab: "rentals" })} />} />}
                <Row title="What Acq.Desk has learned" about="Your rules, decisions and real numbers. Edit or delete any of it." right={<Act text="See or edit" onPress={() => nav.go({ tab: "brain" })} />} />
              </View>
            )}

            <View style={[group, at === "Connections" && { borderColor: C.heroLine }]}>
              <Text accessibilityRole="header" style={h2}>Connections</Text>
              {nav.app.tools.messages && <Row title="Calls and texts" about="Your texting and calling setup lives under Messages." right={<Act text="Open Messages" onPress={() => nav.go({ tab: "messages" })} />} />}
              <Row
                title="Phone link"
                about={phone ? "Messages you approve on the computer go to this phone to send, from your own number and email." : "Sign in to Acq.Desk on your phone and it links to this account automatically."}
                right={
                  <View style={{ paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1, borderColor: phone ? C.green : C.line }}>
                    <Text style={{ color: phone ? C.green : C.muted, fontSize: 11, fontWeight: "700", letterSpacing: 0.6 }}>{phone === undefined ? "CHECKING" : phone ? "LINKED" : "NOT LINKED"}</Text>
                  </View>
                }
              />
              {!member && nav.app.tools.gmail && (
                <Row title="Gmail for buyer intros">
                  <GmailCard />
                </Row>
              )}
            </View>

            <View style={[group, at === "Account" && { borderColor: C.heroLine }]}>
              <Text accessibilityRole="header" style={h2}>Account</Text>
              {!member && <Row title="Plan and billing" about={nav.app.mode === "homebuyer" ? "Your plan, pausing and billing." : "Your plan, Founder seats, pausing and billing."} right={<Act text="Manage billing" onPress={() => nav.go({ tab: "billing" })} />} />}
              {!member && nav.app.tools.team && (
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
}
