import Wordmark from "../Wordmark";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { supabase } from "../supabase";
import { C, ui } from "../theme";

/** Sign up or sign in with email and password. */
export default function Auth() {
  const [mode, setMode] = useState<"signup" | "signin">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "info"; text: string } | null>(null);

  async function submit() {
    setMsg(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setMsg({ kind: "error", text: "Enter a valid email." });
    if (password.length < 8) return setMsg({ kind: "error", text: "Use a password with at least 8 characters." });
    setBusy(true);
    try {
      if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({ email: email.trim(), password });
        if (error) throw error;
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
      setMsg({ kind: "error", text: /Invalid login/i.test(text) ? "Email or password is wrong." : text });
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 14 }}>
      <View style={{ marginTop: 12 }}><Wordmark size={40} powered /></View>
      <Text style={ui.tag}>Type in an address. Get the deal.</Text>
      <Text style={[ui.h1, { marginTop: 18 }]}>{mode === "signup" ? "Create your account" : "Welcome back"}</Text>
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
      {msg && <Text style={msg.kind === "error" ? ui.error : [ui.note, { color: C.green }]}>{msg.text}</Text>}
      <Pressable style={({ pressed }) => [ui.button, pressed && { opacity: 0.8 }]} onPress={submit} accessibilityRole="button">
        {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>{mode === "signup" ? "CREATE ACCOUNT" : "SIGN IN"}</Text>}
      </Pressable>
      <Pressable style={ui.ghost} onPress={() => { setMode(mode === "signup" ? "signin" : "signup"); setMsg(null); }} accessibilityRole="button">
        <Text style={ui.ghostText}>{mode === "signup" ? "I already have an account" : "Create a new account"}</Text>
      </Pressable>
    </View>
  );
}
