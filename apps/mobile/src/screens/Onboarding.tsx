import { useState } from "react";
import { ActivityIndicator, Pressable, Switch, Text, TextInput, View } from "react-native";
import { supabase, type Profile } from "../supabase";
import { C, ui } from "../theme";

type Strategy = "flip" | "rental";
type Mode = "investor" | "wholesaler" | "homebuyer";

interface Answers {
  fullName: string;
  phone: string;
  callListening: boolean;
  markets: string;
  mode: Mode | null;
  strategy: Strategy | null;
  budget: string;
  offMarket: boolean;
  priceMin: string;
  priceMax: string;
  minFee: string;
  buyerPct: string;
  homeState: string;
  light: string;
  medium: string;
  heavy: string;
}

type Step = "name" | "phone" | "markets" | "mode" | "strategy" | "buybox" | "budget" | "repairs" | "state";
/** Investors pick a strategy and set MAO % (no profit target); wholesalers set MAO % + assignment fee; first-time homebuyers set a budget. */
const stepsFor = (mode: Mode | null): Step[] =>
  mode === "homebuyer"
    ? ["name", "phone", "markets", "mode", "budget", "repairs", "state"]
    : mode === "wholesaler"
      ? ["name", "phone", "markets", "mode", "buybox", "repairs", "state"]
      : ["name", "phone", "markets", "mode", "strategy", "buybox", "repairs", "state"];

const digits = (s: string) => s.replace(/[^\d]/g, "");
const toInt = (s: string) => (digits(s) ? parseInt(digits(s), 10) : null);

