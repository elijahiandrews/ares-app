import Wordmark from "../Wordmark";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, TextInput, View } from "react-native";
import { SUPABASE_ANON_KEY, SUPABASE_URL, supabase } from "../supabase";
import { C, ui } from "../theme";
import { track } from "../pixel";

/** Public Turnstile site key (same value as apps/site/config.js). Override with EXPO_PUBLIC_TURNSTILE_SITE_KEY. */
const TURNSTILE_SITE_KEY = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY || "0x4AAAAAAGfCsmXTlUsW8Yoi";

type TurnstileApi = { render: (el: HTMLElement, opts: { sitekey: string; callback: (token: string) => void; "expired-callback"?: () => void }) => string; reset: (id: string) => void };

/** True once Google sign-in is switched on for the project (so the button never leads to an error page). */
async function googleEnabled(): Promise<boolean> {
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_ANON_KEY } });
    const j = (await r.json()) as { external?: { google?: boolean } };
    return !!j.external?.google;
  } catch {
    return false;
  }
}

/** Sign up or sign in with Google (web), or with email and password. */
export default function Auth() {
  const [mode, setMode] = useState<"signup" | "signin">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const [google, setGoogle] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const widgetId = useRef<string | null>(null);
  useEffect(() => {
    if (Platform.OS === "web") googleEnabled().then(setGoogle);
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

  async function withGoogle() {
    setMsg(null);
    setBusy(true);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/app` },
    });
    if (error) {
      setBusy(false);
      setMsg({ kind: "error", text: "Couldn't open Google sign-in. Try again, or use your email." });
    }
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
            const ctx = (clearErr as { context?: Response }).context;
            const body = ctx ? await ctx.json().then((j: { error?: string }) => j.error).catch(() => null) : null;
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
      <View style={{ marginTop: 12 }}><Wordmark size={40} /></View>
      <Text style={ui.tag}>Type in an address. Get the deal.</Text>
      <Text style={[ui.h1, { marginTop: 18 }]}>{mode === "signup" ? "Create your account" : "Welcome back"}</Text>
      {mode === "signup" && (
        <Text style={ui.note}>Before January 2, 2027, use the email you put on the waitlist. Public signup opens that day. Waitlist members can subscribe January 1.</Text>
      )}
      {google && (
        <>
          <Pressable
            style={({ pressed }) => [ui.ghost, { flexDirection: "row", gap: 10, paddingVertical: 16 }, pressed && { opacity: 0.8 }]}
            onPress={withGoogle}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Continue with Google"
          >
            <Text style={[ui.ghostText, { fontSize: 15, letterSpacing: 0.3 }]}>Continue with Google</Text>
          </Pressable>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View style={{ flex: 1, height: 1, backgroundColor: C.line }} />
            <Text style={ui.note}>or use your email</Text>
            <View style={{ flex: 1, height: 1, backgroundColor: C.line }} />
          </View>
        </>
      )}
      <TextInput
        style={ui.input}
        placeholder="Email"
        placeholderTextColor={C.muted}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
        accessibilityLabel="Email"
      />
      <TextInput
        style={ui.input}
        placeholder="Password (8+ characters)"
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
      <Pressable style={({ pressed }) => [ui.button, pressed && { opacity: 0.8 }]} onPress={submit} accessibilityRole="button">
        {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>{mode === "signup" ? "CREATE ACCOUNT" : "SIGN IN"}</Text>}
      </Pressable>
      {mode === "signup" && Platform.OS === "web" && (
        <Text style={[ui.note, { textAlign: "center" }]}>
          By creating an account you agree to the{" "}
          <Text style={{ color: C.gold, fontWeight: "700" }} onPress={() => window.open("/terms", "_blank")}>Terms</Text> and{" "}
          <Text style={{ color: C.gold, fontWeight: "700" }} onPress={() => window.open("/privacy", "_blank")}>Privacy Policy</Text>.
        </Text>
      )}
      <Pressable style={ui.ghost} onPress={() => { setMode(mode === "signup" ? "signin" : "signup"); setMsg(null); }} accessibilityRole="button">
        <Text style={ui.ghostText}>{mode === "signup" ? "I already have an account" : "Create a new account"}</Text>
      </Pressable>
    </View>
  );
}
