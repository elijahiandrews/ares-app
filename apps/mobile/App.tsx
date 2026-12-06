import Wordmark from "./src/Wordmark";
import { useEffect, useMemo, useRef, useState } from "react";
import { StatusBar } from "expo-status-bar";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, SafeAreaView, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import type { Session } from "@supabase/supabase-js";
import { isLeaving, signOutHere, supabase, type Profile } from "./src/supabase";
import Reauth from "./src/screens/Reauth";
import Guard from "./src/screens/Guard";
import { C, ui } from "./src/theme";
import { NavContext, type Nav, type Route, type Tab } from "./src/nav";
import Auth from "./src/screens/Auth";
import Onboarding from "./src/screens/Onboarding";
import Search from "./src/screens/Search";
import Command from "./src/screens/web/Command";
import AgentStatus from "./src/screens/web/AgentStatus";
import TopBar from "./src/screens/web/TopBar";
import NewBuildBanner from "./src/screens/NewBuildBanner";
import Today from "./src/screens/phone/Today";
import Leads from "./src/screens/Leads";
import Deals from "./src/screens/Deals";
import DealScreen from "./src/screens/DealScreen";
import Network from "./src/screens/Network";
import Me from "./src/screens/Me";
import BuyBox from "./src/screens/BuyBox";
import Billing, { captureBillingReturn } from "./src/screens/Billing";
import Composer, { type ComposeRequest } from "./src/screens/Composer";
import PhoneInbox from "./src/screens/PhoneInbox";
import DealPage from "./src/screens/DealPage";
import Messages from "./src/screens/Messages";
import { heartbeat } from "./src/phoneLink";
import type { Outcome } from "./src/compose";

