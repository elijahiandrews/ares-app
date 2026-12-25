import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { bestLevel, boxExample, boxProblem, boxStart, coverageLines, parseZips, setupProfile, type BoxAnswers, type SetupMode } from "@ares/engine/src/setup";
import { versionOf } from "@ares/engine/src/appMode";
import { supabase, type Profile } from "../supabase";
import { C, ui } from "../theme";

/**
 * SETUP: three short steps (Elijah, Dec 22). Where do you buy; investor or wholesaler; then the buy box on one screen,
 * already filled in with standard numbers, so someone in a hurry taps once and someone who knows their numbers sets
 * them before the agents pick anything. Only settings that change what the agents do are asked (engine setupProfile).
 * Name and phone are asked for on the first call script; the rest is on the Command center's setup card. Then: FirstDeal.
 */
export default function Onboarding({ userId, email, chosen, onDone }: { userId: string; email: string; /** the version picked on the choice screen, so setup doesn't ask again */ chosen?: SetupMode | null; onDone: (p: Profile) => void }) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [text, setText] = useState("");
  const [mode, setMode] = useState<SetupMode>(chosen ?? "investor");
  const [box, setBox] = useState<BoxAnswers>(boxStart);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const zips = parseZips(text);
  // the version picked on the way in answers the middle question; "Change" still opens it
  const [asked, setAsked] = useState(!chosen);
  const steps = asked ? 3 : 2;
  const at = asked ? step : step === 1 ? 1 : 2;

  function next() {
    if (!zips.length) return setError("Enter at least one 5-digit ZIP code.");
    setError(null);
    setStep(asked ? 2 : 3);
  }

  async function finish() {
    if (saving) return;
    const wrong = boxProblem(box);
    if (wrong) return setError(wrong);
    setSaving(true);
    setError(null);
    try {
      const { data, error: e1 } = await supabase
        .from("profiles")
        .upsert({ id: userId, email, ...setupProfile(zips, mode, box), onboarded_at: new Date().toISOString() })
        .select()
        .single();
      if (e1) throw e1;
      onDone(data as Profile);
    } catch {
      setError("Couldn't save. Check your connection and tap again.");
      setSaving(false);
    }
  }

  const pick = (m: SetupMode, title: string, sub: string) => (
    <Pressable
      onPress={() => { setMode(m); setError(null); setStep(zips.length ? 3 : 1); if (!zips.length) setAsked(false); }}
      style={({ pressed }) => [ui.card, { gap: 4, borderRadius: 22, padding: 20 }, pressed && { borderColor: C.gold, backgroundColor: C.tint }]}
      accessibilityRole="button"
      accessibilityLabel={title}
    >
      <Text style={[ui.body, { fontWeight: "800", fontSize: 18 }]}>{title}</Text>
      <Text style={ui.note}>{sub}</Text>
    </Pressable>
  );

  const field = (label: string, key: keyof BoxAnswers, o: { hint?: string; before?: string; after?: string } = {}) => (
    <View style={{ gap: 4, flex: 1, minWidth: 130 }}>
      <Text style={ui.note}>{label}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {o.before && <Text style={ui.note}>{o.before}</Text>}
        <TextInput
          style={[ui.input, { flex: 1, minWidth: 0 }]}
          value={box[key]}
          onChangeText={(t) => { setBox((b) => ({ ...b, [key]: t.replace(/[^\d]/g, "") })); setError(null); }}
          keyboardType="number-pad"
          placeholder={o.hint}
          placeholderTextColor={C.muted}
          accessibilityLabel={label}
        />
        {o.after && <Text style={ui.note}>{o.after}</Text>}
      </View>
    </View>
  );
  const row = { flexDirection: "row", flexWrap: "wrap", gap: 12 } as const;

  return (
    <View style={{ gap: 16, flex: 1, width: "100%", maxWidth: 680, alignSelf: "center" }}>
      {step === 1 && (
        <View style={{ gap: 6, marginBottom: 8 }}>
          <Text style={{ color: C.ink, fontSize: 40, lineHeight: 44, fontWeight: "800", letterSpacing: -1.4 }}>{mode === "homebuyer" && !asked ? "Two questions, then check a home." : `${asked ? "Three" : "Two"} questions, then your agents start.`}</Text>
          <Text style={{ color: C.muted, fontSize: 16, lineHeight: 23 }}>Everything else starts on the standard numbers. You can change any of it {mode === "homebuyer" && !asked ? "under Budget" : "in your buy box"}.</Text>
        </View>
      )}
      <Text style={{ color: C.gold, fontSize: 13, fontWeight: "600" }}>Question {at} of {steps}</Text>
      <View style={{ height: 4, borderRadius: 2, backgroundColor: C.line, overflow: "hidden" }}>
        <View style={{ height: 4, borderRadius: 2, width: `${Math.round((at / steps) * 100)}%`, backgroundColor: C.fill }} />
      </View>

      {!asked && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Text style={ui.note}>Setting up the {versionOf(mode).name} version.</Text>
          <Pressable onPress={() => { setAsked(true); setError(null); setStep(2); }} accessibilityRole="button" hitSlop={8}>
            <Text style={{ color: C.gold, fontSize: 13, fontWeight: "700" }}>Change</Text>
          </Pressable>
        </View>
      )}

      {step === 1 ? (
        <>
          <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 28, lineHeight: 32, fontWeight: "800", letterSpacing: -0.8 }}>Where do you buy?</Text>
          <Text style={ui.note}>Type one or more ZIP codes.</Text>
          <TextInput
            style={ui.input}
            value={text}
            onChangeText={(t) => { setText(t); setError(null); }}
            onSubmitEditing={next}
            autoFocus
            placeholder="ZIP code"
            placeholderTextColor={C.muted}
            keyboardType="numbers-and-punctuation"
            returnKeyType="next"
            accessibilityLabel="ZIP codes"
          />
          {zips.length > 0 && (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {zips.map((z) => (
                <View key={z} style={[ui.chip, ui.chipOn]}>
                  <Text style={[ui.chipText, ui.chipOnText]}>{z}</Text>
                </View>
              ))}
            </View>
          )}
          {/* what works there today, before they finish */}
          {coverageLines(zips).map((l) => (
            <Text key={l} style={ui.note}>{l}</Text>
          ))}
        </>
      ) : step === 2 ? (
        <>
          <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 28, lineHeight: 32, fontWeight: "800", letterSpacing: -0.8 }}>Which one are you?</Text>
          <Text style={ui.note}>This sets how your offer is worked out.</Text>
          {pick("investor", "Investor", "I buy houses to flip or rent.")}
          {pick("wholesaler", "Wholesaler", "I put houses under contract and assign them to cash buyers.")}
          {pick("homebuyer", "Homebuyer", "I'm buying a home to live in, with or without an agent.")}
        </>
      ) : mode === "homebuyer" ? (
        <>
          <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 28, lineHeight: 32, fontWeight: "800", letterSpacing: -0.8 }}>Your budget</Text>
          <Text style={ui.note}>Acq.Desk works out what a home is worth from county sales and keeps every offer at or under that, inside your budget. Leave anything blank for no limit.</Text>
          <View style={[ui.card, { gap: 12, borderRadius: 22, padding: 20 }]}>
            {field("The most you can spend", "budget", { hint: "No limit", before: "$" })}
            <View style={row}>
              {field("Smallest (sq ft)", "sqftMin", { hint: "Any" })}
              {field("Largest (sq ft)", "sqftMax", { hint: "Any" })}
            </View>
            <Text style={ui.note}>On each home you pick what you saw: move-in ready, needs work or full gut.</Text>
            {!boxProblem(box) && <Text style={ui.body}>{boxExample(mode, box)}</Text>}
            <Text style={ui.note}>Talk to a lender about what you can borrow. Acq.Desk makes checklists, not contracts or loans.</Text>
          </View>
        </>
      ) : (
        <>
          <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 28, lineHeight: 32, fontWeight: "800", letterSpacing: -0.8 }}>Your buy box</Text>
          <Text style={ui.note}>Your agents only bring you houses that fit this. It's filled in with common numbers, so change what you know and leave the rest.</Text>
          <View style={[ui.card, { gap: 12, borderRadius: 22, padding: 20 }]}>
            <Text style={ui.label}>The house</Text>
            {field("Highest price you'll pay", "priceMax", { hint: "No limit", before: "$" })}
            <View style={row}>
              {field("Smallest (sq ft)", "sqftMin", { hint: "Any" })}
              {field("Largest (sq ft)", "sqftMax", { hint: "Any" })}
            </View>
          </View>
          <View style={[ui.card, { gap: 12, borderRadius: 22, padding: 20 }]}>
            <Text style={ui.label}>Your numbers</Text>
            <View style={row}>
              {field(mode === "wholesaler" ? "Buyers pay, % fixed up" : "The most you'll pay, % of fixed-up value", "percent", { hint: "70", after: "%" })}
              {mode === "wholesaler" && field("Your fee per deal", "fee", { hint: "10000", before: "$" })}
            </View>
            {field("Full gut repairs, per sq ft", "gut", { hint: "60", before: "$" })}
            <Text style={ui.note}>Your agents price every house as a full gut until you've seen it.</Text>
            {!boxProblem(box) && <Text style={ui.body}>{boxExample(mode, box)}</Text>}
          </View>
        </>
      )}

      {error && <Text accessibilityRole="alert" style={ui.error}>{error}</Text>}
      <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10, marginTop: 8 }}>
        {step !== 1 ? (
          <Pressable style={[ui.ghost, { paddingVertical: 14, paddingHorizontal: 24 }]} onPress={() => { setError(null); setStep(step === 3 && asked ? 2 : 1); }} disabled={saving} accessibilityRole="button">
            <Text style={ui.ghostText}>Back</Text>
          </Pressable>
        ) : (
          <View />
        )}
        {step !== 2 && (
          <Pressable style={({ pressed }) => [ui.button, { paddingHorizontal: 28 }, (pressed || saving) && { opacity: 0.8 }]} onPress={step === 1 ? next : finish} disabled={saving} accessibilityRole="button">
            {saving ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>{step === 1 ? "Next" : mode === "homebuyer" ? "Check a home" : bestLevel(zips) === "auto" ? "Start my agents" : "Find owners"}</Text>}
          </Pressable>
        )}
      </View>
    </View>
  );
}
