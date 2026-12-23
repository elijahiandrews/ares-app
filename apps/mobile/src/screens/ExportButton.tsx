import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import { C, ui } from "../theme";
import { canExportCsv } from "../exportCsv";

/** EXPORT CSV for Desk Pro (web only). Other plans see one quiet line saying where export lives. */
export default function ExportButton({ what, run }: { what: string; run: () => Promise<number> }) {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    canExportCsv().then(setAllowed).catch(() => setAllowed(false));
  }, []);
  if (Platform.OS !== "web" || allowed === null) return null;
  if (!allowed) return <Text style={ui.note}>CSV export of your {what} is on Acq.Desk Pro.</Text>;
  async function go() {
    setBusy(true);
    setMsg(null);
    try {
      const n = await run();
      setMsg(`Downloaded ${n.toLocaleString()} ${what}.`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Export didn't work. Try again.");
    }
    setBusy(false);
  }
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <Pressable style={[ui.ghost, { paddingVertical: 14, paddingHorizontal: 24 }, busy && { opacity: 0.7 }]} onPress={go} disabled={busy} accessibilityRole="button" accessibilityLabel={`Export ${what} as CSV`}>
        {busy ? <ActivityIndicator color={C.green} /> : <Text style={ui.ghostText}>Export CSV</Text>}
      </Pressable>
      {msg && <Text style={ui.note}>{msg}</Text>}
    </View>
  );
}
