import Wordmark from "../Wordmark";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from "react-native";
import { Feather } from "@expo/vector-icons";
import { SUPABASE_ANON_KEY, SUPABASE_URL, supabase } from "../supabase";
import { C, ui } from "../theme";
import { track } from "../pixel";
import AgentNetwork, { type NetEvent, type NetStats } from "./web/AgentNetwork";

/** Public Turnstile site key (same value as apps/site/config.js). Override with EXPO_PUBLIC_TURNSTILE_SITE_KEY. */
const TURNSTILE_SITE_KEY = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY || "0x4AAAAAAGfCsmXTlUsW8Yoi";

type TurnstileApi = { render: (el: HTMLElement, opts: { sitekey: string; action?: string; callback: (token: string) => void; "expired-callback"?: () => void }) => string; reset: (id: string) => void };

/** Which sign-in providers are switched on for the project (so a button never leads to an error page). */
async function providersEnabled(): Promise<{ google: boolean; apple: boolean }> {
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_ANON_KEY } });
    const j = (await r.json()) as { external?: { google?: boolean; apple?: boolean } };
    return { google: !!j.external?.google, apple: !!j.external?.apple };
  } catch {
    return { google: false, apple: false };
  }
}

/**
 * Sign up or sign in. A split screen on wide web screens: on the left, a welcome step (wordmark, one line,
 * Continue), then Google / Apple / email on one screen; on the right, the command center running on sample data.
 * Phones get the left side only. The role question is asked after the account exists (onboarding).
 * Waitlist head-start rules are unchanged (signup_allowed + the database trigger).
 */
