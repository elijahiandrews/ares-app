import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Switch, Text, TextInput, View } from "react-native";
import { boxFromProfile, maxOffer } from "@ares/engine";
import { money } from "../data";
import MaxOfferBar from "../MaxOfferBar";
import { PageHeader, Segmented } from "../PageHeader";
import { useNav } from "../nav";
import { supabase, type Profile } from "../supabase";
import { C, ui } from "../theme";

type Mode = "investor" | "wholesaler" | "homebuyer";
/** The `lookup` function's box_preview answer: the server scores every valued lead (Scale Plan fix C). */
type Preview = { total: number; fit: number; typical: number | null; misses: [string, number][]; waiting: number };

async function lookup<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T & { error?: string }>("lookup", { body });
  if (data && (data as { error?: string }).error) throw new Error((data as { error?: string }).error);
  if (error || !data) throw new Error("Couldn't reach your leads just now.");
  return data;
}

/** The made-up house the bar shows: the same one the setup example uses. */
const EXAMPLE_ARV = 200000;

const digits = (s: string) => s.replace(/[^\d]/g, "");
const int = (s: string) => (digits(s) ? Number(digits(s)) : null);
const show = (n: number | null | undefined) => (n == null ? "" : String(n));

/**
 * BUY BOX: what the agents look for. Investor mode works out MAO from your % (no profit target since Dec 7); wholesaler mode
 * the same with your assignment fee;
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
  const [pv, setPv] = useState<Preview | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [zipDraft, setZipDraft] = useState("");

  // the buy box as typed, in the same shape the agents use
  const profile = useMemo(() => {
    const pct = int(f.pct);
    return {
      ...p,
      mode: f.mode,
      buyer_percent_of_arv: pct && pct > 1 && pct <= 100 ? pct / 100 : p.buyer_percent_of_arv,
      // investors have no profit target (Dec 7); min_fee only carries a wholesaler's assignment fee
      min_fee: f.mode === "wholesaler" ? (int(f.profit) ?? 0) : 0,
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

  // one made-up house through the engine's own max offer math (the same example setup uses), for the bar
  const example = useMemo(() => {
    if (profile.mode === "homebuyer") return null;
    const box = boxFromProfile(profile, "heavy");
    return maxOffer(EXAMPLE_ARV, 1200 * (box.rehabPerSqft ?? 0), box);
  }, [profile]);

  // live preview: the server scores every valued lead against the box as typed, shortly after typing stops
  const draft = useMemo(
    () => ({
      mode: profile.mode,
      buyer_percent_of_arv: profile.buyer_percent_of_arv,
      min_fee: profile.min_fee,
      price_min: profile.price_min,
      price_max: profile.price_max,
      max_budget: profile.max_budget,
      sqft_min: profile.sqft_min,
      sqft_max: profile.sqft_max,
      year_built_min: profile.year_built_min,
    }),
    [profile],
  );
  const draftKey = JSON.stringify(draft);
  useEffect(() => {
    let live = true;
    setChecking(true);
    const t = setTimeout(() => {
      lookup<Preview>({ action: "box_preview", box: draft })
        .then((r) => live && setPv(typeof r?.total === "number" ? { ...r, fit: r.fit ?? 0, misses: Array.isArray(r.misses) ? r.misses : [], waiting: r.waiting ?? 0 } : { total: 0, fit: 0, typical: null, misses: [], waiting: 0 }))
        .catch(() => live && setPv((old) => old ?? { total: 0, fit: 0, typical: null, misses: [], waiting: 0 }))
        .finally(() => live && setChecking(false));
    }, 450);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, nav.version]);
  const scored = pv ? { length: pv.total } : null;
  const fit = { length: pv?.fit ?? 0 };
  const typical = pv?.typical ?? null;
  const misses = pv?.misses ?? [];
  const unpriced = pv?.waiting ?? 0;

  async function save() {
    setBusy(true);
    setMsg(null);
    const patch = {
      mode: profile.mode,
      // wholesalers always use the wholesale strategy; switching back to investor goes to fix and flip
      ...(profile.mode === "wholesaler" ? { strategy: "wholesale" } : p.strategy === "wholesale" ? { strategy: "flip" } : {}),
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
    // the server re-checks every valued lead against the saved box and saves the ones that changed
    let fits = fit.length;
    try {
      fits = (await lookup<{ fit: number }>({ action: "box_rescore" })).fit;
    } catch {
      nav.setProfile(data as Profile);
      setBusy(false);
      return setMsg("Saved your buy box, but couldn't re-check your leads. Your agents will pick it up on their next run.");
    }
    nav.setProfile(data as Profile);
    setBusy(false);
    setMsg(`Saved. ${fits.toLocaleString("en-US")} of your valued leads fit. Your agents use this from their next check-in.`);
    nav.toast(`Buy box saved: ${fits.toLocaleString("en-US")} leads fit`);
    nav.touch();
  }

  const field = (label: string, key: keyof typeof f, hint?: string, prefix?: string) => (
    <View style={{ gap: 4, flex: 1, minWidth: 140 }}>
      <Text style={ui.note}>{label}</Text>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        {prefix && <Text style={{ color: C.muted, fontSize: 16, marginRight: 6 }}>{prefix}</Text>}
        <TextInput
          style={[ui.input, { flex: 1, minWidth: 0 }]}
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
      <View style={ui.between}>
        <Text style={ui.label}>What this buy box catches</Text>
        {checking && scored !== null && <ActivityIndicator size="small" color={C.gold} />}
      </View>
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

  if (f.mode !== "homebuyer") {
    const small = !nav.wide;
    // the wide layout, to the redesign's mockup: how you buy, where, your numbers, your budget, the house; the catch on the right
    const zips = f.markets.split(/[,\s]+/).filter((z) => /^\d{5}$/.test(z));
    const tile = [ui.card, { borderRadius: small ? 24 : 28, padding: small ? 20 : 28, gap: 14 }];
    const h2 = { color: C.ink, fontSize: 20, fontWeight: "700" as const };
    const sub = { color: C.muted, fontSize: 14, lineHeight: 20 };
    const owner = p.team?.role !== "member";
    const addZip = () => {
      const z = zipDraft.trim();
      if (/^\d{5}$/.test(z) && !zips.includes(z)) set({ markets: [...zips, z].join(", ") });
      setZipDraft("");
    };
    const worst = Math.max(1, ...misses.map(([, n]) => n));
    return (
      <View style={{ gap: 24 }}>
        <PageHeader above="Buy box" title="Tell your agents what a deal is." sub={small ? undefined : "Set it once. Scout, Analyst and Offer use it on every house from their next check-in."} />
        {small && scored !== null && scored.length > 0 && (
          <View style={{ backgroundColor: C.hero, borderColor: C.heroLine, borderWidth: 1, borderRadius: 24, padding: 20, gap: 4 }}>
            <Text style={{ color: C.gold, fontSize: 13, fontWeight: "700" }}>What this buy box catches</Text>
            <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 10 }}>
              <Text style={{ color: C.ink, fontSize: 56, lineHeight: 60, fontWeight: "800", letterSpacing: -2.2 }}>{fit.length.toLocaleString("en-US")}</Text>
              <Text style={{ color: C.muted, fontSize: 14, paddingBottom: 10, flex: 1 }}>of your {scored.length.toLocaleString("en-US")} valued leads fit</Text>
            </View>
          </View>
        )}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16, alignItems: "flex-start" }}>
          <View style={{ flexGrow: 2, flexShrink: 1, flexBasis: 560, minWidth: 0, gap: 16 }}>
            <View style={[tile, { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }]}>
              <View style={{ flexShrink: 1, gap: 4 }}>
                <Text accessibilityRole="header" style={h2}>How you buy</Text>
                <Text style={sub}>Wholesaler mode also takes your assignment fee off the max offer.</Text>
              </View>
              <Segmented options={[["investor", "Investor"], ["wholesaler", "Wholesaler"]] as const} value={f.mode === "wholesaler" ? "wholesaler" : "investor"} onChange={(m) => set({ mode: m })} />
            </View>

            <View style={tile}>
              <View style={{ gap: 4 }}>
                <Text accessibilityRole="header" style={h2}>Where</Text>
                <Text style={sub}>Scout scans these ZIP codes every day.</Text>
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                {zips.map((z) => (
                  <Pressable key={z} onPress={() => set({ markets: zips.filter((x) => x !== z).join(", ") })} accessibilityRole="button" accessibilityLabel={`Remove ZIP ${z}`} style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: C.sunk, borderWidth: 1, borderColor: C.line }}>
                    <Text style={{ color: C.ink, fontSize: 14, fontWeight: "600" }}>{z}</Text>
                    <Text style={{ color: C.muted, fontSize: 14 }}>×</Text>
                  </Pressable>
                ))}
                <TextInput
                  style={[ui.input, { width: 130, height: 40, paddingVertical: 0, borderRadius: 20 }]}
                  value={zipDraft}
                  onChangeText={(t) => setZipDraft(digits(t).slice(0, 5))}
                  onSubmitEditing={addZip}
                  onBlur={addZip}
                  keyboardType="number-pad"
                  placeholder="Add a ZIP"
                  placeholderTextColor={C.muted}
                  accessibilityLabel="Add a ZIP code"
                />
              </View>
            </View>

            <View style={tile}>
              <Text accessibilityRole="header" style={h2}>Your numbers</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                {field(f.mode === "wholesaler" ? "Buyers' % of fixed-up value" : "Max offer % of fixed-up value", "pct", "70")}
                {f.mode === "wholesaler" && field("Your assignment fee per deal", "profit", "10000", "$")}
              </View>
              <View style={{ backgroundColor: C.hero, borderColor: C.heroLine, borderWidth: 1, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 16 }}>
                <Text style={{ color: C.ink, fontSize: 14, lineHeight: 20 }}>
                  Max offer = fixed-up value × <Text style={{ fontWeight: "700" }}>{Math.round(Number(profile.buyer_percent_of_arv || 0.7) * 100)}%</Text> − repairs{f.mode === "wholesaler" ? " − your assignment fee" : ""}. You approve every max offer before any number goes out.
                </Text>
              </View>
              {example && (
                <View style={{ gap: 8 }}>
                  <Text style={{ color: C.muted, fontSize: 13 }}>On a 1,200 sq ft house worth {money(EXAMPLE_ARV)} fixed up, priced as a full gut (an example, not a real house)</Text>
                  {example.maxOffer > 0 ? (
                    <MaxOfferBar arv={EXAMPLE_ARV} repairs={example.rehab} maxOffer={example.maxOffer} heldLabel={f.mode === "wholesaler" ? "held back by your buyers' % and your fee" : `held back by your ${Math.round(Number(profile.buyer_percent_of_arv || 0.7) * 100)}%`} />
                  ) : (
                    <Text style={ui.note}>Nothing is left to offer after {money(example.rehab)} of repairs, so your agents would skip it.</Text>
                  )}
                </View>
              )}
              {owner && (
                <Pressable onPress={() => nav.go({ tab: "me" })} accessibilityRole="button">
                  <Text style={ui.note}>
                    Repairs per sq ft: ${p.rehab_light ?? 25} light, ${p.rehab_medium ?? 40} medium, ${p.rehab_heavy ?? 60} full gut. <Text style={{ color: C.gold, fontWeight: "700" }}>Change in Settings →</Text>
                  </Text>
                </Pressable>
              )}
            </View>

            <View style={tile}>
              <Text accessibilityRole="header" style={h2}>Your budget</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                {field("Lowest price you will pay", "priceMin", "No minimum", "$")}
                {field("Highest price you will pay", "priceMax", "No limit", "$")}
              </View>
            </View>

            <View style={tile}>
              <Text accessibilityRole="header" style={h2}>The house</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                {field("Smallest (sq ft)", "sqftMin", "Any")}
                {field("Largest (sq ft)", "sqftMax", "Any")}
                {field("Built in or after", "yearMin", "Any year")}
              </View>
            </View>
          </View>

          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 320, minWidth: 0, backgroundColor: C.hero, borderColor: C.heroLine, borderWidth: 1, borderRadius: small ? 24 : 28, padding: small ? 20 : 28, gap: 14 }}>
            <View style={ui.between}>
              <Text style={{ color: C.gold, fontSize: 13, fontWeight: "700" }}>{small ? "Why the rest miss" : "What this buy box catches"}</Text>
              {checking && scored !== null && <ActivityIndicator size="small" color={C.gold} />}
            </View>
            {scored === null ? (
              <ActivityIndicator color={C.gold} />
            ) : scored.length === 0 ? (
              <Text style={{ color: C.ink, fontSize: 15, lineHeight: 22 }}>Your Analyst hasn't valued any leads yet. Once it does, you'll see here how many fit.</Text>
            ) : (
              <>
                {!small && (
                  <View>
                    <Text style={{ color: C.ink, fontSize: 84, lineHeight: 88, fontWeight: "800", letterSpacing: -3.4 }}>{fit.length.toLocaleString("en-US")}</Text>
                    <Text style={{ color: C.muted, fontSize: 15 }}>of your {scored.length.toLocaleString("en-US")} valued leads fit</Text>
                  </View>
                )}
                {typical != null && <Text style={{ color: C.ink, fontSize: 15 }}>Typical max offer: {money(typical)}</Text>}
                {misses.length > 0 && (
                  <View style={{ gap: 10 }}>
                    {!small && <Text style={{ color: C.ink, fontSize: 14, fontWeight: "700" }}>Why the rest miss</Text>}
                    {misses.map(([k, n]) => (
                      <View key={k} style={{ gap: 5 }}>
                        <View style={ui.between}>
                          <Text style={{ color: C.ink, fontSize: 14, flex: 1 }}>{k.charAt(0).toUpperCase() + k.slice(1)}</Text>
                          <Text style={{ color: C.ink, fontSize: 14, fontWeight: "700" }}>{n.toLocaleString("en-US")}</Text>
                        </View>
                        <View style={{ height: 4, borderRadius: 2, backgroundColor: C.heroLine, overflow: "hidden" }}>
                          <View style={{ height: 4, width: `${Math.max(3, Math.round((n / worst) * 100))}%`, backgroundColor: C.gold, opacity: 0.55 }} />
                        </View>
                      </View>
                    ))}
                  </View>
                )}
                {unpriced > 0 && <Text style={{ color: C.muted, fontSize: 13, lineHeight: 19 }}>{unpriced.toLocaleString("en-US")} more leads are waiting to be valued.</Text>}
              </>
            )}
            {msg && <Text style={[ui.note, { color: msg.startsWith("Saved.") ? C.green : C.red }]}>{msg}</Text>}
            {owner ? (
              <Pressable style={ui.button} onPress={save} disabled={busy} accessibilityRole="button">
                {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>Save buy box</Text>}
              </Pressable>
            ) : (
              <Text style={ui.note}>This is {p.team?.owner_email ?? "the account owner"}'s buy box. Only the owner changes it.</Text>
            )}
            <Text style={{ color: C.muted, fontSize: 13, lineHeight: 19 }}>The count updates as you type. Nothing changes for your agents until you save. Deals already in your pipeline stay put.</Text>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={{ gap: 14 }}>
      {!nav.wide && (
        <Pressable accessibilityRole="button" onPress={() => nav.go({ tab: "me" })} hitSlop={10}>
          <Text style={{ color: C.gold, fontWeight: "700" }}>‹ Settings</Text>
        </Pressable>
      )}
      {nav.wide ? (
        <View style={{ gap: 10, marginBottom: 6 }}>
          <Text style={{ color: C.gold, fontSize: 13, fontWeight: "600" }}>Buy box</Text>
          <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 56, lineHeight: 58, fontWeight: "800", letterSpacing: -2 }}>What your agents look for.</Text>
          <Text style={{ color: C.muted, fontSize: 18, lineHeight: 26, maxWidth: 720 }}>Only houses that fit go into your pipeline, and every max offer uses these numbers.</Text>
        </View>
      ) : (
        <>
          <Text accessibilityRole="header" style={ui.h1}>Buy box</Text>
          <Text style={ui.note}>What your agents look for. Only houses that fit go into your pipeline, and every max offer uses these numbers.</Text>
        </>
      )}

      <View style={{ flexDirection: nav.wide ? "row" : "column", gap: 14, alignItems: "flex-start" }}>
        <View style={[{ gap: 14, alignSelf: "stretch" }, nav.wide && { flex: 1.5 }]}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
            {chip("investor", "Investor", "Flip or rent. Max offer = fixed-up value × your % − repairs.")}
            {chip("wholesaler", "Wholesaler", "Assign it to a cash buyer. Max offer = fixed-up value × your buyers' % − repairs − your fee.")}
            {/* First-time homebuyer mode removed Dec 6 (Elijah); an old homebuyer profile still loads and can switch here. */}
          </View>

          {f.mode !== "homebuyer" ? (
            <View style={[ui.card, { gap: 10 }]}>
              <Text style={ui.label}>Your numbers</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                {field(f.mode === "wholesaler" ? "Buyers' % of fixed-up value" : "Max offer % of fixed-up value", "pct", "70")}
                {f.mode === "wholesaler" && field("Your assignment fee per deal", "profit", "10000", "$")}
              </View>
              <Text style={ui.note}>
                {f.mode === "wholesaler"
                  ? "The 70% rule is common with cash buyers. Your max offer leaves your fee on top of what they pay."
                  : "The 70% rule is common. The rest of the fixed-up value covers your profit and costs; lower the % to be pickier."}
              </Text>
              {example && (
                <View style={{ gap: 8, backgroundColor: C.hero, borderColor: C.heroLine, borderWidth: 1, borderRadius: 18, padding: 16 }}>
                  <Text style={{ color: C.ink, fontSize: 14, fontWeight: "700" }}>On a 1,200 sq ft house worth {money(EXAMPLE_ARV)} fixed up, priced as a full gut</Text>
                  {example.maxOffer > 0 ? (
                    <MaxOfferBar arv={EXAMPLE_ARV} repairs={example.rehab} maxOffer={example.maxOffer} heldLabel={f.mode === "wholesaler" ? "held back by your buyers' % and your fee" : "held back by your %"} />
                  ) : (
                    <Text style={ui.note}>Nothing is left to offer after {money(example.rehab)} of repairs, so your agents would skip it.</Text>
                  )}
                  <Text style={[ui.note, { fontSize: 12 }]}>An example, not a real house. The bar moves as you type.</Text>
                </View>
              )}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                {field("Lowest price you'll pay", "priceMin", "No minimum", "$")}
                {field("Highest price you'll pay", "priceMax", "No limit", "$")}
              </View>
              {p.team?.role !== "member" && (
                <Pressable onPress={() => nav.go({ tab: "me" })} accessibilityRole="button">
                  <Text style={ui.note}>
                    Repairs per sq ft: ${p.rehab_light ?? 25} light, ${p.rehab_medium ?? 40} medium, ${p.rehab_heavy ?? 60} full gut. <Text style={{ color: C.gold, fontWeight: "700" }}>Change in Settings →</Text>
                  </Text>
                </Pressable>
              )}
            </View>
          ) : (
            <View style={[ui.card, { gap: 10 }]}>
              <Text style={ui.label}>Your budget</Text>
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
            <Text style={ui.label}>The house</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
              {field("Smallest (sq ft)", "sqftMin", "Any")}
              {field("Largest (sq ft)", "sqftMax", "Any")}
              {field("Built in or after", "yearMin", "Any year")}
            </View>
          </View>

          <View style={[ui.card, { gap: 10 }]}>
            <Text style={ui.label}>Where</Text>
            {field("Your ZIP codes", "markets", "48202, 48206")}
            <Text style={ui.note}>Scout scans these every day.</Text>
          </View>
        </View>

        <View style={[{ gap: 14, alignSelf: "stretch" }, nav.wide && { flex: 1 }]}>
          {preview}
          {msg && <Text style={[ui.note, { color: msg.startsWith("Saved.") ? C.green : C.red }]}>{msg}</Text>}
          {p.team?.role === "member" ? (
            <Text style={ui.note}>This is {p.team.owner_email ?? "the account owner"}'s buy box. Only the owner changes it.</Text>
          ) : (
            <Pressable style={ui.button} onPress={save} disabled={busy} accessibilityRole="button">
              {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>Save buy box</Text>}
            </Pressable>
          )}
          <Text style={[ui.note, { fontSize: 12 }]}>Deals already in your pipeline stay put. Leads that fit after a change join it on your agents' next check-in.</Text>
        </View>
      </View>
    </View>
  );
}
