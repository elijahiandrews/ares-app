import Wordmark from "../Wordmark";
import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Linking, Pressable, ScrollView, Text, View } from "react-native";
import { SUPABASE_URL } from "../supabase";
import { C, ui } from "../theme";
import { cityLine, nice, niceDate } from "../format";

type Info = {
  address: string;
  zip: string | null;
  sqft: number | null;
  yearBuilt: number | null;
  arvLow: number | null;
  arvHigh: number | null;
  rehab: number | null;
  price: number | null;
  comps: { address: string; price: number; saleDate: string; sqft: number | null }[];
  photos: string[];
  contract: string | null;
};

const $ = (n: number | null | undefined) => (n == null ? "—" : "$" + Math.round(n).toLocaleString("en-US"));

/** The public page a buyer or title company opens from a deal text. No account needed. */
export default function DealPage({ shareId }: { shareId: string }) {
  const [info, setInfo] = useState<Info | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    fetch(`${SUPABASE_URL}/functions/v1/share?d=${shareId}&f=info`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => alive && setInfo(j))
      .catch(() => alive && setInfo(null));
    return () => {
      alive = false;
    };
  }, [shareId]);

  if (info === undefined)
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <ActivityIndicator color={C.gold} />
      </View>
    );

  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 16, maxWidth: 760, width: "100%", alignSelf: "center" }}>
      <Wordmark size={28} />
      {info === null ? (
        <View style={ui.card}>
          <Text style={ui.body}>This deal isn't available anymore. Ask whoever sent it for an updated link.</Text>
        </View>
      ) : (
        <>
          <View>
            <Text style={[ui.label, { color: C.green }]}>OFF-MARKET · CASH BUYERS</Text>
            <Text accessibilityRole="header" style={[ui.h1, { fontSize: 28 }]}>{nice(info.address)}</Text>
            <Text style={ui.note}>
              {cityLine(info.zip)}
              {info.sqft ? ` · ${info.sqft.toLocaleString("en-US")} sq ft` : ""}
              {info.yearBuilt ? ` · built ${info.yearBuilt}` : ""}
            </Text>
          </View>

          <View style={[ui.card, { gap: 8 }]}>
            {info.price != null && (
              <View style={ui.between}>
                <Text style={ui.body}>Price</Text>
                <Text style={[ui.big, { fontSize: 26 }]}>{$(info.price)}</Text>
              </View>
            )}
            {info.arvLow != null && (
              <View style={ui.between}>
                <Text style={ui.body}>Fixed-up value</Text>
                <Text style={[ui.body, { fontWeight: "700" }]}>
                  {$(info.arvLow)} – {$(info.arvHigh)}
                </Text>
              </View>
            )}
            {info.rehab != null && (
              <View style={ui.between}>
                <Text style={ui.body}>Estimated repairs</Text>
                <Text style={[ui.body, { fontWeight: "700" }]}>{$(info.rehab)}</Text>
              </View>
            )}
            {info.comps.length > 0 && (
              <View style={[ui.divider, { gap: 4 }]}>
                <Text style={ui.label}>RECENT RENOVATED SALES NEARBY (COUNTY RECORDS)</Text>
                {info.comps.map((c) => (
                  <Text key={c.address + c.saleDate} style={ui.note}>
                    {nice(c.address)} · {$(c.price)}
                    {c.sqft ? ` · ${c.sqft.toLocaleString("en-US")} sq ft` : ""} · sold {niceDate(c.saleDate)}
                  </Text>
                ))}
              </View>
            )}
          </View>

          {info.contract && (
            <Pressable accessibilityRole="button" style={[ui.ghost]} onPress={() => Linking.openURL(info.contract!)}>
              <Text style={ui.ghostText}>VIEW THE SIGNED CONTRACT</Text>
            </Pressable>
          )}

          {info.photos.length > 0 && (
            <View style={{ gap: 10 }}>
              <Text style={ui.label}>PHOTOS</Text>
              {info.photos.map((p, i) => (
                <Image key={p} source={{ uri: p }} accessibilityLabel={`Photo ${i + 1}`} style={{ width: "100%", aspectRatio: 4 / 3, borderRadius: 6, backgroundColor: C.sunk }} resizeMode="cover" />
              ))}
            </View>
          )}

          <Text style={ui.note}>Numbers come from county sales records. Walk the house and check your own numbers before you buy. Reply to the text or email you got to ask questions or set up a walkthrough.</Text>
        </>
      )}
    </ScrollView>
  );
}
