import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { lookup, type LiveAnswer } from "../api";
import { supabase, type Profile } from "../supabase";
import { C, money as $, ui } from "../theme";
import Buyers from "./Buyers";
import DealPackage from "./DealPackage";
import { getDeal, type Deal } from "../deal";
import MapScan from "./MapScan";

/** The napkin: one address in, three answers out. */
export default function Search({ profile }: { profile: Profile }) {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LiveAnswer | null>(null);
  const [pulledAt, setPulledAt] = useState<Date | null>(null);
  const [deal, setDeal] = useState<Deal | null>(null);
  // map: undefined = still searching, null = found but no map pin, else the lot
  const [scanning, setScanning] = useState(false);
  const [target, setTarget] = useState<{ lat: number; lng: number } | null | undefined>(undefined);
  const pending = useRef<LiveAnswer | null>(null);

  async function run() {
    if (busy || !address.trim()) return;
    setBusy(true);
    setError(null);
    setResult(null);
    setTarget(undefined);
    setScanning(true);
    try {
      const r = await lookup(address);
      pending.current = r;
      setPulledAt(new Date());
      setDeal(await getDeal(r.subject.address).catch(() => null));
      setTarget(r.location ?? null); // map locks on, then onLocked shows the answer
    } catch (e) {
      setScanning(false);
      setBusy(false);
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    }
  }

  function onLocked() {
    setScanning(false);
    setBusy(false);
    setResult(pending.current);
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
      <View style={s.liveRow}>
        <View style={s.dot} />
        <Text style={s.live}>LIVE · CITY OF DETROIT COUNTY RECORDS</Text>
      </View>
      <Text style={ui.note}>Every search pulls the county's sales and deeds the moment you hit GO. Detroit only for now.</Text>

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

      {scanning && <MapScan target={target} address={pending.current?.subject.address} onLocked={onLocked} />}

      {result && (
        <View style={{ gap: 12 }}>
          <View style={s.found}>
            <Text style={s.foundTitle}>PROPERTY FOUND SIR</Text>
            <Text style={s.foundAddr}>{result.subject.address}, Detroit {result.subject.zip}</Text>
          </View>
          {pulledAt && (
            <Text style={[ui.note, { color: C.green }]}>
              Pulled live from county records at {pulledAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
            </Text>
          )}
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
            <Text style={ui.note}>Sales reach county records a few weeks after closing, so the newest ones may not show yet.</Text>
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
            <Text style={ui.note}>
              Uses your buy box. Rehab is a rule of thumb ($40/sq ft, +15% if built before 1950), not an inspection. Walk it before you sign.
            </Text>
          </View>

          <DealPackage result={result} deal={deal} onDeal={setDeal} />

          <View style={ui.card}>
            <Text style={ui.label}>3 · WHO WILL BUY IT</Text>
            <Text style={ui.note}>Investors on recent county deeds near this house. Their phone and email come from your list or what you add.</Text>
            <Buyers result={result} deal={deal} />
          </View>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  live: { color: C.green, fontSize: 11, letterSpacing: 2 },
  liveRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.green },
  searchRow: { flexDirection: "row", gap: 8, marginTop: 6 },
  go: { backgroundColor: C.gold, paddingHorizontal: 20, justifyContent: "center" },
  found: { borderColor: C.gold, borderWidth: 1, backgroundColor: C.card, padding: 18, gap: 4, alignItems: "center" },
  foundTitle: { color: C.hot, fontSize: 22, fontWeight: "900", letterSpacing: 4 },
  foundAddr: { color: C.ink, fontSize: 14, letterSpacing: 2 },
  big: { color: C.hot, fontSize: 28, fontWeight: "800" },
  comp: { color: C.ink, fontSize: 12, opacity: 0.8 },
});
