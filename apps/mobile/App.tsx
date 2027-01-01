import Wordmark from "./src/Wordmark";
import { useEffect, useMemo, useRef, useState } from "react";
import { StatusBar } from "expo-status-bar";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, SafeAreaView, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import type { Session } from "@supabase/supabase-js";
import { isLeaving, joinTeam, signOutHere, supabase, type Profile } from "./src/supabase";
import Reauth from "./src/screens/Reauth";
import NewPassword from "./src/screens/NewPassword";
import Guard from "./src/screens/Guard";
import { C, NIGHT, loadSavedTheme, setTheme, ui, useTheme } from "./src/theme";
import { isSiteTab, NavContext, type Nav, type Route, type SiteTab, type Tab } from "./src/nav";
import { Segmented } from "./src/PageHeader";
import Auth from "./src/screens/Auth";
import { useNav } from "./src/nav";
import SiteFrame from "./src/screens/SiteFrame";
import { SAMPLE_NOTE, isSampleUser, onSampleBlocked, sampleOn, sampleProfile, sampleSession, setSample, setSampleMode } from "./src/sample/backend";
import ChooseVersion from "./src/screens/ChooseVersion";
import VersionSwitch from "./src/screens/VersionSwitch";
import LogoMark from "./src/LogoMark";
import { saveChoice, savedChoice } from "./src/version";
import { versionOf, type AppMode, type AppTab } from "@ares/engine/src/appMode";
import Onboarding from "./src/screens/Onboarding";
import FirstDeal from "./src/screens/FirstDeal";
import Search from "./src/screens/Search";
import Command from "./src/screens/web/Command";
import TopBar, { type TopTab } from "./src/screens/web/TopBar";
import NewBuildBanner from "./src/screens/NewBuildBanner";
import ViewOnlyBanner from "./src/screens/ViewOnlyBanner";
import AgentsOffBanner from "./src/screens/AgentsOffBanner";
import { useAgentsOff } from "./src/billing";
import Today from "./src/screens/phone/Today";
import Leads from "./src/screens/Leads";
import Deals from "./src/screens/Deals";
import DealScreen from "./src/screens/DealScreen";
import Network from "./src/screens/Network";
import Me from "./src/screens/Me";
import BuyBox from "./src/screens/BuyBox";
import Rentals from "./src/screens/Rentals";
import Bulk from "./src/screens/Bulk";
import Billing, { captureBillingReturn } from "./src/screens/Billing";
import Composer, { type ComposeRequest } from "./src/screens/Composer";
import PhoneInbox from "./src/screens/PhoneInbox";
import DealPage from "./src/screens/DealPage";
import Messages from "./src/screens/Messages";
import Brain from "./src/screens/Brain";
import { heartbeat } from "./src/phoneLink";
import { countAppOpen } from "./src/usage";
import { deskPlan } from "./src/bulk";
import { askedForPricing, screenLeft, useTabAddress } from "./src/tabAddress";
import { extraTabs } from "@ares/engine";
import { setupLanding } from "@ares/engine/src/setup";
import type { Outcome } from "./src/compose";

// The tabs, their order and their names are each version's own (Homebuyer, Investor, Wholesaler; Elijah, Dec 23): see
// packages/engine/src/appMode.ts. Web shows them in the top bar, phones in the bottom bar. Settings is a round button.
type TabDef = { key: Tab; label: string; icon: keyof typeof Feather.glyphMap };
const TAB_ICON: Record<AppTab, keyof typeof Feather.glyphMap> = {
  site: "home", home: "grid", search: "search", deals: "layers", leads: "radio", messages: "message-square", buyers: "users",
  buybox: "crosshair", bulk: "list", rentals: "key", pricing: "tag", learn: "book-open",
};

/**
 * Web at phone width: the cookie choice (apps/site/analytics.js, pinned to the bottom of the page) sits above the
 * tab bar instead of over it. 0 puts it back where the site has it (wide screens, sign-in).
 */
