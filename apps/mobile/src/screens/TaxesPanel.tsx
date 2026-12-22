import { useState } from "react";
import { ActivityIndicator, Linking, Pressable, Text, TextInput, View } from "react-native";
import { taxLines, type TaxStatus } from "@ares/engine";
import { C, ui } from "../theme";
import { logEvent, stageKey, updateDeal, type DealRow, type Mode } from "../data";
import { useNav } from "../nav";

const STATUSES: { key: TaxStatus; label: string }[] = [
  { key: "current", label: "Current" },
  { key: "delinquent", label: "Behind" },
  { key: "forfeited", label: "Forfeited" },
  { key: "unknown", label: "Couldn't tell" },
];

/**
 * TAXES AND LIENS (from the retired desk): what the user found at the county treasurer, with its source and date.
 * Acq.Desk never estimates back taxes; Closer puts the recorded payoff on the checklist, and title confirms it.
 */
export default function TaxesPanel({ deal, mode, onDeal }: { deal: DealRow; mode: Mode; onDeal: (d: DealRow) => void }) {
  const nav = useNav();
  const [edit, setEdit] = useState(!deal.tax_status);
  const [status, setStatus] = useState<TaxStatus | null>(deal.tax_status ?? null);
  const [owed, setOwed] = useState(deal.tax_owed ? String(deal.tax_owed) : "");
  const [source, setSource] = useState(deal.tax_source ?? "County treasurer");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const t = taxLines({ status: deal.tax_status ?? null, owed: deal.tax_owed ?? null, source: deal.tax_source, checkedAt: deal.tax_checked_at }, nav.profile.home_state);
  const lookup = `https://www.google.com/search?q=${encodeURIComponent(`${deal.zip ?? ""} county treasurer property tax lookup`)}`;

  async function save() {
    if (!status) return setErr("Pick what the county record says.");
    const n = owed.replace(/[^\d]/g, "");
    if ((status === "delinquent" || status === "forfeited") && !n) return setErr("Type the amount the county shows (or pick Couldn't tell).");
    if (!source.trim()) return setErr("Say where you checked, so the number shows its source.");
    setBusy(true);
    setErr(null);
    try {
      const d = await updateDeal(deal.id, {
        tax_status: status,
        tax_owed: status === "delinquent" || status === "forfeited" ? Number(n) : null,
        tax_source: source.trim(),
        tax_checked_at: new Date().toISOString(),
      });
      // once the offer is accepted, Closer's checklist already exists: add the payoff as its own step (once)
      const accepted = !["lead", "analyzing", "offer_sent", "dead"].includes(stageKey(deal.stage, mode));
      if (accepted && (status === "delinquent" || status === "forfeited")) {
        const due = new Date();
        due.setHours(9, 0, 0, 0);
        await logEvent(deal.id, {
          kind: "followup", agent: "closer", due_at: due.toISOString(), task_key: `close:${deal.id}:taxes`,
          body: `Confirm the $${Number(n).toLocaleString("en-US")} back-tax payoff with title and who pays it at closing`,
        });
      }
      await logEvent(deal.id, { kind: "note", agent: "closer", body: `Taxes checked (${source.trim()}): ${STATUSES.find((s) => s.key === status)!.label}${n && status !== "current" && status !== "unknown" ? `, $${Number(n).toLocaleString("en-US")} owed` : ""}` });
      setEdit(false);
      onDeal(d);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 8 }}>
      <Text style={[ui.body, { fontWeight: "700" }]}>{t.headline}</Text>
      {t.lines.map((l) => (
        <Text key={l} style={ui.note}>{l}</Text>
      ))}
      {edit ? (
        <View style={{ gap: 8 }}>
          <Pressable onPress={() => Linking.openURL(lookup).catch(() => {})} accessibilityRole="link">
            <Text style={[ui.note, { color: C.gold }]}>Find your county treasurer's tax lookup ↗</Text>
          </Pressable>
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            {STATUSES.map((s) => (
              <Pressable key={s.key} onPress={() => setStatus(s.key)} style={[ui.chip, status === s.key && { backgroundColor: C.gold }]} accessibilityRole="button">
                <Text style={[ui.chipText, status === s.key && { color: C.bg }]}>{s.label.toUpperCase()}</Text>
              </Pressable>
            ))}
          </View>
          {(status === "delinquent" || status === "forfeited") && (
            <TextInput accessibilityLabel="Amount owed, as the county shows it" style={ui.input} keyboardType="number-pad" placeholder="Amount owed, as the county shows it" placeholderTextColor={C.muted} value={owed} onChangeText={setOwed} />
          )}
          <TextInput accessibilityLabel="Where you checked" style={ui.input} placeholder="Where you checked" placeholderTextColor={C.muted} value={source} onChangeText={setSource} />
          <Pressable style={[ui.button, busy && { opacity: 0.6 }]} onPress={save} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator color={C.bg} /> : <Text style={ui.buttonText}>SAVE</Text>}
          </Pressable>
        </View>
      ) : (
        <Pressable accessibilityRole="button" onPress={() => setEdit(true)}>
          <Text style={[ui.note, { color: C.gold }]}>Update</Text>
        </Pressable>
      )}
      {err && <Text style={[ui.note, { color: C.red }]}>{err}</Text>}
    </View>
  );
}
