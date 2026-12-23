import { useEffect, useState } from "react";
import { ActivityIndicator, Linking, Pressable, Text, View } from "react-native";
import { C, ui } from "../theme";
import { findBuyers, money, saveNetworkContact, type FoundBuyer, type FoundBuyers } from "../data";
import { niceDate } from "../format";
import { useScreenshotMode } from "../privacy";

const TIERS: [FoundBuyer["tier"] | "all", string][] = [
  ["all", "All"],
  ["entry", "Under $100k"],
  ["mid", "$100k-$500k"],
  ["upper", "$500k-$1M"],
  ["luxury", "$1M+"],
];

/**
 * FIND BUYERS (Buyer Engine, Phase 1): active cash buyers in the user's markets, found in county deed records,
 * each with the buy box inferred from what they bought. Investors see it as evidence of who buys what at what price;
 * wholesalers can add a buyer to their list. Nothing here contacts anyone.
 */
export default function FindBuyers({ wholesale, onAdded }: { wholesale: boolean; onAdded?: () => void }) {
  const hide = useScreenshotMode();
  const [tier, setTier] = useState<FoundBuyer["tier"] | "all">("all");
  const [market, setMarket] = useState<string | undefined>(undefined);
  const [res, setRes] = useState<FoundBuyers | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [added, setAdded] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setRes(null);
    setErr(null);
    findBuyers(tier === "all" ? undefined : tier, market)
      .then((r) => setRes({ ...r, buyers: Array.isArray(r?.buyers) ? r.buyers : [] }))
      .catch((e) => setErr(e instanceof Error ? e.message : "Buyers didn't load."));
  }, [tier, market]);
  const shown = market ?? res?.market;

  async function add(b: FoundBuyer) {
    try {
      await saveNetworkContact({
        name: b.name,
        strategy: "buyer",
        zips: b.purchases.map((p) => p.zip).filter((z, i, a) => a.indexOf(z) === i).slice(0, 10),
        max_price: Math.max(...b.purchases.filter((p) => (p.parcels ?? 1) === 1).map((p) => p.price), 0) || null,
        notes: b.card,
        source: "county deed records",
        market: shown ?? "detroit",
        market_key: b.key,
      });
      setAdded({ ...added, [b.key]: true });
      onAdded?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't add that buyer.");
    }
  }

  return (
    <View style={{ gap: 12 }}>
      <Text style={ui.note}>
        {wholesale
          ? "Companies and people buying in your markets right now, from county deed records. Add the ones that fit to your buyers, then find their contact with the research links."
          : "Who is buying in your markets right now and what they pay, from county deed records: the buyers your finished houses would sell to."}
      </Text>
      {res?.markets && res.markets.length > 1 && (
        <View style={[ui.row, { flexWrap: "wrap" }]}>
          {res.markets.map((m) => (
            <Pressable key={m.key} style={[ui.chip, shown === m.key && ui.chipOn]} onPress={() => setMarket(m.key)} accessibilityRole="tab" accessibilityState={{ selected: shown === m.key }}>
              <Text style={[ui.chipText, shown === m.key && ui.chipOnText]}>{m.label}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <View style={[ui.row, { flexWrap: "wrap" }]}>
        {TIERS.map(([k, l]) => (
          <Pressable key={k} style={[ui.chip, tier === k && ui.chipOn]} onPress={() => setTier(k)} accessibilityRole="tab" accessibilityState={{ selected: tier === k }}>
            <Text style={[ui.chipText, tier === k && ui.chipOnText]}>{l}</Text>
          </Pressable>
        ))}
      </View>
      {err && <Text style={ui.error}>{err}</Text>}
      {!res && !err && <ActivityIndicator color={C.gold} />}
      {res && res.buyers.length === 0 && <Text style={ui.note}>{res.note ?? "No active buyers found in your markets at this price yet. The list refreshes every night."}</Text>}
      {res && res.buyers.length > 0 && res.note && <Text style={ui.note}>{res.note}</Text>}
      {res?.buyers.map((b) => (
        <View key={b.key} style={ui.card}>
          <Pressable onPress={() => setOpen(open === b.key ? null : b.key)} accessibilityRole="button">
            <View style={ui.between}>
              <Text style={{ color: C.ink, fontSize: 16, fontWeight: "700", flex: 1 }}>{hide ? "Buyer (hidden)" : b.name}</Text>
              <Text style={[ui.chipText, { color: C.gold }]}>Fit {b.fit}</Text>
            </View>
            <Text style={ui.body}>{b.card}</Text>
            {b.why.length > 0 && <Text style={[ui.note, { color: C.gold }]}>{b.why.join(" · ")}</Text>}
          </Pressable>
          {open === b.key && (
            <View style={[ui.divider, { gap: 4 }]}>
              <Text style={ui.label}>Latest purchases</Text>
              {b.purchases.map((p) => (
                <Text key={p.address + p.saleDate} style={ui.note}>
                  {niceDate(p.saleDate)} · {hide ? "address hidden" : p.address} {p.zip} ·{" "}
                  {(p.parcels ?? 1) > 1 ? `${p.parcels} houses on one deed, ${money(p.price)} recorded` : money(p.price)}
                  {p.resoldAt ? ` · resold ${niceDate(p.resoldAt)}${p.resoldPrice ? ` for ${money(p.resoldPrice)}` : ""}` : ""}
                </Text>
              ))}
              <Text style={[ui.note, { fontSize: 12 }]}>{res.source ?? "County deed records"} · checked {niceDate(b.asOf.slice(0, 10))}</Text>
              <View style={[ui.row, { flexWrap: "wrap", marginTop: 6 }]}>
                {b.research.map((l) => (
                  <Pressable accessibilityRole="button" key={l.url} style={[ui.ghost, ui.small]} onPress={() => Linking.openURL(l.url)}>
                    <Text style={ui.ghostText}>{l.label}</Text>
                  </Pressable>
                ))}
                {wholesale && (
                  <Pressable accessibilityRole="button" style={[ui.button, ui.small]} disabled={added[b.key]} onPress={() => add(b)}>
                    <Text style={ui.buttonText}>{added[b.key] ? "Added" : "Add to my buyers"}</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}
        </View>
      ))}
      {res && res.buyers.length > 0 && (
        <Text style={[ui.note, { fontSize: 12 }]}>From county deed records, last 24 months. Market evidence only: Acq.Desk doesn't contact these buyers for you.</Text>
      )}
    </View>
  );
}