function liftCookieChoice(bar: number) {
  if (Platform.OS !== "web" || typeof document === "undefined") return;
  let css = document.getElementById("acq-ck-lift");
  if (!css) {
    css = document.createElement("style");
    css.id = "acq-ck-lift";
    document.head.appendChild(css);
  }
  css.textContent = bar ? `body .acq-ck{bottom:${Math.ceil(bar) + 8}px;max-height:calc(100vh - ${Math.ceil(bar) + 24}px)}` : "";
}

/** The sample desk's one standing line: what this is, and the way to a real one. */
function SampleBanner() {
  const nav = useNav();
  const name = versionOf(nav.profile.mode).name;
  return (
    <View accessibilityRole="alert" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", columnGap: 14, rowGap: 6, paddingVertical: 9, paddingHorizontal: 16, backgroundColor: C.hero, borderBottomColor: C.heroLine, borderBottomWidth: 1 }}>
      <Text style={{ color: C.ink, fontSize: 13, fontWeight: "600", textAlign: "center" }}>
        {nav.wide ? `Sample ${name} desk: every house, owner and number here is made up, and every search shows the same sample house.` : `Sample ${name} desk: all made up.`}
      </Text>
      <Pressable onPress={() => nav.go({ tab: "site", hash: "waitlist" })} accessibilityRole="link">
        <Text style={{ color: C.gold, fontSize: 13, fontWeight: "700" }}>Start your own, free →</Text>
      </Pressable>
    </View>
  );
}

// A buyer or title company opening a deal link (?d=<share id>) sees the public deal page, no sign-in.
function publicShareId(): string | null {
  if (Platform.OS !== "web" || typeof window === "undefined") return null;
  const d = new URLSearchParams(window.location.search).get("d") ?? "";
  return /^[a-f0-9]{10}$/.test(d) ? d : null;
}

export default function App() {
  const shareId = publicShareId();
  if (shareId)
    return (
      <SafeAreaView style={ui.screen}>
        <StatusBar style="dark" />
        <DealPage shareId={shareId} />
      </SafeAreaView>
    );
  return <Main />;
}

