import { useState } from "react";
import { ActivityIndicator, Pressable, Switch, Text, TextInput, View } from "react-native";
import { supabase, type Profile } from "../supabase";
import { C, ui } from "../theme";

type Strategy = "wholesale" | "flip" | "rental";

interface Answers {
  fullName: string;
  phone: string;
  callListening: boolean;
  markets: string;
  strategy: Strategy | null;
  priceMin: string;
  priceMax: string;
  minFee: string;
  buyerPct: string;
  homeState: string;
  buyerList: string;
  light: string;
  medium: string;
  heavy: string;
}

const STEPS = ["name", "phone", "markets", "strategy", "buybox", "repairs", "state", "buyers"] as const;
type Step = (typeof STEPS)[number];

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
    strategy: null,
    priceMin: "",
    priceMax: "",
    minFee: "10000",
    buyerPct: "70",
    homeState: "MI",
    buyerList: "",
    light: "25",
    medium: "40",
    heavy: "60",
  });
  const step: Step = STEPS[i];
  const set = (patch: Partial<Answers>) => setA((p) => ({ ...p, ...patch }));

  function check(): string | null {
    switch (step) {
      case "name":
        return a.fullName.trim().length < 2 ? "Enter your name." : null;
      case "phone":
        return digits(a.phone).length < 10 ? "Enter a 10-digit phone number." : null;
      case "markets":
        return a.markets.split(/[,\s]+/).filter((z) => /^\d{5}$/.test(z)).length === 0 ? "Enter at least one 5-digit ZIP code." : null;
      case "strategy":
        return a.strategy ? null : "Pick one.";
      case "buybox": {
        const pct = toInt(a.buyerPct) ?? 0;
        if (pct < 40 || pct > 95) return "Buyer % should be between 40 and 95.";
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
      const profile = {
        id: userId,
        email,
        full_name: a.fullName.trim(),
        phone: digits(a.phone).slice(-10),
        call_listening: a.callListening,
        markets: a.markets.split(/[,\s]+/).filter((z) => /^\d{5}$/.test(z)),
        strategy: a.strategy,
        price_min: toInt(a.priceMin),
        price_max: toInt(a.priceMax),
        min_fee: toInt(a.minFee) ?? 0,
        buyer_percent_of_arv: (toInt(a.buyerPct) ?? 70) / 100,
        home_state: a.homeState.trim().toUpperCase(),
        rehab_light: toInt(a.light) ?? 25,
        rehab_medium: toInt(a.medium) ?? 40,
        rehab_heavy: toInt(a.heavy) ?? 60,
        onboarded_at: new Date().toISOString(),
      };
      const { data, error: e1 } = await supabase.from("profiles").upsert(profile).select().single();
      if (e1) throw e1;

      // optional pasted buyer list: one buyer per line, "Name, email or phone"
      const rows = a.buyerList
        .split("\n")
        .map((l) => l.split(",").map((x) => x.trim()))
        .filter((p) => p[0])
        .map(([name, ...rest]) => ({
          user_id: userId,
          name,
          email: rest.find((x) => x.includes("@")) ?? null,
          phone: rest.map(digits).find((x) => x.length >= 10) ?? null,
          source: "uploaded by user",
        }));
      if (rows.length) {
        const { error: e2 } = await supabase.from("buyer_contacts").insert(rows);
        if (e2) throw e2;
      }
      onDone(data as Profile);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const choice = (value: Strategy, title: string, sub: string) => (
    <Pressable
      key={value}
      onPress={() => set({ strategy: value })}
      style={[ui.card, a.strategy === value && { borderColor: C.gold, borderWidth: 2 }]}
      accessibilityRole="radio"
      accessibilityState={{ selected: a.strategy === value }}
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
          <Text style={ui.h1}>What's your name?</Text>
          <TextInput style={ui.input} value={a.fullName} onChangeText={(v) => set({ fullName: v })} placeholder="Full name" placeholderTextColor={C.muted} autoComplete="name" accessibilityLabel="Full name" />
        </>
      )}

      {step === "phone" && (
        <>
          <Text style={ui.h1}>Your phone number</Text>
          <TextInput style={ui.input} value={a.phone} onChangeText={(v) => set({ phone: v })} placeholder="(313) 555-0100" placeholderTextColor={C.muted} keyboardType="phone-pad" autoComplete="tel" accessibilityLabel="Phone number" />
          <View style={[ui.card, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[ui.body, { fontWeight: "700" }]}>Let Acq. Desk AI listen to my deal calls</Text>
              <Text style={ui.note}>
                Calls you make from a deal are logged for you now. Coming next: calls run through your Acq. Desk AI line, get transcribed, and Logger fills in the price, condition and next step. A short "this call is recorded" notice plays at the start of each call.
              </Text>
            </View>
            <Switch value={a.callListening} onValueChange={(v) => set({ callListening: v })} trackColor={{ true: C.gold, false: C.line }} accessibilityLabel="Call listening" />
          </View>
        </>
      )}

      {step === "markets" && (
        <>
          <Text style={ui.h1}>Where do you buy?</Text>
          <Text style={ui.note}>ZIP codes, separated by commas. The beta covers Detroit.</Text>
          <TextInput style={ui.input} value={a.markets} onChangeText={(v) => set({ markets: v })} placeholder="48202, 48207" placeholderTextColor={C.muted} keyboardType="numbers-and-punctuation" accessibilityLabel="ZIP codes" />
        </>
      )}

      {step === "strategy" && (
        <>
          <Text style={ui.h1}>How do you make money on a deal?</Text>
          {choice("wholesale", "Wholesale", "Put it under contract and assign it to a cash buyer for a fee.")}
          {choice("flip", "Fix and flip", "Buy it, renovate it, sell it retail.")}
          {choice("rental", "Buy and hold", "Buy it, fix it, rent it out.")}
        </>
      )}

      {step === "buybox" && (
        <>
          <Text style={ui.h1}>Your buy box</Text>
          <Text style={ui.note}>Leave a price blank for no limit.</Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <TextInput style={[ui.input, { flex: 1 }]} value={a.priceMin} onChangeText={(v) => set({ priceMin: v })} placeholder="Lowest price" placeholderTextColor={C.muted} keyboardType="number-pad" accessibilityLabel="Lowest price" />
            <TextInput style={[ui.input, { flex: 1 }]} value={a.priceMax} onChangeText={(v) => set({ priceMax: v })} placeholder="Highest price" placeholderTextColor={C.muted} keyboardType="number-pad" accessibilityLabel="Highest price" />
          </View>
          {a.strategy === "wholesale" && (
            <>
              <Text style={ui.label}>THE FEE YOU WANT PER DEAL ($)</Text>
              <TextInput style={ui.input} value={a.minFee} onChangeText={(v) => set({ minFee: v })} keyboardType="number-pad" accessibilityLabel="Minimum fee" />
            </>
          )}
          <Text style={ui.label}>CASH BUYERS PAY UP TO THIS % OF THE FIXED-UP VALUE</Text>
          <TextInput style={ui.input} value={a.buyerPct} onChangeText={(v) => set({ buyerPct: v })} keyboardType="number-pad" accessibilityLabel="Buyer percent of after-repair value" />
          <Text style={ui.note}>70% is the common rule. Acq. Desk AI uses it to work out your max offer.</Text>
        </>
      )}

      {step === "repairs" && (
        <>
          <Text style={ui.h1}>What do repairs cost where you buy?</Text>
          <Text style={ui.note}>Dollars per square foot, based on your contractors' quotes. Acq. Desk AI uses these for every repair estimate and max offer. You can change them anytime in Settings.</Text>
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
          <Text style={ui.h1}>Which state do you do deals in?</Text>
          <Text style={ui.note}>Contracts and disclosures follow your state's rules.</Text>
          <TextInput style={ui.input} value={a.homeState} onChangeText={(v) => set({ homeState: v })} autoCapitalize="characters" maxLength={2} accessibilityLabel="State" />
        </>
      )}

      {step === "buyers" && (
        <>
          <Text style={ui.h1}>Got your own buyers? (optional)</Text>
          <Text style={ui.note}>One per line: name, then email or phone. Acq. Desk AI adds them next to the buyers it finds in deed records.</Text>
          <TextInput
            style={[ui.input, { minHeight: 140, textAlignVertical: "top" }]}
            value={a.buyerList}
            onChangeText={(v) => set({ buyerList: v })}
            placeholder={"Motor City Rehab, deals@example.com\nJane Investor, 313-555-0100"}
            placeholderTextColor={C.muted}
            multiline
            accessibilityLabel="Buyer list"
          />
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
          {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>{i === STEPS.length - 1 ? (a.buyerList.trim() ? "FINISH" : "SKIP AND FINISH") : "NEXT"}</Text>}
        </Pressable>
      </View>
    </View>
  );
}
