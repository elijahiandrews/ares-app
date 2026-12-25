import { useState } from "react";
import { ActivityIndicator, Modal, Pressable, Text, TextInput, View } from "react-native";
import { supabase } from "../supabase";
import { C, ui } from "../theme";

/** Shown after a password-reset link signs the user in: they pick a new password before carrying on. */
export default function NewPassword({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    if (password.length < 8) return setErr("Use a password with at least 8 characters.");
    if (password !== again) return setErr("The two passwords don't match.");
    setBusy(true);
    setErr(null);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) {
      const m = error.message || "";
      return setErr(
        /different from the old|same password/i.test(m)
          ? "Pick a password you haven't used here before."
          : /expired|invalid|session/i.test(m)
            ? "This reset link has expired. Go back to Log in and ask for a new one."
            : "Couldn't save your new password. Check your connection and try again.",
      );
    }
    onDone();
  }

  return (
    <Modal transparent animationType="fade" visible onRequestClose={() => {}}>
      <View style={{ flex: 1, backgroundColor: "rgba(27,31,29,0.45)", justifyContent: "center", padding: 16 }}>
        <View style={[ui.card, { maxWidth: 440, width: "100%", alignSelf: "center", gap: 12 }]}>
          <Text style={ui.label}>Set a new password</Text>
          <Text style={ui.body}>You opened a password reset link. Choose a new password to keep going.</Text>
          <TextInput
            style={ui.input}
            value={password}
            onChangeText={setPassword}
            placeholder="New password (8+ characters)"
            placeholderTextColor={C.muted}
            secureTextEntry
            autoComplete="new-password"
            autoFocus
            accessibilityLabel="New password"
          />
          <TextInput
            style={ui.input}
            value={again}
            onChangeText={setAgain}
            placeholder="Type it again"
            placeholderTextColor={C.muted}
            secureTextEntry
            autoComplete="new-password"
            onSubmitEditing={save}
            accessibilityLabel="Type the new password again"
          />
          {err && <Text style={ui.error}>{err}</Text>}
          <Pressable style={[ui.button, busy && { opacity: 0.6 }]} onPress={save} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Save password</Text>}
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