// A password-reset link opened this page: Supabase's link puts type=recovery in the hash; /confirm sends ?reset=1.
// Read it now, before the auth client consumes the hash.
const OPENED_FROM_RESET_LINK =
  Platform.OS === "web" &&
  typeof window !== "undefined" &&
  (/[#&]type=recovery\b/.test(window.location.hash) || new URLSearchParams(window.location.search).get("reset") === "1");

// A link that asks for the sign-in screen (the homepage's Log in, old /app links to sign-in emails): ?login or ?signup.
const WANTS_SIGN_IN =
  OPENED_FROM_RESET_LINK ||
  (Platform.OS === "web" && typeof window !== "undefined" && /[?&](login|signup|signin)\b/.test(window.location.search));
// /app was the app's address until Dec 22, 2026; old links still open it, and the address bar is put right.
if (Platform.OS === "web" && typeof window !== "undefined" && /^\/app(\/|$)/.test(window.location.pathname)) {
  window.history.replaceState(null, "", "/" + window.location.search + window.location.hash);
}

function Main() {
  const theme = useTheme(); // redraws everything below when the theme changes
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  // the session ended without the user signing out (another device, server): keep their screen, ask to sign in again
  const [reauth, setReauth] = useState<{ email: string } | null>(null);
  const [resetting, setResetting] = useState(OPENED_FROM_RESET_LINK);
  const profileRef = useRef<Profile | null | undefined>(undefined);
  profileRef.current = profile;
  const signedInRef = useRef<string | null>(null);
  // Web, signed out: acqdesk.app opens on the sample desk (the real screens on made-up data), not a sign-in wall.
  // "door" is what such a visitor sees: the sample desk, or the sign-in screen once they ask for it.
  const [door, setDoor] = useState<"sample" | "signin">(WANTS_SIGN_IN ? "signin" : "sample");
  // The first thing a visitor picks: Homebuyer, Investor or Wholesaler (Elijah, Dec 23). Kept in this browser; from then
  // on they only see that version. An account's own mode always wins over it.
  const [choice, setChoice] = useState<AppMode | null>(savedChoice);
  if (choice) setSampleMode(choice);
  const pickVersion = (m: AppMode) => {
    saveChoice(m);
    setSampleMode(m);
    setChoice(m);
    justChose = true;
    // already on the sample desk: swap in the other version's
    if (sampleOn() && profileRef.current) setProfile({ ...sampleProfile() } as Profile);
  };
  const startSample = async () => {
    setSample(true);
    const { error } = await supabase.auth.setSession(sampleSession());
    if (error) {
      setSample(false);
      setDoor("signin");
    }
  };
  const openSignIn = async () => {
    setDoor("signin");
    signedInRef.current = null;
    setProfile(null);
    await signOutHere(); // the sample session only; answered in the browser, nothing is sent
    setSample(false);
    setSession(null);
  };

  useEffect(() => {
    loadSavedTheme();
    supabase.auth.getSession().then(({ data }) => {
      // a sample session left in this browser from an earlier visit: keep answering it from sample data
      if (isSampleUser(data.session?.user.id)) {
        if (WANTS_SIGN_IN) return void openSignIn();
        setSample(true);
      }
      setSession(data.session);
    });
    if (OPENED_FROM_RESET_LINK && new URLSearchParams(window.location.search).has("reset")) {
      window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    }
    const { data: sub } = supabase.auth.onAuthStateChange((e, s) => {
      if (e === "PASSWORD_RECOVERY") setResetting(true);
      if (!s && !isLeaving() && profileRef.current?.onboarded_at) {
        setReauth({ email: profileRef.current.email ?? "" });
        return; // stay on the current screen
      }
      if (s) setReauth(null);
      if (s && !isSampleUser(s.user.id)) setSample(false);
      setSession(s);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) {
      setProfile(session === null ? null : undefined);
      return;
    }
    if (profileRef.current && signedInRef.current === session.user.id) return; // same person signed back in: keep everything
    signedInRef.current = session.user.id;
    setProfile(undefined);
    let tries = 0;
    const load = async () => {
      // a teammate (Desk Pro seats) works inside the owner's desk: load the owner's profile
      const team = await joinTeam();
      const id = team?.role === "member" ? team.owner_id : session.user.id;
      const { data, error } = await supabase.from("profiles").select("*").eq("id", id).maybeSingle();
      if (error) {
        // a bad connection must never look like a new account: keep trying instead of showing onboarding
        setLoadError("Reconnecting…");
        if (tries++ < 20) setTimeout(load, 1500 * Math.min(tries, 5));
        return;
      }
      setLoadError(null);
      setProfile(data ? ({ ...(data as Profile), team: team ?? undefined } as Profile) : null);
    };
    load();
  }, [session?.user.id]);

  const sampleDoor = Platform.OS === "web" && door === "sample" && !resetting;
  useEffect(() => {
    if (session === null && sampleDoor && choice) startSample();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, sampleDoor, choice]);
  const visitor = session === null || isSampleUser(session?.user.id);

  let body;
  if (sampleDoor && visitor && !choice) {
    body = <ChooseVersion onPick={pickVersion} onSignIn={openSignIn} />;
  } else if (session === undefined || (session && profile === undefined) || (!session && sampleDoor)) {
    body = <Centered><ActivityIndicator color={C.gold} /></Centered>;
  } else if (!session) {
    cameForDesk = true; // whoever leaves the sign-in screen, signed in or back to the sample desk, wants the desk
    body = <Auth onSample={Platform.OS === "web" ? () => setDoor("sample") : undefined} />;
  } else if (!profile?.onboarded_at) {
    body = <Plain><Onboarding chosen={choice} userId={session.user.id} email={session.user.email ?? ""} onDone={(p) => { justOnboarded = true; setProfile(p); }} /></Plain>;
  } else {
    // a visitor who switches version gets a fresh desk, not the last one with other tabs
    body = <Shell key={visitor ? choice : "account"} profile={profile} setProfile={setProfile} onSignIn={openSignIn} onSwitch={pickVersion} />;
  }
  if (reauth && profile?.onboarded_at) body = <Shell key="account" profile={profile} setProfile={setProfile} onSignIn={openSignIn} onSwitch={pickVersion} />;

  return (
    <SafeAreaView style={ui.screen}>
      <StatusBar style={theme === "dark" ? "light" : "dark"} />
      {loadError && <Text style={[ui.note, { padding: 12, color: C.gold }]}>{loadError}</Text>}
      {body}
      {resetting && session && !reauth && <NewPassword onDone={() => setResetting(false)} />}
      {reauth && (
        <Reauth
          email={reauth.email}
          onDone={() => setReauth(null)}
          onSwitch={async () => {
            setReauth(null);
            setProfile(null);
            await signOutHere();
            setSession(null);
          }}
        />
      )}
    </SafeAreaView>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>{children}</View>;
}

function Plain({ children }: { children: React.ReactNode }) {
  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={[ui.wrap, { maxWidth: 560, width: "100%", alignSelf: "center" }]} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** `?analyze` (or `?analyze=<address>`) on /app: open Analyze once signed in, then drop it from the address bar. */
function captureAnalyzeLink(): string | null {
  if (Platform.OS !== "web" || typeof window === "undefined") return null;
  const q = new URLSearchParams(window.location.search);
  if (!q.has("analyze")) return null;
  const address = (q.get("analyze") ?? "").trim().slice(0, 120);
  q.delete("analyze");
  const rest = q.toString();
  window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : "") + window.location.hash);
  return address;
}

/** Whether this desk uses Bulk analyze (its plan has bulk rows) and My rentals (it has a rental). Rechecked on tab changes. */
function useExtraTabs(userId: string, tab: Tab) {
  const [bulkRows, setBulkRows] = useState<number | null>(null);
  const [rentals, setRentals] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    deskPlan().then((p) => live && setBulkRows(p?.bulk_rows ?? 0)).catch(() => {});
    supabase
      .from("user_rentals")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .then(({ count }) => live && setRentals(count ?? 0));
    return () => {
      live = false;
    };
  }, [userId, tab]);
  return extraTabs({ bulkRows, rentals });
}

/** Signed in and onboarded: tabs at the bottom on phones, the top bar on wide screens (the dashboard). */
// Setup ends on one real deal (Elijah, Dec 22): right after the buy box step the agents run and FirstDeal opens
// the best deal they find, or says plainly what works in that market.
let justOnboarded = false;
// picked a version a moment ago: show that version, not the homepage
let justChose = false;
// ?desk in the address (the homepage's "My desk", the confirm page), or back from Google / an email link with a session
let cameForDesk =
  Platform.OS === "web" &&
  typeof window !== "undefined" &&
  (/[?&]desk\b/.test(window.location.search) || /[#&]access_token=/.test(window.location.hash));
// ?desk=billing: a site page's link to one screen ("See your plan" on /pricing, the steps on /learn); others open the first screen
const DESK_SCREENS: readonly Tab[] = ["home", "deals", "buybox", "billing"];
let deskScreen: Tab | null = null;
if (Platform.OS === "web" && typeof window !== "undefined" && /[?&]desk\b/.test(window.location.search)) {
  // taken once: a later reload opens on Home like any other
  const q = new URLSearchParams(window.location.search);
  deskScreen = DESK_SCREENS.find((t) => t === q.get("desk")) ?? null;
  q.delete("desk");
  const rest = q.toString();
  window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : "") + window.location.hash);
}

function Shell({ profile, setProfile, onSignIn, onSwitch }: { profile: Profile; setProfile: (p: Profile) => void; onSignIn: () => void; onSwitch: (m: AppMode) => void }) {
  const app = versionOf(profile.mode); // which app this is: its tabs, names and screens
  const sample = sampleOn();
  const deskKey = `${profile.id}:${app.mode}`; // whose history entries these are (src/tabAddress.ts)
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  useEffect(() => {
    if (wide) liftCookieChoice(0);
    return () => liftCookieChoice(0);
  }, [wide]);
  const theme = useTheme(); // the shell holds the route, so it redraws in place: nothing typed on a screen is lost
  // back from Stripe Checkout (?billing=success|cancel): open Plan & billing.
  // From the homepage's "Type an address and get the deal" link (?analyze, optionally =<address>): open Analyze.
  const [route, setRoute] = useState<Route>(() => {
    if (captureBillingReturn()) return { tab: "billing" };
    // back from Google (?gmail=connected|cancelled|...): Settings, where the Gmail card reads and clears it
    if (Platform.OS === "web" && typeof window !== "undefined" && /[?&]gmail=/.test(window.location.search)) return { tab: "me" };
    const analyze = captureAnalyzeLink();
    if (analyze !== null) return analyze ? { tab: "search", address: analyze } : { tab: "search" };
    if (askedForPricing()) return { tab: "pricing" }; // acqdesk.app/pricing reloaded from the tab
    const back = screenLeft(deskKey);
    if (back) return back; // the browser's Back, from a page outside the app
    // homebuyers start on one address; everyone else on the agents' first run (engine setupLanding)
    if (justOnboarded) return setupLanding(profile.mode) === "analyze" ? { tab: "search" } : { tab: "first" };
    // Web: opening or reloading acqdesk.app lands on the Home tab (Elijah, Dec 22). Someone who just used the
    // sign-in screen, or followed a link that asks for the desk (?desk), goes straight to Command.
    if (Platform.OS === "web" && !cameForDesk && !justChose) return { tab: app.reload };
    // the sample desk has no plan behind it
    if (deskScreen && !(deskScreen === "billing" && sample)) return { tab: deskScreen };
    return { tab: app.start };
  });
  useTabAddress(route, setRoute, deskKey, app.start);
  const siteVisit = useRef(0);
  const lastRoute = useRef(route);

  const extras = useExtraTabs(profile.id, route.tab);
  const [version, setVersion] = useState(0);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const agentsOff = useAgentsOff(profile, route.tab === "billing");
  const [composeReq, setComposeReq] = useState<ComposeRequest | null>(null);
  const resolver = useRef<((o: Outcome) => void) | null>(null);
  const compose = (r: ComposeRequest) =>
    new Promise<Outcome>((resolve) => {
      resolver.current?.({ ok: false, status: "cancelled" });
      resolver.current = resolve;
      setComposeReq(r);
    });
  const composed = (o: Outcome) => {
    setComposeReq(null);
    resolver.current?.(o);
    resolver.current = null;
  };
  useEffect(() => {
    justOnboarded = false;
    cameForDesk = false;
    deskScreen = null;
    justChose = false;
    // web: mark this browser as active so the phone link knows the user is around
    if (Platform.OS === "web") heartbeat();
    // monthly users, counted per device the way Zillow counts (Scale Plan 10M)
    countAppOpen();
  }, []);
  // the sample desk: say once, plainly, when a tap would have saved or sent something on a real desk
  useEffect(() => {
    if (!sample) return;
    onSampleBlocked(() => setToastMsg(`${SAMPLE_NOTE} Start free to run your own.`));
    return () => onSampleBlocked(null);
  }, [sample]);
  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 6000);
    return () => clearTimeout(t);
  }, [toastMsg]);
  const nav: Nav = useMemo(
    () => ({ route, go: setRoute, profile, setProfile, version, touch: () => setVersion((v) => v + 1), wide, agentsOff, sample, signIn: onSignIn, app, switchVersion: onSwitch, toast: setToastMsg, compose }),
    [route, profile, setProfile, version, wide, agentsOff, sample, onSignIn, app, onSwitch],
  );
  const toast = toastMsg ? (
    <Pressable accessibilityRole="button" onPress={() => setToastMsg(null)} style={{ position: "absolute", left: wide ? 32 : 16, right: wide ? 32 : 16, bottom: wide ? 24 : 76, backgroundColor: C.card, borderColor: C.gold, borderWidth: 1, borderRadius: 12, padding: 14 }}>
      <Text style={{ color: C.ink, fontSize: 14 }}>{toastMsg}</Text>
    </Pressable>
  ) : null;
  const overlays = (
    <>
      {toast}
      <Composer req={composeReq} onDone={composed} />
    </>
  );
  const inbox = Platform.OS !== "web" ? <PhoneInbox userId={profile.id} onHandled={() => setVersion((v) => v + 1)} /> : null;

  let screen;
  if (route.dealId) screen = <DealScreen key={route.dealId} id={route.dealId} />;
  else if (isSiteTab(route.tab)) screen = null;
  else if (route.tab === "home") screen = wide ? <Command /> : <Today />;
  else if (route.tab === "leads") screen = <Leads />;
  else if (route.tab === "first") screen = <FirstDeal />;
  else if (route.tab === "search") screen = <Search key={route.ref ?? route.address ?? "search"} initialAddress={route.address} initialRef={route.ref} />;
  else if (route.tab === "deals") screen = <Deals />;
  else if (route.tab === "buyers") screen = <Network key={route.find ?? "contacts"} />;
  else if (route.tab === "messages") screen = <Messages key={route.blastId ?? (route.calls ? "calls" : "messages")} blastId={route.blastId} calls={route.calls} />;
  else if (route.tab === "buybox") screen = <BuyBox />;
  else if (route.tab === "billing") screen = <Billing />;
  else if (route.tab === "rentals") screen = <Rentals />;
  else if (route.tab === "bulk") screen = <Bulk />;
  else if (route.tab === "brain") screen = <Brain />;
  else screen = <Me />;

  const onSite = isSiteTab(route.tab) && !route.dealId;
  if (lastRoute.current !== route) {
    lastRoute.current = route;
    siteVisit.current += 1;
  }
  const content = isSiteTab(route.tab) && !route.dealId ? (
    // a new route is a new frame, so tapping a tab again goes back to its first page
    <SiteFrame key={siteVisit.current} tab={route.tab} path={route.path} hash={route.hash} />
  ) : (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
      <ScrollView
        contentContainerStyle={[ui.wrap, { paddingBottom: 40 }, wide && { maxWidth: 1384, width: "100%", alignSelf: "center", paddingHorizontal: 32, paddingTop: 48, paddingBottom: 72 }]}
        keyboardShouldPersistTaps="handled"
      >
        <Guard key={JSON.stringify(route)}>{screen}</Guard>
      </ScrollView>
    </KeyboardAvoidingView>
  );

  // phone: 7 tabs share the width, so labels are title case, one line, and shrink to fit on small phones
  const tabButton = (t: TabDef) => {
    const on = isSiteTab(t.key) ? isSiteTab(route.tab) : route.tab === t.key;
    const label = t.label;
    return (
      <Pressable
        key={t.key}
        onPress={() => setRoute({ tab: t.key })}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={label}
        style={{ flex: 1, minWidth: 0, alignItems: "center", paddingVertical: 8, paddingHorizontal: 1, gap: 3 }}
      >
        <Feather name={t.icon} size={20} color={on ? C.gold : C.muted} />
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={{ color: on ? C.gold : C.muted, fontSize: 10, fontWeight: "700" }}>{label}</Text>
      </Pressable>
    );
  };
  // on the web the phone header is night in both themes, like the site's nav; installed apps keep the theme under their status bar
  const HEAD = Platform.OS === "web" ? NIGHT : C;
  const phoneRound = { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: HEAD.line, backgroundColor: HEAD.sunk, alignItems: "center", justifyContent: "center" } as const;
  const phoneInitials = (profile.full_name ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((w: string) => w[0]!.toUpperCase()).join("");
  // the sample desk keeps to the everyday tabs, so its Log in and waitlist buttons fit beside them
  const webTabs: TopTab[] = app.tabs
    .filter(([k]) => (!isSiteTab(k) || Platform.OS === "web") && ((k !== "bulk" && k !== "rentals") || (!sample && extras[k]) || route.tab === k))
    .map(([key, label]) => ({ key, label }));
  // the site's pages inside this version: on phones they share one button, with a switch under the header
  const sitePages = app.tabs.filter((t): t is readonly [SiteTab, string] => isSiteTab(t[0]));
  const phoneTabs: TabDef[] = [...(Platform.OS === "web" ? sitePages.slice(0, 1) : []), ...app.phoneTabs].map(([key, label]) => ({ key, label, icon: TAB_ICON[key] }));

  return (
    <NavContext.Provider value={nav}>
      {wide ? (
        <View style={{ flex: 1 }}>
          <NewBuildBanner />
          <ViewOnlyBanner profile={profile} />
          <AgentsOffBanner />
          <TopBar tabs={webTabs} />
          {sample && !onSite && <SampleBanner />}
          {content}
          {overlays}
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          {inbox}
          <NewBuildBanner />
          <ViewOnlyBanner profile={profile} />
            <AgentsOffBanner />
          {/* phone header: same on every tab, Analyze (type an address) always one tap away */}
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 8, paddingBottom: 8, borderBottomColor: HEAD.line, borderBottomWidth: 1, backgroundColor: HEAD.bg }}>
            <Pressable onPress={() => setRoute({ tab: app.start })} hitSlop={8} accessibilityRole="button" accessibilityLabel={app.commandCenter ? "Command center" : "Check a home"}>
              {/* web: the mark alone, as in the top bar, so the version switch fits beside it */}
              {Platform.OS === "web" ? <LogoMark size={32} /> : <Wordmark size={22} />}
            </Pressable>
            {Platform.OS === "web" && <View style={{ flex: 1, flexDirection: "row", paddingHorizontal: 8 }}><VersionSwitch small /></View>}
            <View style={{ flexDirection: "row", gap: 8 }}>
              {/* redesign (Dec 22): three round buttons. Settings moved here from the bottom bar. */}
              <Pressable onPress={() => setRoute({ tab: "search" })} hitSlop={6} accessibilityRole="button" accessibilityLabel="Search or analyze an address" style={[phoneRound, route.tab === "search" && { borderColor: HEAD.gold }]}>
                <Feather name="search" size={17} color={HEAD.ink} />
              </Pressable>
              <Pressable onPress={() => setTheme(theme === "dark" ? "light" : "dark")} hitSlop={6} accessibilityRole="button" accessibilityLabel={theme === "dark" ? "Switch to light" : "Switch to dark"} style={phoneRound}>
                <Feather name={theme === "dark" ? "sun" : "moon"} size={17} color={HEAD.ink} />
              </Pressable>
              {sample ? (
                <Pressable onPress={onSignIn} accessibilityRole="button" style={{ height: 40, borderRadius: 20, paddingHorizontal: 14, justifyContent: "center", backgroundColor: HEAD.fill }}>
                  <Text style={{ color: HEAD.onFill, fontSize: 13, fontWeight: "700" }}>Log in</Text>
                </Pressable>
              ) : (
                <Pressable onPress={() => setRoute({ tab: "me" })} hitSlop={6} accessibilityRole="button" accessibilityLabel="Settings" style={[phoneRound, route.tab === "me" && { borderColor: HEAD.gold }]}>
                  {phoneInitials ? <Text style={{ color: HEAD.ink, fontSize: 13, fontWeight: "800" }}>{phoneInitials}</Text> : <Feather name="user" size={17} color={HEAD.ink} />}
                </Pressable>
              )}
            </View>
          </View>
          {sample && !onSite && <SampleBanner />}
          {/* the bottom bar is full, so the site's three pages share its Home button and switch here */}
          {onSite && sitePages.length > 1 && Platform.OS === "web" && (
            <View style={{ paddingHorizontal: 16, paddingVertical: 8, borderBottomColor: C.line, borderBottomWidth: 1, backgroundColor: C.bg }}>
              <Segmented options={sitePages} value={route.tab as SiteTab} onChange={(k) => setRoute({ tab: k })} />
            </View>
          )}
          {content}
          <View onLayout={(e) => liftCookieChoice(e.nativeEvent.layout.height)} style={{ flexDirection: "row", borderTopColor: C.line, borderTopWidth: 1, backgroundColor: C.bg }}>{phoneTabs.map((t) => tabButton(t))}</View>
          {overlays}
        </View>
      )}
    </NavContext.Provider>
  );
}
