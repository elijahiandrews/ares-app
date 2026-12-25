import { useState } from "react";
import { ActivityIndicator, Modal, Pressable, Text, TextInput, View } from "react-native";
import { supabase } from "../supabase";
import { C, ui } from "../theme";

/** Sign back in without leaving the screen you were on. Shown only when the session ended on its own. */
export default function Reauth({ email, onDone, onSwitch }: { email: string; onDone: () => void; onSwitch: () => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function go() {
    if (!password) return setErr("Enter your password.");
    setBusy(true);
    setErr(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) return setErr(error.message.includes("Invalid") ? "That password didn't match." : "Couldn't sign in. Check your connection and try again.");
    setPassword("");
    onDone();
  }

  return (
    <Modal transparent animationType="fade" visible onRequestClose={() => {}}>
      <View style={{ flex: 1, backgroundColor: "rgba(27,31,29,0.45)", justifyContent: "center", padding: 16 }}>
        <View style={[ui.card, { maxWidth: 440, width: "100%", alignSelf: "center", gap: 12 }]}>
          <Text style={ui.label}>Sign in to keep going</Text>
          <Text style={ui.body}>Your sign-in on this device ended (it was signed out from another device). Everything is saved; you'll pick up right where you are.</Text>
          <Text style={ui.note}>{email}</Text>
          <TextInput
            style={ui.input}
            value={password}
            onChangeText={setPassword}
            placeholder="Password"
            placeholderTextColor={C.muted}
            secureTextEntry
            autoFocus
            onSubmitEditing={go}
            accessibilityLabel="Password"
          />
          {err && <Text style={ui.error}>{err}</Text>}
          <Pressable style={[ui.button, busy && { opacity: 0.6 }]} onPress={go} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Sign in</Text>}
          </Pressable>
          <Pressable onPress={onSwitch} style={{ alignItems: "center", padding: 6 }} accessibilityRole="button">
            <Text style={ui.note}>Use a different account</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
