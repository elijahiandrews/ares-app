import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { claimNumber, getNumber } from "../messages";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { voiceStatus } from "../voice";

/** First run: AcqDesk gives the user a local number in one tap. In every version: Messages, or Settings for homebuyers. */
export default function GetNumber({ onDone }: { onDone: () => void }) {
  const nav = useNav();
  const fromProfile = (nav.profile.phone ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "").slice(0, 3);
  const [area, setArea] = useState(fromProfile);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [more, setMore] = useState<"none" | "claim">("none");
  const [claim, setClaim] = useState("");
  async function go(kind: "new" | "claim") {
    setBusy(true);
    setErr(null);
    try {
      if (kind === "new") await getNumber(area);
      else await claimNumber(claim);
      await voiceStatus(true); // call buttons use the new number right away
      onDone();
      nav.touch(); // the setup card stops asking
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't set up your number. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 12, maxWidth: 640 }}>
      <View style={[ui.card, { gap: 10 }]}>
        <Text style={ui.label}>Your AcqDesk number</Text>
        <Text style={ui.body}>
          {nav.app.mode === "homebuyer"
            ? "Get a local number for your home search. Calls to it ring your phone, and you can call agents, title and your other contacts from it. Calls are recorded, and everyone on the call is told."
            : "Get a local number for your deals. Call sellers, title and your other contacts from it: calls are recorded and summarized on the deal, and your assistant answers the calls you miss."}
        </Text>
        <Text style={ui.note}>Area code you want (blank for any in your state)</Text>
        <TextInput style={[ui.input, { maxWidth: 160 }]} value={area} onChangeText={(t) => setArea(t.replace(/\D/g, "").slice(0, 3))} keyboardType="number-pad" placeholder="Any" placeholderTextColor={C.muted} accessibilityLabel="Area code" />
        {err && <Text style={ui.error}>{err}</Text>}
        <Pressable style={[ui.button, busy && { opacity: 0.6 }]} onPress={() => go("new")} disabled={busy} accessibilityRole="button">
          {busy && more === "none" ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Get my number</Text>}
        </Pressable>
        <Text style={ui.note}>Included with AcqDesk. If that area code is sold out, you get another number in your state, or another US number.</Text>
      </View>
      <View style={ui.row}>
        <Pressable onPress={() => setMore(more === "claim" ? "none" : "claim")} accessibilityRole="button">
          <Text style={[ui.note, { textDecorationLine: "underline" }]}>I have an AcqDesk number already</Text>
        </Pressable>
      </View>
      {more === "claim" && (
        <View style={[ui.card, { gap: 10 }]}>
          <TextInput style={ui.input} value={claim} onChangeText={setClaim} keyboardType="phone-pad" placeholder="The number, like (313) 555-0100" placeholderTextColor={C.muted} accessibilityLabel="Your AcqDesk number" />
          <Pressable style={[ui.button, (!claim || busy) && { opacity: 0.6 }]} onPress={() => go("claim")} disabled={!claim || busy} accessibilityRole="button">
            <Text style={ui.buttonText}>Use this number</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
