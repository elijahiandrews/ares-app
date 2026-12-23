import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { C, ui } from "../theme";
import { addRental, listRentals, money, removeRental, type Rental, type Rentals as RentalsList } from "../data";
import { niceDate } from "../format";
import { useNav } from "../nav";
import { useScreenshotMode } from "../privacy";

const TIER_LABEL: Record<"entry" | "mid" | "upper" | "luxury", string> = {
  entry: "under $100k",
  mid: "$100k-$500k",
  upper: "$500k-$1M",
  luxury: "$1M+",
};

/**
 * MY RENTALS (Scale Plan 10M §7.1): a landlord's houses, each valued from the same county sales and math as an
 * analysis, with the comps behind the number, the ZIP's price trend and how many active cash buyers work there.
 * Free plan keeps 20 (checked in the database); paid plans keep as many as they own. Numbers refresh when the
 * county's do: nothing here emails or pushes.
 */
export default function Rentals() {
  const nav = useNav();
  const hide = useScreenshotMode();
  const [res, setRes] = useState<RentalsList | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [zip, setZip] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [capHit, setCapHit] = useState(false);

  const load = useCallback(() => {
    setErr(null);
    listRentals()
      .then(setRes)
      .catch((e) => setErr(e instanceof Error ? e.message : "Your rentals didn't load."));
  }, []);
  useEffect(load, [load, nav.version]);

  async function add() {
    if (!address.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      await addRental(address.trim(), zip.trim());
      setAddress("");
      setZip("");
      nav.toast("Rental added");
      load();
    } catch (e) {
      const m = e instanceof Error ? e.message : "That rental didn't save.";
      setCapHit(/free plan keeps up to/i.test(m));
      setErr(m);
    } finally {
      setBusy(false);
    }
  }

  async function drop(r: Rental) {
    try {
      await removeRental(r.id);
      setRes((cur) => (cur ? { ...cur, rentals: cur.rentals.filter((x) => x.id !== r.id), limit: { ...cur.limit, count: cur.limit.count - 1 } } : cur));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That rental wasn't removed.");
    }
  }

  const full = !!res && res.limit.cap != null && res.limit.count >= res.limit.cap;

  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 4 }}>
        <Text style={ui.label}>My rentals</Text>
        <Text style={ui.note}>
          What each of your rentals would sell for fixed up, from county sales, plus the price trend in its ZIP and how many cash buyers work there.
          {res?.limit.cap != null ? ` ${res.limit.count} of ${res.limit.cap} on the free plan.` : ""}
        </Text>
      </View>

      <View style={ui.card}>
        <Text style={ui.label}>Add a rental</Text>
        <TextInput accessibilityLabel="House number and street"
          style={ui.input}
          placeholder="House number and street, like 123 Main St"
          placeholderTextColor={C.muted}
          value={address}
          onChangeText={setAddress}
          editable={!busy && !full}
          onSubmitEditing={add}
          autoCapitalize="words"
        />
        <View style={ui.row}>
          <TextInput accessibilityLabel="ZIP (needed outside Detroit)"
            style={[ui.input, { flex: 1 }]}
            placeholder="ZIP (needed outside Detroit)"
            placeholderTextColor={C.muted}
            value={zip}
            onChangeText={(t) => setZip(t.replace(/\D/g, "").slice(0, 5))}
            keyboardType="number-pad"
            editable={!busy && !full}
          />
          <Pressable style={[ui.button, ui.small, { flex: 1 }]} onPress={add} disabled={busy || full || !address.trim()} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>Add</Text>}
          </Pressable>
        </View>
        {full && <Text style={ui.note}>The free plan keeps up to {res!.limit.cap} rentals. Desk keeps as many as you own.</Text>}
        {(full || capHit) && (
          <Pressable onPress={() => nav.go({ tab: "billing" })} accessibilityRole="link">
            <Text style={[ui.note, { color: C.gold }]}>See plans →</Text>
          </Pressable>
        )}
      </View>

      {err && <Text style={ui.error}>{err}</Text>}
      {!res && !err && <ActivityIndicator color={C.gold} />}
      {res && res.rentals.length === 0 && <Text style={ui.note}>No rentals yet. Add one above to see what it's worth today.</Text>}
      {res?.countyAsOf && <Text style={ui.note}>The county was slow, so these use its records from {niceDate(res.countyAsOf.slice(0, 10))}.</Text>}

      {res?.rentals.map((r) => {
        const v = "note" in r.value ? null : r.value;
        const noValue = "note" in r.value ? r.value.note : null;
        return (
          <View key={r.id} style={ui.card}>
            <Pressable onPress={() => setOpen(open === r.id ? null : r.id)} accessibilityRole="button">
              <View style={ui.between}>
                <Text style={{ color: C.ink, fontSize: 16, fontWeight: "700", flex: 1 }}>{hide ? "Address hidden" : r.address} {r.zip}</Text>
                {v && <Text style={[ui.chipText, { color: C.gold }]}>{v.confidence === "thin" ? "Few sales" : "County sales"}</Text>}
              </View>
              {v ? (
                <>
                  <Text style={ui.big}>
                    {money(v.lowArv)}–{money(v.highArv)}
                  </Text>
                  <Text style={ui.note}>Fixed-up value, from {v.compsCount} renovated sale{v.compsCount === 1 ? "" : "s"} in {r.zip}.{v.asIsMedian ? ` Investors paid a median ${money(v.asIsMedian)} as-is here.` : ""}</Text>
                </>
              ) : (
                <Text style={ui.note}>{noValue}</Text>
              )}
              {r.trendLine && <Text style={ui.body}>{r.trendLine}</Text>}
              {r.buyers.active > 0 && (
                <Text style={[ui.note, { color: C.gold }]}>
                  {r.buyers.active} active cash buyer{r.buyers.active === 1 ? "" : "s"} work {r.zip}
                  {(Object.keys(TIER_LABEL) as (keyof typeof TIER_LABEL)[]).filter((t) => r.buyers.byTier[t] > 0).map((t) => ` · ${r.buyers.byTier[t]} ${TIER_LABEL[t]}`).join("")}
                </Text>
              )}
            </Pressable>
            {open === r.id && (
              <View style={[ui.divider, { gap: 4 }]}>
                {v && v.comps.length > 0 && <Text style={ui.label}>The sales behind it</Text>}
                {v?.comps.map((c) => (
                  <Text key={c.address + c.saleDate} style={ui.note}>
                    {niceDate(c.saleDate)} · {hide ? "address hidden" : c.address} · {money(c.price)}
                    {c.sqft ? ` · ${c.sqft.toLocaleString("en-US")} sq ft` : ""}
                  </Text>
                ))}
                {r.source && <Text style={[ui.note, { fontSize: 12 }]}>{r.source} · checked {niceDate(res.checkedAt.slice(0, 10))}</Text>}
                <View style={[ui.row, { flexWrap: "wrap", marginTop: 6 }]}>
                  {r.covered && (
                    <Pressable style={[ui.button, ui.small]} onPress={() => nav.go({ tab: "search", address: r.zip ? `${r.address}, ${r.zip}` : r.address })} accessibilityRole="button">
                      <Text style={ui.buttonText}>What would a cash buyer pay?</Text>
                    </Pressable>
                  )}
                  <Pressable style={[ui.ghost, ui.small]} onPress={() => drop(r)} accessibilityRole="button">
                    <Text style={ui.ghostText}>Remove</Text>
                  </Pressable>
                </View>
                {r.covered && <Text style={[ui.note, { fontSize: 12 }]}>Opens a full analysis of this house (counts as one of today's analyses).</Text>}
              </View>
            )}
          </View>
        );
      })}
      {res && res.rentals.length > 0 && (
        <Text style={[ui.note, { fontSize: 12 }]}>Values come from county sales and refresh when the county's records do. They are estimates, not appraisals.</Text>
      )}
    </View>
  );
}