export default function Auth({ onSample }: { onSample?: () => void } = {}) {
  const { width } = useWindowDimensions();
  const wide = Platform.OS === "web" && width >= 960;
  const [step, setStep] = useState<"welcome" | "signup" | "signin">("welcome");
  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
      <LaunchBar />
      <View style={{ flex: 1, flexDirection: wide ? "row" : "column" }}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, justifyContent: wide ? "center" : "flex-start", padding: 24 }} keyboardShouldPersistTaps="handled">
          <View style={{ width: "100%", maxWidth: 440, alignSelf: "center", gap: 14 }}>
            {onSample && (
              <Pressable onPress={onSample} accessibilityRole="link" style={{ alignSelf: "flex-start", paddingVertical: 6 }}>
                <Text style={{ color: C.gold, fontSize: 14, fontWeight: "600" }}>‹ Back to the sample desk</Text>
              </Pressable>
            )}
            {step === "welcome" ? <Welcome onContinue={() => setStep("signup")} onSignIn={() => setStep("signin")} /> : <SignIn start={step} onBack={() => setStep("welcome")} />}
          </View>
        </ScrollView>
        {wide && (
          <View style={{ flex: 1.6, backgroundColor: C.sunk, alignItems: "center", justifyContent: "center", padding: 32, borderLeftWidth: 1, borderLeftColor: C.line }}>
            <SampleCommand />
          </View>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

/** Screen 1: the wordmark, a welcome, one line and one button. */
function Welcome({ onContinue, onSignIn }: { onContinue: () => void; onSignIn: () => void }) {
  return (
    <>
      <View style={{ marginTop: 12 }}><Wordmark size={36} /></View>
      <Text accessibilityRole="header" style={[ui.h1, { marginTop: 28, fontSize: 32 }]}>Welcome to AcqDesk</Text>
      <Text style={[ui.body, { color: C.muted, fontSize: 17, lineHeight: 25 }]}>Agentic real estate software: type an address, get the deal.</Text>
      <Pressable style={({ pressed }) => [ui.button, { marginTop: 18 }, pressed && { opacity: 0.8 }]} onPress={onContinue} accessibilityRole="button">
        <Text style={ui.buttonText}>Continue</Text>
      </Pressable>
      <Text style={[ui.note, { textAlign: "center" }]}>
        Already have an account?{" "}
        <Text style={{ color: C.gold, fontWeight: "700" }} onPress={onSignIn} accessibilityRole="link">Log in</Text>
      </Text>
    </>
  );
}

/** Screen 2: Google, Apple (each only once it's switched on) and email, all on one screen. */
function SignIn({ start, onBack }: { start: "signup" | "signin"; onBack: () => void }) {
  const [mode, setMode] = useState<"signup" | "signin">(start);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const [providers, setProviders] = useState({ google: false, apple: false });
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const widgetId = useRef<string | null>(null);
  useEffect(() => {
    if (Platform.OS === "web") providersEnabled().then(setProviders);
  }, []);
  useEffect(() => {
    if (Platform.OS !== "web" || mode !== "signup" || !TURNSTILE_SITE_KEY) return;
    let cancelled = false;
    const render = () => {
      const el = document.getElementById("signup-turnstile");
      const api = (window as unknown as { turnstile?: TurnstileApi }).turnstile;
      if (!el || !api || cancelled || widgetId.current) return;
      widgetId.current = api.render(el, {
        sitekey: TURNSTILE_SITE_KEY,
        action: "signup",
        callback: (token) => setTurnstileToken(token),
        "expired-callback": () => setTurnstileToken(null),
      });
    };
    const existing = document.querySelector("script[data-turnstile]");
    if ((window as unknown as { turnstile?: TurnstileApi }).turnstile) render();
    else if (!existing) {
      const s = document.createElement("script");
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.async = true;
      s.dataset.turnstile = "1";
      s.onload = () => render();
      document.head.appendChild(s);
    } else {
      existing.addEventListener("load", () => render());
    }
    return () => {
      cancelled = true;
    };
  }, [mode]);

  async function withProvider(provider: "google" | "apple") {
    setMsg(null);
    setBusy(true);
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: `${window.location.origin}/app` },
    });
    if (error) {
      setBusy(false);
      setMsg({ kind: "error", text: `Couldn't open ${provider === "google" ? "Google" : "Apple"} sign-in. Try again, or use your email.` });
    }
  }

  /** Email a password-reset link. The link signs them in on /app, where they set a new password. */
  async function forgot() {
    setMsg(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setMsg({ kind: "error", text: "Type your email above, then tap Forgot password." });
    setBusy(true);
    const redirectTo = Platform.OS === "web" ? `${window.location.origin}/app` : "https://acqdesk.app/app";
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo });
    setBusy(false);
    if (error && /rate|security purposes|too many/i.test(error.message)) {
      return setMsg({ kind: "error", text: "A reset email was just sent. Wait a minute, then try again." });
    }
    if (error) return setMsg({ kind: "error", text: "Couldn't send the reset email. Check your connection and try again." });
    // same answer whether or not the email has an account, so the form can't be used to look up who has one
    setMsg({ kind: "info", text: "If that email has an account, a reset link is on its way. Open it on this device to set a new password." });
  }

  async function submit() {
    setMsg(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setMsg({ kind: "error", text: "Enter a valid email." });
    if (password.length < 8) return setMsg({ kind: "error", text: "Use a password with at least 8 characters." });
    setBusy(true);
    try {
      if (mode === "signup") {
        const { data: allowed, error: gateErr } = await supabase.rpc("signup_allowed", { p_email: email.trim() });
        // A missing function means the migration isn't applied yet; the database trigger enforces it once it is.
        if (!gateErr && allowed === false) {
          throw new Error("Join the waitlist at acqdesk.app with this email. Public signup opens January 2, 2027. Already have an account? Sign in.");
        }
        if (Platform.OS === "web" && TURNSTILE_SITE_KEY) {
          if (!turnstileToken) throw new Error("Confirm you're a person, then try again.");
          const { data: cleared, error: clearErr } = await supabase.functions.invoke<{ error?: string; enforced?: boolean }>("signup-clearance", {
            body: { email: email.trim(), token: turnstileToken },
          });
          const clearMsg = cleared?.error;
          if (clearMsg) throw new Error(clearMsg);
          // A missing function (not deployed yet) must not block signup. A real rejection already threw via clearMsg.
          if (clearErr) {
            const ctx = (clearErr as { context?: unknown }).context;
            // A network or CORS failure gives an Error here, not a Response: say so plainly instead of crashing on .json().
            if (!(ctx instanceof Response)) throw new Error("Couldn't reach the server. Check your connection and try again.");
            const body = await ctx.json().then((j: { error?: string }) => j.error).catch(() => null);
            if (body) throw new Error(body);
          }
        }
        const { data, error } = await supabase.auth.signUp({ email: email.trim(), password });
        if (error) throw error;
        if (data.session) track("CompleteRegistration");
        if (!data.session) {
          setMsg({ kind: "info", text: "Check your email and tap the confirmation link, then sign in here." });
          setMode("signin");
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      }
    } catch (e) {
      const text = e instanceof Error ? e.message : "Something went wrong. Try again.";
      const closed = /waitlist|public signup opens/i.test(text);
      setMsg({
        kind: "error",
        text: /Invalid login/i.test(text) ? "Email or password is wrong." : closed ? "Join the waitlist at acqdesk.app with this email. Public signup opens January 2, 2027." : text,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 14 }}>
      <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" style={{ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingVertical: 6 }}>
        <Feather name="arrow-left" size={16} color={C.muted} />
        <Wordmark size={22} />
      </Pressable>
      <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 40, lineHeight: 44, fontWeight: "800", letterSpacing: -1.4, marginTop: 10 }}>{mode === "signup" ? "Create your account." : "Welcome back."}</Text>
      {mode === "signin" && <Text style={{ color: C.muted, fontSize: 16, lineHeight: 22, marginTop: -6 }}>Your agents kept working while you were away.</Text>}
      {mode === "signup" && (
        <Text style={ui.note}>Before January 2, 2027, use the email you put on the waitlist. Public signup opens that day. Waitlist members can subscribe January 1.</Text>
      )}
      {providers.google && (
        <Pressable
          style={({ pressed }) => [ui.ghost, { flexDirection: "row", gap: 10, paddingVertical: 16 }, pressed && { opacity: 0.8 }]}
          onPress={() => withProvider("google")}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Continue with Google"
        >
          <Text style={[ui.ghostText, { fontSize: 15, letterSpacing: 0.3 }]}>Continue with Google</Text>
        </Pressable>
      )}
      {providers.apple && (
        <Pressable
          style={({ pressed }) => [ui.ghost, { flexDirection: "row", gap: 10, paddingVertical: 16, backgroundColor: C.ink, borderColor: C.ink }, pressed && { opacity: 0.8 }]}
          onPress={() => withProvider("apple")}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Continue with Apple"
        >
          <Text style={[ui.ghostText, { fontSize: 15, letterSpacing: 0.3, color: C.card }]}>Continue with Apple</Text>
        </Pressable>
      )}
      {(providers.google || providers.apple) && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ flex: 1, height: 1, backgroundColor: C.line }} />
          <Text style={ui.note}>or use your email</Text>
          <View style={{ flex: 1, height: 1, backgroundColor: C.line }} />
        </View>
      )}
      <Text style={[ui.note, { marginBottom: -8, fontWeight: "600" }]}>Email</Text>
      <TextInput
        style={ui.input}
        placeholder="you@example.com"
        placeholderTextColor={C.muted}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
        accessibilityLabel="Email"
      />
      <Text style={[ui.note, { marginBottom: -8, fontWeight: "600" }]}>Password</Text>
      <TextInput
        style={ui.input}
        placeholder="At least 8 characters"
        placeholderTextColor={C.muted}
        secureTextEntry
        autoComplete={mode === "signup" ? "new-password" : "password"}
        value={password}
        onChangeText={setPassword}
        onSubmitEditing={submit}
        accessibilityLabel="Password"
      />
      {mode === "signup" && Platform.OS === "web" && <View nativeID="signup-turnstile" style={{ minHeight: 70 }} />}
      {msg && <Text style={msg.kind === "error" ? ui.error : [ui.note, { color: C.green }]}>{msg.text}</Text>}
      {mode === "signup" && (
        <Text style={[ui.note, { textAlign: "center" }]}>
          By creating an account you agree to the{" "}
          <Text accessibilityRole="link" style={{ color: C.gold, fontWeight: "700", textDecorationLine: "underline" }} onPress={() => openLegal("/terms")}>Terms</Text> and{" "}
          <Text accessibilityRole="link" style={{ color: C.gold, fontWeight: "700", textDecorationLine: "underline" }} onPress={() => openLegal("/privacy")}>Privacy Policy</Text>.
        </Text>
      )}
      <Pressable style={({ pressed }) => [ui.button, pressed && { opacity: 0.8 }]} onPress={submit} accessibilityRole="button">
        {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>{mode === "signup" ? "Create account" : "Sign in"}</Text>}
      </Pressable>
      <View style={{ flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        {mode === "signin" ? (
          <Pressable onPress={forgot} disabled={busy} style={{ paddingVertical: 6 }} accessibilityRole="button">
            <Text style={{ color: C.gold, fontSize: 14, fontWeight: "600" }}>Forgot password?</Text>
          </Pressable>
        ) : (
          <View />
        )}
        <Pressable style={{ paddingVertical: 6 }} onPress={() => { setMode(mode === "signup" ? "signin" : "signup"); setMsg(null); }} accessibilityRole="button">
          <Text style={{ color: C.gold, fontSize: 14, fontWeight: "600" }}>{mode === "signup" ? "I already have an account" : "Create a new account"}</Text>
        </Pressable>
      </View>
      {mode === "signin" && (
        <Text style={[ui.note, { fontSize: 12, borderTopColor: C.line, borderTopWidth: 1, paddingTop: 12 }]}>
          Before January 2, 2027, new accounts use the email on the waitlist. Public signup opens that day.{" "}
          <Text accessibilityRole="link" style={{ color: C.gold, fontWeight: "600" }} onPress={() => openLegal("/terms")}>Terms</Text> ·{" "}
          <Text accessibilityRole="link" style={{ color: C.gold, fontWeight: "600" }} onPress={() => openLegal("/privacy")}>Privacy Policy</Text>
        </Text>
      )}
    </View>
  );
}

