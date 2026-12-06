import { useState } from "react";
import { ActivityIndicator, Pressable, Text } from "react-native";
import { canDownload, exportDeals, exportLeads, useMyPlan } from "../csv";
import { useNav } from "../nav";
import { C } from "../theme";

/** EXPORT CSV (Desk Pro). Other plans see where it lives; the phone app points to the web. */
export default function ExportCsv({ kind }: { kind: "deals" | "leads" }) {
  const nav = useNav();
  const plan = useMyPlan();
  const [busy, setBusy] = useState(false);
  if (!plan) return null;

  const style = { borderWidth: 1, borderColor: C.line, borderRadius: 8, paddingVertical: 7, paddingHorizontal: 12, backgroundColor: C.card };
  const text = { color: C.gold, fontSize: 12, fontWeight: "800" as const, letterSpacing: 1 };

  if (!plan.csv_export) {
    return (
      <Pressable onPress={() => nav.go({ tab: "billing" })} accessibilityRole="link" style={style}>
        <Text style={[text, { color: C.muted }]}>CSV EXPORT · DESK PRO</Text>
      </Pressable>
    );
  }
  if (!canDownload) return <Text style={{ color: C.muted, fontSize: 12 }}>Export CSV on the web</Text>;

  async function go() {
    setBusy(true);
    try {
      const n = kind === "deals" ? await exportDeals() : await exportLeads();
      nav.toast(`Downloaded ${n.toLocaleString()} ${kind}.`);
    } catch (e) {
      nav.toast(e instanceof Error ? e.message : "Couldn't export just now.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Pressable onPress={go} disabled={busy} accessibilityRole="button" accessibilityLabel={`Export ${kind} as CSV`} style={[style, busy && { opacity: 0.6 }]}>
      {busy ? <ActivityIndicator size="small" color={C.gold} /> : <Text style={text}>EXPORT CSV</Text>}
    </Pressable>
  );
}
