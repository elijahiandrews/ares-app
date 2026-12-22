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
import { C, ui } from "./src/theme";
import { NavContext, type Nav, type Route, type Tab } from "./src/nav";
import Auth from "./src/screens/Auth";
import Onboarding from "./src/screens/Onboarding";
import FirstDeal from "./src/screens/FirstDeal";
import Search from "./src/screens/Search";
import Command from "./src/screens/web/Command";
import AgentStatus from "./src/screens/web/AgentStatus";
import TopBar from "./src/screens/web/TopBar";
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
import { extraTabs } from "@ares/engine";
import type { Outcome } from "./src/compose";

type TabDef = { key: Tab; label: string; icon: keyof typeof Feather.glyphMap };
// web: the command center's sidebar, top to bottom (Elijah, Dec 6; Dec 18: Command center moved to the top, it's
// what the app opens on and the one tab people come back to). Analyze has no sidebar tab: the top bar's
// address search and the Analyze buttons on leads and deals still open it.
const WEB_TABS: TabDef[] = [
  { key: "home", label: "Command center", icon: "grid" },
  { key: "buybox", label: "Buy box", icon: "crosshair" },
  { key: "deals", label: "Deals", icon: "layers" },
  { key: "messages", label: "Messages", icon: "message-square" },
  { key: "buyers", label: "Contacts", icon: "users" },
  { key: "leads", label: "Leads", icon: "radio" },
  // Bulk analyze (Acq.Desk Pro, Dec 16) and My rentals (Scale Plan 10M, Dec 9): in the sidebar only for desks that
  // use them (simplification, Dec 18: engine extraTabs); everyone reaches both from Settings, phones too
  { key: "bulk", label: "Bulk analyze", icon: "list" },
  { key: "rentals", label: "My rentals", icon: "home" },
  { key: "me", label: "Settings", icon: "settings" },
];
// phone: the bottom bar in the same order as the web sidebar (Elijah, Dec 6). Analyze is the search button in
// the phone header, so a new address is still one tap away.
const PHONE_TABS: TabDef[] = [
  { key: "home", label: "Command", icon: "grid" },
  { key: "buybox", label: "Buy box", icon: "crosshair" },
  { key: "deals", label: "Deals", icon: "layers" },
  { key: "messages", label: "Messages", icon: "message-square" },
  { key: "buyers", label: "Contacts", icon: "users" },
  { key: "leads", label: "Leads", icon: "radio" },
  { key: "me", label: "Settings", icon: "settings" },
];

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