/** Terms and Privacy: a new tab on the web, the browser on a phone. */
function openLegal(path: "/terms" | "/privacy") {
  if (Platform.OS === "web") window.open(path, "_blank");
  else Linking.openURL(`https://acqdesk.app${path}`);
}

/** The launch countdown and the real Founder seats left (founder_seats_left()), as on every site page. */
function LaunchBar() {
  const at = new Date(process.env.EXPO_PUBLIC_LIVE_AT || "2027-01-01T00:00:00-06:00").getTime();
  const [now, setNow] = useState(Date.now());
  const [seats, setSeats] = useState<number | null>(null);
  useEffect(() => {
    supabase.rpc("founder_seats_left").then(({ data }) => typeof data === "number" && setSeats(data));
    const t = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);
  const ms = at - now;
  const h = Math.floor(ms / 3600000), d = Math.floor(h / 24);
  const when = ms <= 0 ? "Now open" : `Launching January 1 · ${d > 0 ? `${d}d ${h % 24}h` : `${h} ${h === 1 ? "hour" : "hours"}`}`;
  return (
    <View style={{ backgroundColor: "#121513", paddingVertical: 7, paddingHorizontal: 16, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 8, flexWrap: "wrap" }} accessibilityRole="text">
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: "#4FB27A" }} />
      <Text style={{ color: "#E9ECEA", fontSize: 13, fontWeight: "600" }}>
        {when}
        {seats !== null && <Text style={{ color: "#fff", fontWeight: "800" }}>{`  ·  ${seats} of 100 Founder seats left`}</Text>}
      </Text>
    </View>
  );
}

