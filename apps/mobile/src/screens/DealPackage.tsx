import { useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import type { LiveAnswer } from "../api";
import { addPhotos, attachContract, ensureDeal, zillowUrl, type Deal } from "../deal";
import { C, ui } from "../theme";

/** What goes to buyers: the seller-signed contract and the house photos. */
export default function DealPackage({ result, deal, onDeal }: { result: LiveAnswer; deal: Deal | null; onDeal: (d: Deal) => void }) {
  const [busy, setBusy] = useState<"contract" | "photos" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function pickContract() {
    setErr(null);
    const r = await DocumentPicker.getDocumentAsync({ type: ["application/pdf", "image/*"], copyToCacheDirectory: true });
    if (r.canceled || !r.assets?.[0]) return;
    setBusy("contract");
    try {
      onDeal(await attachContract(deal ?? (await ensureDeal(result)), r.assets[0]));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(null);
    }
  }

  async function pickPhotos() {
    setErr(null);
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: true, selectionLimit: 10, quality: 0.6 });
    if (r.canceled || !r.assets?.length) return;
    setBusy("photos");
    try {
      onDeal(await addPhotos(deal ?? (await ensureDeal(result)), r.assets));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(null);
    }
  }

  const photos = deal?.photo_paths.length ?? 0;

  return (
    <View style={ui.card}>
      <Text style={ui.label}>DEAL PACKAGE · GOES TO EVERY BUYER</Text>

      <View style={s.row}>
        <View style={{ flex: 1 }}>
          <Text style={s.item}>{deal?.contract_path ? "✓ Signed contract" : "Signed contract"}</Text>
          <Text style={ui.note}>{deal?.contract_path ? "Attached. Buyers get a link." : "The purchase agreement the seller signed. PDF or a photo of it."}</Text>
        </View>
        <Pressable style={[deal?.contract_path ? ui.ghost : ui.button, s.btn]} onPress={pickContract} disabled={!!busy} accessibilityRole="button">
          {busy === "contract" ? <ActivityIndicator color={C.gold} /> : <Text style={deal?.contract_path ? ui.ghostText : ui.buttonText}>{deal?.contract_path ? "REPLACE" : "ATTACH"}</Text>}
        </Pressable>
      </View>

      <View style={s.row}>
        <View style={{ flex: 1 }}>
          <Text style={s.item}>{photos ? `✓ ${photos} photo${photos > 1 ? "s" : ""}` : "Photos"}</Text>
          <Text style={ui.note}>From your camera roll. Up to 10 at a time.</Text>
        </View>
        <Pressable style={[photos ? ui.ghost : ui.button, s.btn]} onPress={pickPhotos} disabled={!!busy} accessibilityRole="button">
          {busy === "photos" ? <ActivityIndicator color={C.gold} /> : <Text style={photos ? ui.ghostText : ui.buttonText}>ADD</Text>}
        </Pressable>
      </View>

      <Pressable onPress={() => Linking.openURL(zillowUrl(result.subject.address, result.subject.zip))} accessibilityRole="link">
        <Text style={[ui.note, { color: C.gold }]}>Zillow page for this house (link goes in the message) →</Text>
      </Pressable>

      {err && <Text style={ui.error}>{err}</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10, borderTopColor: C.line, borderTopWidth: 1, paddingTop: 10, marginTop: 4 },
  item: { color: C.ink, fontSize: 16, fontWeight: "700" },
  btn: { paddingHorizontal: 16, paddingVertical: 12, minWidth: 96 },
});