function Main() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  // the session ended without the user signing out (another device, server): keep their screen, ask to sign in again
  const [reauth, setReauth] = useState<{ email: string } | null>(null);
  const [resetting, setResetting] = useState(OPENED_FROM_RESET_LINK);
  const profileRef = useRef<Profile | null | undefined>(undefined);
  profileRef.current = profile;
  const signedInRef = useRef<string | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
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

  let body;
  if (session === undefined || (session && profile === undefined)) {
    body = <Centered><ActivityIndicator color={C.gold} /></Centered>;
  } else if (!session) {
    body = <Auth />;
  } else if (!profile?.onboarded_at) {
    body = <Plain><Onboarding userId={session.user.id} email={session.user.email ?? ""} onDone={(p) => { justOnboarded = true; setProfile(p); }} /></Plain>;
  } else {
    body = <Shell profile={profile} setProfile={setProfile} />;
  }
  if (reauth && profile?.onboarded_at) body = <Shell profile={profile} setProfile={setProfile} />;

  return (
    <SafeAreaView style={ui.screen}>
      <StatusBar style="dark" />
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

// web sidebar widths: open, and collapsed to an icon rail (Elijah, Dec 18: "lets make this collapseable")
const SIDEBAR_OPEN = 220;
const SIDEBAR_COLLAPSED = 64;
const SIDEBAR_KEY = "acqdesk.sidebar.collapsed";

/** The sidebar's open/collapsed choice, remembered in this browser (storage can be missing or throw: then it just isn't kept). */
function useSidebarCollapsed(): [boolean, (v: boolean) => void] {
  const [collapsed, set] = useState(() => {
    if (Platform.OS !== "web") return false;
    try {
      return window.localStorage.getItem(SIDEBAR_KEY) === "1";
    } catch {
      return false;
    }
  });
  const save = (v: boolean) => {
    set(v);
    try {
      window.localStorage.setItem(SIDEBAR_KEY, v ? "1" : "0");
    } catch {}
  };
  return [collapsed, save];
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

/** Signed in and onboarded: tabs at the bottom on phones, a sidebar on wide screens (the dashboard). */
// Setup ends on one real deal (Elijah, Dec 22): right after the second question the agents run and FirstDeal opens
// the best deal they find, or says plainly what works in that market.
let justOnboarded = false;

function Shell({ profile, setProfile }: { profile: Profile; setProfile: (p: Profile) => void }) {
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  // back from Stripe Checkout (?billing=success|cancel): open Plan & billing.
  // From the homepage's "Type an address and get the deal" link (?analyze, optionally =<address>): open Analyze.
  const [route, setRoute] = useState<Route>(() => {
    if (captureBillingReturn()) return { tab: "billing" };
    // back from Google (?gmail=connected|cancelled|...): Settings, where the Gmail card reads and clears it
    if (Platform.OS === "web" && typeof window !== "undefined" && /[?&]gmail=/.test(window.location.search)) return { tab: "me" };
    const analyze = captureAnalyzeLink();
    if (analyze !== null) return analyze ? { tab: "search", address: analyze } : { tab: "search" };
    if (justOnboarded) return { tab: "first" };
    return { tab: "home" };
  });
  const [collapsed, setCollapsed] = useSidebarCollapsed();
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
    // web: mark this browser as active so the phone link knows the user is around
    if (Platform.OS === "web") heartbeat();
    // monthly users, counted per device the way Zillow counts (Scale Plan 10M)
    countAppOpen();
  }, []);
  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 6000);
    return () => clearTimeout(t);
  }, [toastMsg]);
  const nav: Nav = useMemo(
    () => ({ route, go: setRoute, profile, setProfile, version, touch: () => setVersion((v) => v + 1), wide, agentsOff, toast: setToastMsg, compose }),
    [route, profile, setProfile, version, wide, agentsOff],
  );
  const toast = toastMsg ? (
    <Pressable accessibilityRole="button" onPress={() => setToastMsg(null)} style={{ position: "absolute", left: wide ? (collapsed ? SIDEBAR_COLLAPSED : SIDEBAR_OPEN) + 20 : 16, right: 16, bottom: wide ? 24 : 76, backgroundColor: C.card, borderColor: C.gold, borderWidth: 1, padding: 14 }}>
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
  else if (route.tab === "home") screen = wide ? <Command /> : <Today />;
  else if (route.tab === "leads") screen = <Leads />;
  else if (route.tab === "first") screen = <FirstDeal />;
  else if (route.tab === "search") screen = <Search key={route.ref ?? route.address ?? "search"} initialAddress={route.address} initialRef={route.ref} />;
  else if (route.tab === "deals") screen = <Deals />;
  else if (route.tab === "buyers") screen = <Network key={route.find ?? "contacts"} />;
  else if (route.tab === "messages") screen = <Messages key={route.blastId ?? "messages"} blastId={route.blastId} />;
  else if (route.tab === "buybox") screen = <BuyBox />;
  else if (route.tab === "billing") screen = <Billing />;
  else if (route.tab === "rentals") screen = <Rentals />;
  else if (route.tab === "bulk") screen = <Bulk />;
  else if (route.tab === "brain") screen = <Brain />;
  else screen = <Me />;

  const content = (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
      <ScrollView
        contentContainerStyle={[ui.wrap, { paddingBottom: 40 }, wide && { maxWidth: 1400, width: "100%", alignSelf: "center", padding: 32 }]}
        keyboardShouldPersistTaps="handled"
      >
        <Guard key={JSON.stringify(route)}>{screen}</Guard>
      </ScrollView>
    </KeyboardAvoidingView>
  );

  const tabButton = (t: TabDef, side: boolean) => {
    const on = route.tab === t.key;
    const label = t.key === "buyers" && profile.mode === "wholesaler" ? "Buyers" : t.label;
    return (
      <Pressable
        key={t.key}
        onPress={() => setRoute({ tab: t.key })}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={label}
        style={side ? { flexDirection: "row", alignItems: "center", justifyContent: collapsed ? "center" : "flex-start", gap: 12, paddingVertical: 12, paddingHorizontal: collapsed ? 0 : 16, backgroundColor: on ? C.tint : "transparent", borderLeftWidth: 3, borderLeftColor: on ? C.gold : "transparent" } : { flex: 1, minWidth: 0, alignItems: "center", paddingVertical: 8, paddingHorizontal: 1, gap: 3 }}
      >
        <Feather name={t.icon} size={side ? 18 : 20} color={on ? C.gold : C.muted} />
        {/* phone: 7 tabs share the width, so labels are title case, one line, and shrink to fit on small phones */}
        {!(side && collapsed) && <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={{ color: on ? C.gold : C.muted, fontSize: side ? 14 : 10, fontWeight: "700", letterSpacing: side ? 1 : 0 }}>{label}</Text>}
      </Pressable>
    );
  };

  return (
    <NavContext.Provider value={nav}>
      {wide ? (
        <View style={{ flex: 1, flexDirection: "row" }}>
          <View style={{ width: collapsed ? SIDEBAR_COLLAPSED : SIDEBAR_OPEN, borderRightColor: C.line, borderRightWidth: 1, paddingTop: 24, gap: 4 }}>
            {/* collapsed: the mark sits above the expand button; open: the wordmark with the collapse button beside it */}
            <View style={{ flexDirection: collapsed ? "column" : "row", alignItems: "center", justifyContent: collapsed ? "center" : "space-between", gap: collapsed ? 10 : 0, paddingLeft: collapsed ? 0 : 16, paddingRight: collapsed ? 0 : 8, marginBottom: 18 }}>
              {/* the wordmark opens the homepage, signed in (Elijah, Dec 6: no need to sign out to see it) */}
              <Pressable
                onPress={() => { if (typeof window !== "undefined") window.location.href = "/?home"; }}
                accessibilityRole="link"
                accessibilityLabel="Acq.Desk homepage"
              >
                <Wordmark size={24} markOnly={collapsed} />
              </Pressable>
              <Pressable
                onPress={() => setCollapsed(!collapsed)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center", borderRadius: 6, borderColor: C.line, borderWidth: 1 }}
              >
                <Feather name={collapsed ? "chevrons-right" : "chevrons-left"} size={16} color={C.muted} />
              </Pressable>
            </View>
            {WEB_TABS.filter((t) => (t.key !== "bulk" && t.key !== "rentals") || extras[t.key] || route.tab === t.key).map((t) => tabButton(t, true))}
            <View style={{ flex: 1 }} />
            <AgentStatus compact={collapsed} />
          </View>
          <View style={{ flex: 1 }}>
            <NewBuildBanner />
            <ViewOnlyBanner profile={profile} />
            <AgentsOffBanner />
            <TopBar />
            {content}
          </View>
          {overlays}
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          {inbox}
          <NewBuildBanner />
          <ViewOnlyBanner profile={profile} />
            <AgentsOffBanner />
          {/* phone header: same on every tab, Analyze (type an address) always one tap away */}
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 8, paddingBottom: 8, borderBottomColor: C.line, borderBottomWidth: 1, backgroundColor: C.bg }}>
            <Pressable onPress={() => setRoute({ tab: "home" })} hitSlop={8} accessibilityRole="button" accessibilityLabel="Command center">
              <Wordmark size={22} />
            </Pressable>
            <View style={{ flexDirection: "row", gap: 10 }}>
            <Pressable onPress={() => setRoute({ tab: "search" })} hitSlop={10} accessibilityRole="button" accessibilityLabel="Search or analyze an address">
              <View style={{ height: 36, borderRadius: 18, borderColor: C.gold, borderWidth: 1, backgroundColor: route.tab === "search" ? C.tint : "transparent", flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12 }}>
                <Feather name="search" size={16} color={C.gold} />
                <Text style={{ color: C.gold, fontSize: 12, fontWeight: "800", letterSpacing: 1 }}>SEARCH</Text>
              </View>
            </Pressable>
            </View>
          </View>
          {content}
          <View style={{ flexDirection: "row", borderTopColor: C.line, borderTopWidth: 1, backgroundColor: C.bg }}>{PHONE_TABS.map((t) => tabButton(t, false))}</View>
          {overlays}
        </View>
      )}
    </NavContext.Provider>
  );
}
