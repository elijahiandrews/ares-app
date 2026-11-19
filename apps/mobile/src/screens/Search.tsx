import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { lookup, type LiveAnswer } from "../api";
import { supabase, type Profile } from "../supabase";
import { C, money as $, ui } from "../theme";
import Buyers from "./Buyers";

/** The napkin: one address in, three answers out. */
export default function Search({ profile }: { profile: Profile }) {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LiveAnswer | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      setResult(await lookup(address));
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const first = (profile.full_name ?? "").split(" ")[0];

  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end" }}>
        <Text style={ui.brand}>A.R.E.S.</Text>
        <Pressable onPress={() => supabase.auth.signOut()} accessibilityRole="button" hitSlop={10}>
          <Text style={ui.note}>Sign out</Text>
        </Pressable>
      </View>
      <Text style={ui.tag}>{first ? `${first}, type` : "Type"} in an address. Get the deal.</Text>
      <Text style={s.live}>LIVE · DETROIT COUNTY RECORDS</Text>

      <View style={s.searchRow}>
        <TextInput
          style={[ui.input, { flex: 1 }]}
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
          {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>GO</Text>}
        </Pressable>
      </View>

      {error && <Text style={ui.error}>{error}</Text>}

      {result && (
        <View style={{ gap: 12 }}>
          <View style={ui.card}>
            <Text style={ui.label}>1 · WHAT IT'S REALLY WORTH</Text>
            <Text style={s.big}>{$(result.valuation.lowArv)} – {$(result.valuation.highArv)}</Text>
            <Text style={ui.body}>
              fixed up{result.valuation.asIsMedian ? ` · investors pay about ${$(result.valuation.asIsMedian)} as-is` : ""}
            </Text>
            <Text style={ui.note}>
              {result.subject.address} · {result.subject.sqft.toLocaleString("en-US")} sq ft
              {result.subject.yearBuilt ? ` · built ${result.subject.yearBuilt}` : ""}
            </Text>
            <Text style={ui.note}>
              From {result.valuation.renovatedComps.length} renovated county sales in {result.subject.zip}, last 12 months
              {result.valuation.confidence === "thin" ? " · thin data, check before offering" : ""}
            </Text>
            {result.valuation.renovatedComps.slice(0, 3).map((c) => (
              <Text key={c.address + c.saleDate} style={s.comp}>
                {c.address} · {$(c.price)} · {c.saleDate}
              </Text>
            ))}
          </View>

          <View style={ui.card}>
            <Text style={ui.label}>2 · WHAT TO OFFER</Text>
            <Text style={s.big}>Up to {$(result.offer.maxOffer)}</Text>
            <Text style={ui.note}>{result.offer.math}</Text>
          </View>

          <View style={ui.card}>
            <Text style={ui.label}>3 · WHO WILL BUY IT</Text>
            <Buyers result={result} />
          </View>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  live: { color: C.green, fontSize: 11, letterSpacing: 2 },
  searchRow: { flexDirection: "row", gap: 8, marginTop: 6 },
  go: { backgroundColor: C.gold, paddingHorizontal: 20, justifyContent: "center" },
  big: { color: C.hot, fontSize: 28, fontWeight: "800" },
  comp: { color: C.ink, fontSize: 12, opacity: 0.8 },
});