// Sample activity for the command center beside sign-up: invented streets and ZIPs (the same ones the homepage clips
// use), so no market, owner or deal is shown. The times are set when the screen opens so the log reads as today.
const SAMPLE_LINES: { agent: string; kind: string; body: string; address: string | null; minsAgo: number }[] = [
  { agent: "closer", kind: "followup", body: "Closing checklist for 3307 Sample Ct: 2 steps left", address: "3307 Sample Ct", minsAgo: 2 },
  { agent: "auditor", kind: "alert", body: "Checked 14 deals: numbers match the county sales", address: null, minsAgo: 6 },
  { agent: "envoy", kind: "draft", body: "Drafted a follow-up text for the seller on 2214 Sample St. Waiting for your yes", address: "2214 Sample St", minsAgo: 11 },
  { agent: "offer", kind: "offer", body: "1450 Sample Ave fits your buy box: offer up to $93,100", address: "1450 Sample Ave", minsAgo: 17 },
  { agent: "matchmaker", kind: "match", body: "4 cash buyers bought near 1450 Sample Ave", address: "1450 Sample Ave", minsAgo: 18 },
  { agent: "pricer", kind: "price", body: "Valued 1450 Sample Ave: fixed-up $243k–$270k from 12 renovated county sales", address: "1450 Sample Ave", minsAgo: 19 },
  { agent: "scout", kind: "scan", body: "Scanned 12345, 12346, 12347: 12 new leads", address: null, minsAgo: 31 },
  { agent: "logger", kind: "brief", body: "Morning brief: 6 deals need a step today, 3 offers out", address: null, minsAgo: 190 },
];
const SAMPLE_STATS: NetStats = { zips: ["12345", "12346", "12347"], leads: 214, buyers: 9, activeDeals: 13, underContract: 2, asIs: 98000, fixedUp: 243000 };

/** The command center, running, beside sign-up (Elijah, Dec 22: "a live version of the command visual"). Sample data, labeled. */
function SampleCommand() {
  const [w, setW] = useState(0);
  const events = useMemo<NetEvent[]>(() => {
    const now = Date.now();
    return SAMPLE_LINES.map((l, i) => ({ id: `sample-${i}`, agent: l.agent, kind: l.kind, body: l.body, address: l.address, created_at: new Date(now - l.minsAgo * 60000).toISOString() }));
  }, []);
  return (
    <View style={{ width: "100%", maxWidth: 1100, gap: 14 }} onLayout={(e) => setW(e.nativeEvent.layout.width)} accessibilityLabel="Sample of the command center: your eight agents at work">
      <Text style={[ui.label, { textAlign: "center" }]}>Your command center</Text>
      {w > 0 && (
        <View style={{ borderRadius: 8, overflow: "hidden", borderWidth: 1, borderColor: C.line }}>
          <AgentNetwork events={events} stats={SAMPLE_STATS} height={Math.round(w * 0.5625)} />
        </View>
      )}
      <Text style={[ui.note, { textAlign: "center" }]}>Sample data. Yours runs on your own market, buy box and deals.</Text>
    </View>
  );
}
