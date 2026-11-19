import { useState } from "react";
import { ActivityIndicator, Linking, Pressable, Text, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { addPhotos, attachContract, contractLink, zillowUrl } from "../deal";
import type { DealRow } from "../data";
import { C, ui } from "../theme";

/** Documents: the seller-signed contract and the house photos. Every buyer and title message links to them. */
export default function DealPackage({ deal, onDeal }: { deal: DealRow; onDeal: (d: DealRow) => void }) {
  const [busy, setBusy] = useState<"contract" | "photos" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function pickContract() {
    setErr(null);
    const r = await DocumentPicker.getDocumentAsync({ type: ["application/pdf", "image/*"], copyToCacheDirectory: true });
    if (r.canceled || !r.assets?.[0]) return;
    setBusy("contract");
    try {
      onDeal(await attachContract(deal, r.assets[0]));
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
      onDeal(await addPhotos(deal, r.assets));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(null);
    }
  }

  const photos = deal.photo_paths.length;

  return (
    <View>
      <View style={[ui.between, ui.divider]}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: C.ink, fontSize: 16, fontWeight: "700" }}>{deal.contract_path ? "✓ Signed purchase agreement" : "Signed purchase agreement"}</Text>
          {deal.contract_path ? (
            <Pressable onPress={() => Linking.openURL(contractLink(deal))}>
              <Text style={[ui.note, { color: C.gold }]}>Open it →</Text>
            </Pressable>
          ) : (
            <Text style={ui.note}>The contract the seller signed. PDF or a photo of it.</Text>
          )}
        </View>
        <Pressable style={[deal.contract_path ? ui.ghost : ui.button, ui.small, { minWidth: 96 }]} onPress={pickContract} disabled={!!busy} accessibilityRole="button">
          {busy === "contract" ? <ActivityIndicator color={C.gold} /> : <Text style={deal.contract_path ? ui.ghostText : ui.buttonText}>{deal.contract_path ? "REPLACE" : "ATTACH"}</Text>}
        </Pressable>
      </View>

      <View style={[ui.between, ui.divider]}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: C.ink, fontSize: 16, fontWeight: "700" }}>{photos ? `✓ ${photos} photo${photos > 1 ? "s" : ""}` : "Photos"}</Text>
          <Text style={ui.note}>From your camera roll, up to 10 at a time.</Text>
        </View>
        <Pressable style={[photos ? ui.ghost : ui.button, ui.small, { minWidth: 96 }]} onPress={pickPhotos} disabled={!!busy} accessibilityRole="button">
          {busy === "photos" ? <ActivityIndicator color={C.gold} /> : <Text style={photos ? ui.ghostText : ui.buttonText}>ADD</Text>}
        </Pressable>
      </View>

      <Pressable style={ui.divider} onPress={() => Linking.openURL(zillowUrl(deal.address, deal.zip ?? ""))} accessibilityRole="link">
        <Text style={[ui.note, { color: C.gold }]}>Zillow page for this house (linked in every buyer message) →</Text>
      </Pressable>
      {err && <Text style={ui.error}>{err}</Text>}
    </View>
  );
}
