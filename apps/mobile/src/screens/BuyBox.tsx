import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Switch, Text, TextInput, View } from "react-native";
import { boxFromProfile, fitsBuyBox, maxOffer } from "@ares/engine";
import { money } from "../data";
import { useNav } from "../nav";
import { supabase, type Profile } from "../supabase";
import { C, ui } from "../theme";

type Mode = "investor" | "homebuyer";
type Priced = { id: string; arv_low: number; rehab: number | null; sqft: number | null; comps: number | null; max_offer: number | null; fits_box: boolean | null; price_note: string | null };

const digits = (s: string) => s.replace(/[^\d]/g, "");
const int = (s: string) => (digits(s) ? Number(digits(s)) : null);
const show = (n: number | null | undefined) => (n == null ? "" : String(n));

/**
 * BUY BOX: what the agents look for. Investor mode works out MAO from your % and profit target;
 * homebuyer mode keeps offers at or under fair value and inside your budget. Saving re-checks every lead.
 */
export default function BuyBox() {
  const nav = useNav();
  const p = nav.profile;
  const [f, setF] = useState({
    mode: (p.mode ?? "investor") as Mode,
    pct: String(Math.round(Number(p.buyer_percent_of_arv || 0.7) * 100)),
    profit: show(p.min_fee ?? 10000),
    priceMin: show(p.price_min),
    priceMax: show(p.price_max),
    budget: show(p.max_budget),
    sqftMin: show(p.sqft_min),
    sqftMax: show(p.sqft_max),
    yearMin: show(p.year_built_min),
    offMarket: !!p.off_market,
    markets: (p.markets ?? []).join(", "),
  });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const [leads, setLeads] = useState<Priced[] | null>(null);
  const [unpriced, setUnpriced] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  // every lead the Analyst has valued, for the live preview
  useEffect(() => {
    (async () => {
      const rows: Priced[] = [];
      for (let from = 0; from < 100000; from += 1000) {
        const { data } = await supabase
          .from("leads")
          .select("id, arv_low, rehab, sqft, comps, max_offer, fits_box, price_note")
          .not("priced_at", "is", null)
          .not("arv_low", "is", null)
          .neq("status", "dismissed")
          .order("id")
          .range(from, from + 999);
        rows.push(...((data ?? []) as Priced[]));
        if (!data || data.length < 1000) break;
      }
      const { count } = await supabase.from("leads").select("id", { count: "exact", head: true }).is("priced_at", null).neq("status", "dismissed");
      setLeads(rows);
      setUnpriced(count ?? 0);
    })().catch(() => setLeads([]));
  }, [nav.version]);

  // the buy box as typed, in the same shape the agents use
  const profile = useMemo(() => {
    const pct = int(f.pct);
    return {
      ...p,
      mode: f.mode,
      buyer_percent_of_arv: pct && pct > 1 && pct <= 100 ? pct / 100 : p.buyer_percent_of_arv,
      min_fee: int(f.profit) ?? 0,
      price_min: int(f.priceMin),
      price_max: int(f.priceMax),
      max_budget: int(f.budget),
      sqft_min: int(f.sqftMin),
      sqft_max: int(f.sqftMax),
      year_built_min: int(f.yearMin),
      off_market: f.offMarket,
      markets: f.markets.split(/[,\s]+/).filter((z) => /^\d{5}$/.test(z)),
    };
  }, [f, p]);

  const scored = useMemo(() => {
    if (!leads) return null;
    const box = boxFromProfile(profile);
    return leads.map((l) => {
      const mo = maxOffer(l.arv_low, l.rehab ?? 0, box).maxOffer;
      const v = fitsBuyBox({ maxOffer: mo, comps: l.comps ?? 0, sqft: l.sqft ?? 0 }, box);
      return { id: l.id, max_offer: mo, fits_box: v.fits, price_note: v.why, before: l };
    });
  }, [leads, profile]);
  const fit = scored?.filter((x) => x.fits_box) ?? [];
  const offers = fit.map((x) => x.max_offer).sort((a, b) => a - b);
  const typical = offers.length ? offers[Math.floor(offers.length / 2)] : null;
  // the top reasons houses miss, so the user knows which number to move
  const misses = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of scored ?? []) if (!x.fits_box) {
      const k = /under your .* minimum/.test(x.price_note) && /Max offer/.test(x.price_note) ? "Max offer under your lowest price"
        : /over your .* limit/.test(x.price_note) ? "Max offer over your highest price"
        : /sq ft is under/.test(x.price_note) ? "Smaller than your minimum size"
        : /sq ft is over/.test(x.price_note) ? "Bigger than your maximum size"
        : /eat the whole/.test(x.price_note) ? "Repairs leave no room for your profit"
        : /Too few/.test(x.price_note) ? "Too few sales nearby to value"
        : "Other";
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  }, [scored]);

  async function save() {
    setBusy(true);
    setMsg(null);
    const patch = {
      mode: profile.mode,
      buyer_percent_of_arv: profile.buyer_percent_of_arv,
      min_fee: profile.min_fee,
      price_min: profile.price_min,
      price_max: profile.price_max,
      max_budget: profile.max_budget,
      sqft_min: profile.sqft_min,
      sqft_max: profile.sqft_max,
      year_built_min: profile.year_built_min,
      off_market: profile.off_market,
      markets: profile.markets,
    };
    const { data, error } = await supabase.from("profiles").update(patch).eq("id", p.id).select("*").single();
    if (error || !data) {
      setBusy(false);
      return setMsg("Couldn't save. Check the numbers and try again.");
    }
    // re-check every valued lead with the new box (only the ones that changed)
    const changed = (scored ?? [])
      .filter((x) => x.max_offer !== x.before.max_offer || x.fits_box !== x.before.fits_box || x.price_note !== x.before.price_note)
      .map(({ id, max_offer, fits_box, price_note }) => ({ id, max_offer, fits_box, price_note }));
    for (let i = 0; i < changed.length; i += 1000) {
      const r = await supabase.rpc("rescore_leads", { rows: changed.slice(i, i + 1000) });
      if (r.error) {
        setBusy(false);
        return setMsg("Saved your buy box, but couldn't re-check your leads. Your agents will pick it up on their next run.");
      }
    }
    nav.setProfile(data as Profile);
    setBusy(false);
    setMsg(`Saved. ${fit.length.toLocaleString("en-US")} of your valued leads fit. Your agents use this from their next check-in.`);
    nav.toast(`Buy box saved: ${fit.length.toLocaleString("en-US")} leads fit`);
    nav.touch();
  }

  const field = (label: string, key: keyof typeof f, hint?: string, prefix?: string) => (
    <View style={{ gap: 4, flex: 1, minWidth: 140 }}>
      <Text style={ui.note}>{label}</Text>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        {prefix && <Text style={{ color: C.muted, fontSize: 16, marginRight: 6 }}>{prefix}</Text>}
        <TextInput
          style={[ui.input, { flex: 1 }]}
          value={String(f[key])}
          onChangeText={(t) => set({ [key]: key === "markets" ? t : digits(t) } as Partial<typeof f>)}
          keyboardType={key === "markets" ? "numbers-and-punctuation" : "number-pad"}
          placeholder={hint}
          placeholderTextColor={C.muted}
          accessibilityLabel={label}
        />
      </View>
    </View>
  );
  const chip = (value: Mode, label: string, sub: string) => (
    <Pressable
      key={value}
      onPress={() => set({ mode: value })}
      style={[ui.card, { flex: 1, minWidth: 200, gap: 2 }, f.mode === value && { borderColor: C.gold, borderWidth: 2, backgroundColor: C.tint }]}
      accessibilityRole="radio"
      accessibilityState={{ selected: f.mode === value }}
    >
      <Text style={{ color: C.ink, fontWeight: "800", fontSize: 16 }}>{label}</Text>
      <Text style={ui.note}>{sub}</Text>
    </Pressable>
  );

  const preview = (
    <View style={[ui.card, { gap: 8, borderColor: C.gold }]}>
      <Text style={ui.label}>WHAT THIS BUY BOX CATCHES</Text>
      {scored === null ? (
        <ActivityIndicator color={C.gold} />
      ) : scored.length === 0 ? (
        <Text style={ui.note}>Your Analyst hasn't valued any leads yet. Once it does, you'll see here how many fit.</Text>
      ) : (
        <>
          <Text style={{ color: C.hot, fontSize: 34, fontWeight: "800" }}>
            {fit.length.toLocaleString("en-US")}
            <Text style={{ color: C.muted, fontSize: 16, fontWeight: "600" }}> of {scored.length.toLocaleString("en-US")} valued leads</Text>
          </Text>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: C.sunk, overflow: "hidden" }}>
            <View style={{ height: 8, width: `${Math.round((fit.length / scored.length) * 100)}%`, backgroundColor: C.gold }} />
          </View>
          {typical != null && <Text style={ui.body}>Typical max offer: {money(typical)}</Text>}
          {misses.length > 0 && (
            <View style={{ gap: 2, marginTop: 4 }}>
              <Text style={[ui.note, { fontWeight: "700" }]}>Why the rest miss</Text>
              {misses.map(([k, n]) => (
                <Text key={k} style={ui.note}>
                  {n.toLocaleString("en-US")} · {k}
                </Text>
              ))}
            </View>
          )}
          {unpriced > 0 && <Text style={[ui.note, { fontSize: 12 }]}>{unpriced.toLocaleString("en-US")} more leads are waiting to be valued; they're checked against this as the Analyst gets to them.</Text>}
        </>
      )}
    </View>
  );

  return (
    <View style={{ gap: 14 }}>
      {!nav.wide && (
        <Pressable onPress={() => nav.go({ tab: "me" })} hitSlop={10}>
          <Text style={{ color: C.gold, fontWeight: "700" }}>‹ Settings</Text>
        </Pressable>
      )}
      <Text style={ui.h1}>Buy box</Text>
      <Text style={ui.note}>What your agents look for. Only houses that fit go into your pipeline, and every max offer uses these numbers.</Text>

      <View style={{ flexDirection: nav.wide ? "row" : "column", gap: 14, alignItems: "flex-start" }}>
        <View style={{ flex: 1.5, gap: 14, alignSelf: "stretch" }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            {chip("investor", "Investor", "Flip or rent. Max offer = fixed-up value × your % − repairs − your profit.")}
            {chip("homebuyer", "First-time homebuyer", "Buying a home to live in. Offers stay at or under fair value and inside your budget.")}
          </View>

          {f.mode === "investor" ? (
            <View style={[ui.card, { gap: 10 }]}>
              <Text style={ui.label}>YOUR NUMBERS</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                {field("Max offer % of fixed-up value", "pct", "70")}
                {field("Your profit per deal", "profit", "10000", "$")}
              </View>
              <Text style={ui.note}>The 70% rule is common. Lower it, or raise your profit, to be pickier.</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                {field("Lowest price you'll pay", "priceMin", "No minimum", "$")}
                {field("Highest price you'll pay", "priceMax", "No limit", "$")}
              </View>
            </View>
          ) : (
            <View style={[ui.card, { gap: 10 }]}>
              <Text style={ui.label}>YOUR BUDGET</Text>
              {field("The most you can spend", "budget", "No limit", "$")}
              <Text style={ui.note}>Your agents suggest offers at or under each home's fair value (fixed-up value minus repairs), never above your budget. Talk to a lender about what you can borrow.</Text>
              <View style={[ui.between, { marginTop: 4 }]}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ color: C.ink, fontWeight: "700" }}>Include owners who haven't listed</Text>
                  <Text style={ui.note}>Off by default. When on, Scout also finds homes from public records whose owners might sell.</Text>
                </View>
                <Switch value={f.offMarket} onValueChange={(v) => set({ offMarket: v })} trackColor={{ true: C.gold, false: C.line }} accessibilityLabel="Include off-market owners" />
              </View>
            </View>
          )}

          <View style={[ui.card, { gap: 10 }]}>
            <Text style={ui.label}>THE HOUSE</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
              {field("Smallest (sq ft)", "sqftMin", "Any")}
              {field("Largest (sq ft)", "sqftMax", "Any")}
              {field("Built in or after", "yearMin", "Any year")}
            </View>
          </View>

          <View style={[ui.card, { gap: 10 }]}>
            <Text style={ui.label}>WHERE</Text>
            {field("Your ZIP codes", "markets", "48202, 48206")}
            <Text style={ui.note}>Scout scans these every day. Detroit only for now.</Text>
          </View>
        </View>

        <View style={{ flex: 1, gap: 14, alignSelf: "stretch" }}>
          {preview}
          {msg && <Text style={[ui.note, { color: msg.startsWith("Saved.") ? C.green : C.red }]}>{msg}</Text>}
          <Pressable style={ui.button} onPress={save} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>SAVE BUY BOX</Text>}
          </Pressable>
          <Text style={[ui.note, { fontSize: 12 }]}>Deals already in your pipeline stay put. Leads that fit after a change join it on your agents' next check-in.</Text>
        </View>
      </View>
    </View>
  );
}
