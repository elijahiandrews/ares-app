import { useState } from "react";
import { StatusBar } from "expo-status-bar";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { lookup, type LiveAnswer } from "./src/api";

const C = {
  bg: "#0B0907",
  card: "#16110B",
  line: "#3A2A14",
  gold: "#E9A13B",
  hot: "#FFD08A",
  ink: "#F3E7D1",
  muted: "#A89A85",
  red: "#E0482A",
};
const $ = (n: number) => "$" + n.toLocaleString("en-US");

export default function App() {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LiveAnswer | null>(null);
  const [sent, setSent] = useState(false);

  async function run() {
    setBusy(true);
    setError(null);
    setSent(false);
    try {
      setResult(await lookup(address));
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={s.screen}>
      <StatusBar style="light" />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={s.wrap} keyboardShouldPersistTaps="handled">
          <Text style={s.brand}>A.R.E.S.</Text>
          <Text style={s.tag}>Type in an address. Get the deal.</Text>
          <Text style={s.demo}>LIVE · DETROIT COUNTY RECORDS</Text>

          <View style={s.searchRow}>
            <TextInput
              style={s.input}
              placeholder="303 Marston, Detroit"
              placeholderTextColor={C.muted}
              value={address}
              onChangeText={setAddress}
              onSubmitEditing={run}
              returnKeyType="search"
              autoCapitalize="words"
              accessibilityLabel="Property address"
            />
            <Pressable style={({ pressed }) => [s.go, pressed && { opacity: 0.8 }]} onPress={run} accessibilityRole="button">
              {busy ? <ActivityIndicator color={C.bg} /> : <Text style={s.goText}>GO</Text>}
            </Pressable>
          </View>

          {error && <Text style={s.error}>{error}</Text>}

          {result && (
            <View style={{ gap: 12 }}>
              <View style={s.card}>
                <Text style={s.label}>1 · WHAT IT'S REALLY WORTH</Text>
                <Text style={s.big}>{$(result.valuation.lowArv)} – {$(result.valuation.highArv)}</Text>
                <Text style={s.sub}>
                  fixed up{result.valuation.asIsMedian ? ` · investors pay about ${$(result.valuation.asIsMedian)} as-is` : ""}
                </Text>
                <Text style={s.note}>
                  {result.subject.address} · {result.subject.sqft.toLocaleString("en-US")} sq ft
                  {result.subject.yearBuilt ? ` · built ${result.subject.yearBuilt}` : ""}
                </Text>
                <Text style={s.note}>
                  From {result.valuation.renovatedComps.length} renovated county sales in {result.subject.zip}, last 12 months
                  {result.valuation.confidence === "thin" ? " · thin data, check before offering" : ""}
                </Text>
                {result.valuation.renovatedComps.slice(0, 3).map((c) => (
                  <Text key={c.address + c.saleDate} style={s.comp}>
                    {c.address} · {$(c.price)} · {c.saleDate}
                  </Text>
                ))}
              </View>

              <View style={s.card}>
                <Text style={s.label}>2 · WHAT TO OFFER</Text>
                <Text style={s.big}>Up to {$(result.offer.maxOffer)}</Text>
                <Text style={s.note}>{result.offer.math}</Text>
              </View>

              <View style={s.card}>
                <Text style={s.label}>3 · WHO WILL BUY IT</Text>
                {result.buyers.length === 0 && <Text style={s.sub}>No investor purchases nearby yet.</Text>}
                {result.buyers.map((b) => (
                  <View key={b.name} style={s.buyer}>
                    <Text style={s.buyerName}>{b.name}</Text>
                    <Text style={s.note}>{b.why}</Text>
                  </View>
                ))}
                {result.buyers.length > 0 && (
                  <Pressable
                    style={({ pressed }) => [s.send, pressed && { opacity: 0.8 }]}
                    onPress={() => setSent(true)}
                    accessibilityRole="button"
                  >
                    <Text style={s.sendText}>{sent ? "READY TO SEND · ON NEXT BUILD" : "SEND THEM THE DEAL"}</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  wrap: { padding: 20, gap: 14 },
  brand: { color: C.ink, fontSize: 40, fontWeight: "800", letterSpacing: 10, marginTop: 12 },
  tag: { color: C.gold, fontSize: 16, letterSpacing: 1 },
  demo: { color: "#9FD28B", fontSize: 11, letterSpacing: 2 },
  comp: { color: C.ink, fontSize: 12, opacity: 0.8 },
  searchRow: { flexDirection: "row", gap: 8, marginTop: 6 },
  input: { flex: 1, backgroundColor: C.card, borderColor: C.line, borderWidth: 1, color: C.ink, fontSize: 17, paddingHorizontal: 14, paddingVertical: 14 },
  go: { backgroundColor: C.gold, paddingHorizontal: 20, justifyContent: "center" },
  goText: { color: C.bg, fontWeight: "800", letterSpacing: 2 },
  error: { color: C.red },
  card: { backgroundColor: C.card, borderColor: C.line, borderWidth: 1, padding: 16, gap: 6 },
  label: { color: C.gold, fontSize: 12, letterSpacing: 2, fontWeight: "700" },
  big: { color: C.hot, fontSize: 28, fontWeight: "800" },
  sub: { color: C.ink, fontSize: 15 },
  note: { color: C.muted, fontSize: 13 },
  buyer: { borderTopColor: C.line, borderTopWidth: 1, paddingTop: 8, marginTop: 4, gap: 2 },
  buyerName: { color: C.ink, fontSize: 16, fontWeight: "700" },
  send: { backgroundColor: C.gold, padding: 14, alignItems: "center", marginTop: 8 },
  sendText: { color: C.bg, fontWeight: "800", letterSpacing: 2 },
});