/** One question per screen. Everything the agents need to produce results. */
export default function Onboarding({ userId, email, onDone }: { userId: string; email: string; onDone: (p: Profile) => void }) {
  const [i, setI] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [a, setA] = useState<Answers>({
    fullName: "",
    phone: "",
    callListening: true,
    markets: "48202",
    mode: null,
    strategy: null,
    budget: "",
    offMarket: false,
    priceMin: "",
    priceMax: "",
    minFee: "10000",
    buyerPct: "70",
    homeState: "MI",
    light: "25",
    medium: "40",
    heavy: "60",
  });
  const STEPS = stepsFor(a.mode);
  const step: Step = STEPS[Math.min(i, STEPS.length - 1)];
  const set = (patch: Partial<Answers>) => setA((p) => ({ ...p, ...patch }));

  function check(): string | null {
    switch (step) {
      case "name":
        return a.fullName.trim().length < 2 ? "Enter your name." : null;
      case "phone":
        return digits(a.phone).length < 10 ? "Enter a 10-digit phone number." : null;
      case "markets":
        return a.markets.split(/[,\s]+/).filter((z) => /^\d{5}$/.test(z)).length === 0 ? "Enter at least one 5-digit ZIP code." : null;
      case "mode":
        return a.mode ? null : "Pick one.";
      case "strategy":
        return a.strategy ? null : "Pick one.";
      case "budget": {
        const b = toInt(a.budget);
        return b !== null && b < 5000 ? "Enter your budget in dollars, like 150000." : null;
      }
      case "buybox": {
        const pct = toInt(a.buyerPct) ?? 0;
        if (pct < 40 || pct > 95) return "Max offer % should be between 40 and 95.";
        const lo = toInt(a.priceMin), hi = toInt(a.priceMax);
        if (lo !== null && hi !== null && lo > hi) return "Lowest price is above highest price.";
        return null;
      }
      case "repairs":
        return [a.light, a.medium, a.heavy].every((x) => (toInt(x) ?? 0) > 0) ? null : "Enter a $ per sq ft for each level.";
      case "state":
        return /^[A-Za-z]{2}$/.test(a.homeState.trim()) ? null : "Use the 2-letter state, like MI.";
      default:
        return null;
    }
  }

  async function next() {
    const problem = check();
    if (problem) return setError(problem);
    setError(null);
    if (i < STEPS.length - 1) return setI(i + 1);

    setBusy(true);
    try {
      const homebuyer = a.mode === "homebuyer";
      const profile = {
        id: userId,
        email,
        full_name: a.fullName.trim(),
        phone: digits(a.phone).slice(-10),
        call_listening: a.callListening,
        markets: a.markets.split(/[,\s]+/).filter((z) => /^\d{5}$/.test(z)),
        mode: a.mode ?? "investor",
        strategy: homebuyer ? null : a.mode === "wholesaler" ? "wholesale" : a.strategy,
        price_min: homebuyer ? null : toInt(a.priceMin),
        price_max: homebuyer ? null : toInt(a.priceMax),
        max_budget: homebuyer ? toInt(a.budget) : null,
        off_market: homebuyer ? a.offMarket : false,
        min_fee: a.mode === "wholesaler" ? (toInt(a.minFee) ?? 0) : 0,
        buyer_percent_of_arv: (toInt(a.buyerPct) ?? 70) / 100,
        home_state: a.homeState.trim().toUpperCase(),
        rehab_light: toInt(a.light) ?? 25,
        rehab_medium: toInt(a.medium) ?? 40,
        rehab_heavy: toInt(a.heavy) ?? 60,
        onboarded_at: new Date().toISOString(),
      };
      const { data, error: e1 } = await supabase.from("profiles").upsert(profile).select().single();
      if (e1) throw e1;
      onDone(data as Profile);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const pick = (selected: boolean, onPress: () => void, key: string, title: string, sub: string) => (
    <Pressable
      key={key}
      onPress={onPress}
      style={[ui.card, selected && { borderColor: C.gold, borderWidth: 2 }]}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
    >
      <Text style={[ui.body, { fontWeight: "800" }]}>{title}</Text>
      <Text style={ui.note}>{sub}</Text>
    </Pressable>
  );

  return (
    <View style={{ gap: 16, flex: 1 }}>
      <Text style={ui.label}>STEP {i + 1} OF {STEPS.length}</Text>
      <View style={{ height: 3, backgroundColor: C.line }}>
        <View style={{ height: 3, width: `${((i + 1) / STEPS.length) * 100}%`, backgroundColor: C.gold }} />
      </View>

      {step === "name" && (
        <>
          <Text accessibilityRole="header" style={ui.h1}>What's your name?</Text>
          <TextInput style={ui.input} value={a.fullName} onChangeText={(v) => set({ fullName: v })} placeholder="Full name" placeholderTextColor={C.muted} autoComplete="name" accessibilityLabel="Full name" />
        </>
      )}

      {step === "phone" && (
        <>
          <Text accessibilityRole="header" style={ui.h1}>Your phone number</Text>
          <TextInput style={ui.input} value={a.phone} onChangeText={(v) => set({ phone: v })} placeholder="(313) 555-0100" placeholderTextColor={C.muted} keyboardType="phone-pad" autoComplete="tel" accessibilityLabel="Phone number" />
          <View style={[ui.card, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[ui.body, { fontWeight: "700" }]}>Let Acq.Desk listen to my deal calls</Text>
              <Text style={ui.note}>
                Calls you make from a deal are logged for you now. Coming next: calls run through your Acq.Desk line, get transcribed, and Logger fills in the price, condition and next step. A short "this call is recorded" notice plays at the start of each call.
              </Text>
            </View>
            <Switch value={a.callListening} onValueChange={(v) => set({ callListening: v })} trackColor={{ true: C.gold, false: C.line }} accessibilityLabel="Call listening" />
          </View>
        </>
      )}

      {step === "markets" && (
        <>
          <Text accessibilityRole="header" style={ui.h1}>Where do you buy?</Text>
          <Text style={ui.note}>ZIP codes, separated by commas.</Text>
          <TextInput style={ui.input} value={a.markets} onChangeText={(v) => set({ markets: v })} placeholder="48202, 48207" placeholderTextColor={C.muted} keyboardType="numbers-and-punctuation" accessibilityLabel="ZIP codes" />
        </>
      )}

      {step === "mode" && (
        <>
          <Text accessibilityRole="header" style={ui.h1}>What are you buying for?</Text>
          {pick(a.mode === "investor", () => set({ mode: "investor" }), "investor", "I'm an investor", "Flip it or rent it out. Your agents find motivated owners and work out your max offer.")}
          {pick(a.mode === "wholesaler", () => set({ mode: "wholesaler" }), "wholesaler", "I'm a wholesaler", "Get it under contract and assign it to a cash buyer. Your agents find the sellers, set your max offer and line up buyers.")}
          {/* First-time homebuyer mode was removed Dec 6 (Elijah): Acq.Desk is for investors and wholesalers. */}
          <Text style={ui.note}>You can switch later on the Buy box screen.</Text>
        </>
      )}

      {step === "strategy" && (
        <>
          <Text accessibilityRole="header" style={ui.h1}>What's your plan for the houses you buy?</Text>
          {pick(a.strategy === "flip", () => set({ strategy: "flip" }), "flip", "Fix and flip", "Buy it, renovate it, sell it.")}
          {pick(a.strategy === "rental", () => set({ strategy: "rental" }), "rental", "Buy and hold", "Buy it, fix it, rent it out.")}
        </>
      )}

      {step === "budget" && (
        <>
          <Text accessibilityRole="header" style={ui.h1}>What's the most you can spend?</Text>
          <Text style={ui.note}>Your agents suggest offers at or under each home's fair value and never above this. Talk to a lender about what you can borrow. Leave it blank for no limit.</Text>
          <TextInput style={ui.input} value={a.budget} onChangeText={(v) => set({ budget: v })} placeholder="150000" placeholderTextColor={C.muted} keyboardType="number-pad" accessibilityLabel="Max budget" />
          <View style={[ui.card, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[ui.body, { fontWeight: "700" }]}>Include owners who haven't listed</Text>
              <Text style={ui.note}>Off by default. When on, Scout also finds homes from public records whose owners might sell.</Text>
            </View>
            <Switch value={a.offMarket} onValueChange={(v) => set({ offMarket: v })} trackColor={{ true: C.gold, false: C.line }} accessibilityLabel="Include off-market owners" />
          </View>
        </>
      )}

      {step === "buybox" && (
        <>
          <Text accessibilityRole="header" style={ui.h1}>Your buy box</Text>
          <Text style={ui.note}>Leave a price blank for no limit.</Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <TextInput style={[ui.input, { flex: 1 }]} value={a.priceMin} onChangeText={(v) => set({ priceMin: v })} placeholder="Lowest price" placeholderTextColor={C.muted} keyboardType="number-pad" accessibilityLabel="Lowest price" />
            <TextInput style={[ui.input, { flex: 1 }]} value={a.priceMax} onChangeText={(v) => set({ priceMax: v })} placeholder="Highest price" placeholderTextColor={C.muted} keyboardType="number-pad" accessibilityLabel="Highest price" />
          </View>
          {a.mode === "wholesaler" && (
            <>
              <Text style={ui.label}>YOUR ASSIGNMENT FEE PER DEAL ($)</Text>
              <TextInput style={ui.input} value={a.minFee} onChangeText={(v) => set({ minFee: v })} keyboardType="number-pad" accessibilityLabel="Assignment fee per deal" />
            </>
          )}
          <Text style={ui.label}>{a.mode === "wholesaler" ? "CASH BUYERS PAY THIS % OF THE FIXED-UP VALUE (YOUR MAX OFFER SUBTRACTS REPAIRS AND YOUR FEE)" : "YOUR MAX OFFER IS THIS % OF THE FIXED-UP VALUE, MINUS REPAIRS (THE REST COVERS YOUR PROFIT AND COSTS)"}</Text>
          <TextInput style={ui.input} value={a.buyerPct} onChangeText={(v) => set({ buyerPct: v })} keyboardType="number-pad" accessibilityLabel="Max offer percent of fixed-up value" />
          <Text style={ui.note}>70% is the common rule. You can fine-tune all of this later on the Buy box screen.</Text>
        </>
      )}

      {step === "repairs" && (
        <>
          <Text accessibilityRole="header" style={ui.h1}>What do repairs cost where you buy?</Text>
          <Text style={ui.note}>
            {a.mode === "homebuyer"
              ? "Dollars per square foot. Your agents subtract repairs from each home's fixed-up value to get its fair value. Not sure? Keep these starting numbers; you can change them anytime in Settings."
              : "Dollars per square foot, based on your contractors' quotes. Acq.Desk uses these for every repair estimate and max offer. You can change them anytime in Settings."}
          </Text>
          {(
            [
              ["light", "Light: paint, floors, fixtures"],
              ["medium", "Medium: kitchen, baths, some systems"],
              ["heavy", "Heavy: roof, systems, gut"],
            ] as const
          ).map(([k, label]) => (
            <View key={k} style={{ gap: 4 }}>
              <Text style={ui.note}>{label}</Text>
              <TextInput style={ui.input} value={a[k]} onChangeText={(v) => set({ [k]: v } as Partial<Answers>)} keyboardType="number-pad" accessibilityLabel={`${k} repairs per square foot`} />
            </View>
          ))}
        </>
      )}

      {step === "state" && (
        <>
          <Text accessibilityRole="header" style={ui.h1}>Which state are you buying in?</Text>
          <Text style={ui.note}>{a.mode === "wholesaler" ? "Closer's checklists point you to your state's wholesaling rules; your title company or attorney has the details." : "Closer's closing checklists follow your state's rules."}</Text>
          <TextInput style={ui.input} value={a.homeState} onChangeText={(v) => set({ homeState: v })} autoCapitalize="characters" maxLength={2} accessibilityLabel="State" />
        </>
      )}

      {error && <Text style={ui.error}>{error}</Text>}
      <View style={{ flex: 1 }} />
      <View style={{ flexDirection: "row", gap: 8 }}>
        {i > 0 && (
          <Pressable style={[ui.ghost, { flex: 1 }]} onPress={() => { setError(null); setI(i - 1); }} accessibilityRole="button">
            <Text style={ui.ghostText}>BACK</Text>
          </Pressable>
        )}
        <Pressable style={({ pressed }) => [ui.button, { flex: 2 }, pressed && { opacity: 0.8 }]} onPress={next} accessibilityRole="button">
          {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>{i === STEPS.length - 1 ? "FINISH" : "NEXT"}</Text>}
        </Pressable>
      </View>
    </View>
  );
}