type TabDef = { key: Tab; label: string; icon: keyof typeof Feather.glyphMap };
// web: the command center's sidebar
const WEB_TABS: TabDef[] = [
  { key: "search", label: "Analyze", icon: "search" },
  { key: "home", label: "Command center", icon: "grid" },
  { key: "leads", label: "Leads", icon: "radio" },
  { key: "buybox", label: "Buy box", icon: "crosshair" },
  { key: "deals", label: "Deals", icon: "layers" },
  { key: "messages", label: "Messages", icon: "message-square" },
  { key: "buyers", label: "Contacts", icon: "users" },
  { key: "me", label: "Settings", icon: "settings" },
];
// phone: the handheld companion's tab bar, Analyze in the middle
const PHONE_TABS: TabDef[] = [
  { key: "home", label: "Command", icon: "grid" },
  { key: "leads", label: "Leads", icon: "radio" },
  { key: "search", label: "Analyze", icon: "search" },
  { key: "deals", label: "Deals", icon: "layers" },
  { key: "buyers", label: "Contacts", icon: "users" },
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

function Main() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  // the session ended without the user signing out (another device, server): keep their screen, ask to sign in again
  const [reauth, setReauth] = useState<{ email: string } | null>(null);
  const profileRef = useRef<Profile | null | undefined>(undefined);
  profileRef.current = profile;

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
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
    if (profileRef.current?.id === session.user.id) return; // same person signed back in: keep everything
    setProfile(undefined);
    let tries = 0;
    // A Desk Pro teammate works in the owner's account (workspace_id, migration 0030); everyone else in their own.
    const workspace = () =>
      supabase.rpc("workspace_id").then(
        ({ data }) => (typeof data === "string" && data ? data : session.user.id),
        () => session.user.id,
      );
    const load = () =>
      workspace()
        .then((id) => supabase.from("profiles").select("*").eq("id", id).maybeSingle())
        .then(({ data, error }) => {
          if (error) {
            // a bad connection must never look like a new account: keep trying instead of showing onboarding
            setLoadError("Reconnecting…");
            if (tries++ < 20) setTimeout(load, 1500 * Math.min(tries, 5));
            return;
          }
          setLoadError(null);
          setProfile((data as Profile | null) ?? null);
        });
    load();
  }, [session?.user.id]);

  let body;
  if (session === undefined || (session && profile === undefined)) {
    body = <Centered><ActivityIndicator color={C.gold} /></Centered>;
  } else if (!session) {
    body = <Plain><Auth /></Plain>;
  } else if (!profile?.onboarded_at) {
    body = <Plain><Onboarding userId={session.user.id} email={session.user.email ?? ""} onDone={setProfile} /></Plain>;
  } else {
    body = <Shell profile={profile} setProfile={setProfile} />;
  }
  if (reauth && profile?.onboarded_at) body = <Shell profile={profile} setProfile={setProfile} />;

  return (
    <SafeAreaView style={ui.screen}>
      <StatusBar style="dark" />
      {loadError && <Text style={[ui.note, { padding: 12, color: C.gold }]}>{loadError}</Text>}
      {body}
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

/** Signed in and onboarded: tabs at the bottom on phones, a sidebar on wide screens (the dashboard). */
function Shell({ profile, setProfile }: { profile: Profile; setProfile: (p: Profile) => void }) {
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  // back from Stripe Checkout (?billing=success|cancel): open Plan & billing
  const [route, setRoute] = useState<Route>(() => (captureBillingReturn() ? { tab: "billing" } : { tab: "home" }));
  const [version, setVersion] = useState(0);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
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
    // web: mark this browser as active so the phone link knows the user is around
    if (Platform.OS === "web") heartbeat();
  }, []);
  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 6000);
    return () => clearTimeout(t);
  }, [toastMsg]);
  const nav: Nav = useMemo(
    () => ({ route, go: setRoute, profile, setProfile, version, touch: () => setVersion((v) => v + 1), wide, toast: setToastMsg, compose }),
    [route, profile, setProfile, version, wide],
  );
  const toast = toastMsg ? (
    <Pressable onPress={() => setToastMsg(null)} style={{ position: "absolute", left: wide ? 240 : 16, right: 16, bottom: wide ? 24 : 76, backgroundColor: C.card, borderColor: C.gold, borderWidth: 1, padding: 14 }}>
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
  else if (route.tab === "search") screen = <Search key={route.address ?? "search"} initialAddress={route.address} />;
  else if (route.tab === "deals") screen = <Deals />;
  else if (route.tab === "buyers") screen = <Network />;
  else if (route.tab === "messages") screen = <Messages key={route.blastId ?? "messages"} blastId={route.blastId} />;
  else if (route.tab === "buybox") screen = <BuyBox />;
  else if (route.tab === "billing") screen = <Billing />;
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
    if (!side && t.key === "search")
      return (
        <Pressable key={t.key} onPress={() => setRoute({ tab: "search" })} accessibilityRole="tab" accessibilityState={{ selected: on }} style={{ flex: 1, alignItems: "center" }}>
          <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: C.gold, alignItems: "center", justifyContent: "center", marginTop: -18, borderColor: C.bg, borderWidth: 4 }}>
            <Feather name="search" size={22} color={C.bg} />
          </View>
          <Text style={{ color: on ? C.gold : C.muted, fontSize: 10, fontWeight: "700", letterSpacing: 1, marginTop: 2 }}>ANALYZE</Text>
        </Pressable>
      );
    return (
      <Pressable
        key={t.key}
        onPress={() => setRoute({ tab: t.key })}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        style={side ? { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingHorizontal: 16, backgroundColor: on ? C.tint : "transparent", borderLeftWidth: 3, borderLeftColor: on ? C.gold : "transparent" } : { flex: 1, alignItems: "center", paddingVertical: 8, gap: 3 }}
      >
        <Feather name={t.icon} size={side ? 18 : 20} color={on ? C.gold : C.muted} />
        <Text style={{ color: on ? C.gold : C.muted, fontSize: side ? 14 : 10, fontWeight: "700", letterSpacing: 1 }}>{(() => { const l = t.key === "buyers" && profile.mode === "wholesaler" ? "Buyers" : t.label; return side ? l : l.toUpperCase(); })()}</Text>
      </Pressable>
    );
  };

  return (
    <NavContext.Provider value={nav}>
      {wide ? (
        <View style={{ flex: 1, flexDirection: "row" }}>
          <View style={{ width: 220, borderRightColor: C.line, borderRightWidth: 1, paddingTop: 24, gap: 4 }}>
            {/* the wordmark opens the homepage, signed in (Elijah, Dec 6: no need to sign out to see it) */}
            <Pressable
              onPress={() => { if (typeof window !== "undefined") window.location.href = "/?home"; }}
              accessibilityRole="link"
              accessibilityLabel="Acq. Desk homepage"
              style={{ paddingHorizontal: 16, marginBottom: 18 }}
            >
              <Wordmark size={24} />
            </Pressable>
            {WEB_TABS.map((t) => tabButton(t, true))}
            <View style={{ flex: 1 }} />
            <AgentStatus />
          </View>
          <View style={{ flex: 1 }}>
            <NewBuildBanner />
            <TopBar />
            {content}
          </View>
          {overlays}
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          {inbox}
          <NewBuildBanner />
          {/* phone header: same on every tab, Settings always one tap away */}
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 8, paddingBottom: 8, borderBottomColor: C.line, borderBottomWidth: 1, backgroundColor: C.bg }}>
            <Pressable onPress={() => setRoute({ tab: "home" })} hitSlop={8} accessibilityRole="button" accessibilityLabel="Command center">
              <Wordmark size={22} />
            </Pressable>
            <View style={{ flexDirection: "row", gap: 10 }}>
            <Pressable onPress={() => setRoute({ tab: "messages" })} hitSlop={10} accessibilityRole="button" accessibilityLabel="Messages">
              <View style={{ width: 36, height: 36, borderRadius: 18, borderColor: C.gold, borderWidth: 1, backgroundColor: route.tab === "messages" && !route.dealId ? C.tint : "transparent", alignItems: "center", justifyContent: "center" }}>
                <Feather name="message-square" size={17} color={C.gold} />
              </View>
            </Pressable>
            <Pressable onPress={() => setRoute({ tab: "me" })} hitSlop={10} accessibilityRole="button" accessibilityLabel="Settings">
              <View style={{ width: 36, height: 36, borderRadius: 18, borderColor: C.gold, borderWidth: 1, backgroundColor: route.tab === "me" && !route.dealId ? C.tint : "transparent", alignItems: "center", justifyContent: "center" }}>
                <Feather name="settings" size={17} color={C.gold} />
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
