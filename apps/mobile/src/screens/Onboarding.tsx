import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { coverageLines, parseZips, setupProfile, type SetupMode } from "@ares/engine/src/setup";
import { supabase, type Profile } from "../supabase";
import { C, ui } from "../theme";

/**
 * SETUP: two questions (Elijah, Dec 22: make the journey simpler). Where do you buy, and are you an investor or a
 * wholesaler; the second tap finishes. The rest starts on standard numbers (engine setupProfile) that live on the Buy
 * box and in Settings, and the name and phone are asked for on the first deal's call script. Then: FirstDeal.
 */
export default function Onboarding({ userId, email, onDone }: { userId: string; email: string; onDone: (p: Profile) => void }) {
  const [step, setStep] = useState<1 | 2>(1);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState<SetupMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const zips = parseZips(text);

  function next() {
    if (!zips.length) return setError("Enter at least one 5-digit ZIP code.");
    setError(null);
    setStep(2);
  }

  async function finish(mode: SetupMode) {
    if (saving) return;
    setSaving(mode);
    setError(null);
    try {
      const { data, error: e1 } = await supabase
        .from("profiles")
        .upsert({ id: userId, email, ...setupProfile(zips, mode), onboarded_at: new Date().toISOString() })
        .select()
        .single();
      if (e1) throw e1;
      onDone(data as Profile);
    } catch {
      setError("Couldn't save. Check your connection and tap again.");
      setSaving(null);
    }
  }

  const pick = (mode: SetupMode, title: string, sub: string) => (
    <Pressable
      onPress={() => finish(mode)}
      disabled={!!saving}
      style={({ pressed }) => [ui.card, { gap: 4 }, (pressed || saving === mode) && { borderColor: C.gold, backgroundColor: C.tint }, !!saving && saving !== mode && { opacity: 0.5 }]}
      accessibilityRole="button"
      accessibilityLabel={title}
    >
      <View style={ui.between}>
        <Text style={[ui.body, { fontWeight: "800", fontSize: 18 }]}>{title}</Text>
        {saving === mode && <ActivityIndicator color={C.gold} />}
      </View>
      <Text style={ui.note}>{sub}</Text>
    </Pressable>
  );

  return (
    <View style={{ gap: 16, flex: 1 }}>
      <Text style={ui.label}>STEP {step} OF 2</Text>
      <View style={{ height: 3, backgroundColor: C.line }}>
        <View style={{ height: 3, width: `${step * 50}%`, backgroundColor: C.gold }} />
      </View>

      {step === 1 ? (
        <>
          <Text accessibilityRole="header" style={ui.h1}>Where do you buy?</Text>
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
          {/* what works there today, before they finish */}
          {coverageLines(zips).map((l) => (
            <Text key={l} style={ui.note}>{l}</Text>
          ))}
        </>
      ) : (
        <>
          <Text accessibilityRole="header" style={ui.h1}>Which one are you?</Text>
          {pick("investor", "Investor", "I buy houses to flip or rent.")}
          {pick("wholesaler", "Wholesaler", "I put houses under contract and assign them to cash buyers.")}
          <Text style={ui.note}>
            We'll start you on common numbers: a max offer of 70% of the fixed-up value, minus repairs. Wholesalers also take off a $10,000 fee. Change them anytime on the Buy box.
          </Text>
        </>
      )}

      {error && <Text accessibilityRole="alert" style={ui.error}>{error}</Text>}
      <View style={{ flex: 1 }} />
      {step === 1 ? (
        <Pressable style={({ pressed }) => [ui.button, pressed && { opacity: 0.8 }]} onPress={next} accessibilityRole="button">
          <Text style={ui.buttonText}>NEXT</Text>
        </Pressable>
      ) : (
        <Pressable style={ui.ghost} onPress={() => { setError(null); setStep(1); }} disabled={!!saving} accessibilityRole="button">
          <Text style={ui.ghostText}>BACK</Text>
        </Pressable>
      )}
    </View>
  );
}
