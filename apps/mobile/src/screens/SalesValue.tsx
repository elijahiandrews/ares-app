import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { CountyRecord } from "@ares/engine";
import { buyersNear, type NearBuyers } from "../data";
import { dollars, nice, niceDate } from "../format";
import { useNav } from "../nav";
import { mask, useScreenshotMode } from "../privacy";
import { C, ui } from "../theme";

/**
 * What a house would likely sell for, from recorded sales alone (engine `lastSales.ts`), for places where no house size
 * is public; the sales behind it; and the companies that keep buying around it. Not a fixed-up value or a max offer.
 */
export default function SalesValue({ sales: s, zip }: { sales: NonNullable<CountyRecord["fromSales"]>; zip: string }) {
  const nav = useNav();
  const [open, setOpen] = useState(false);
  const v = s.value, home = nav.app.mode === "homebuyer";
  return (
    <View style={{ gap: 10, borderTopColor: C.line, borderTopWidth: 1, paddingTop: 12 }}>
      <Text style={ui.label}>What it would likely sell for</Text>
      {v ? (
        <>
          <Text style={{ color: C.ink, fontSize: 26, fontWeight: "800" }}>{dollars(v.low)} to {dollars(v.high)}</Text>
          <Text style={ui.body}>Around {dollars(v.mid)}, going by recorded sales. We haven't seen its condition.</Text>
          {v.own && <Text style={ui.note}>Its own last sale: {dollars(v.own.price)} on {niceDate(v.own.day)}, about {dollars(v.own.now)} at today's prices.</Text>}
          {v.street && <Text style={ui.note}>Its street: the middle of the {v.street.sales} closest sales is about {dollars(v.street.now)} at today's prices.</Text>}
          {!home && v.boughtUnder != null && <Text style={[ui.body, { color: C.gold, fontWeight: "700" }]}>It last sold about {Math.round(v.boughtUnder * 100)}% under its street. Ask what has been fixed since.</Text>}
        </>
      ) : (
        <Text style={ui.body}>{s.why}</Text>
      )}
      {s.near.length > 0 && (
        <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }}>
          <Text style={[ui.body, { color: C.green, fontWeight: "700" }]}>{open ? "Hide" : "See"} the {s.near.length === 1 ? "last sale" : `${s.near.length} last sales`} on this street</Text>
        </Pressable>
      )}
      {open && s.near.map((x) => (
        <View key={`${x.address}${x.day}`} style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
          <Text style={[ui.note, { flex: 1 }]}>{nice(x.address)}, {niceDate(x.day)}</Text>
          <Text style={[ui.note, { color: C.ink, fontWeight: "700" }]}>{dollars(x.price)}</Text>
        </View>
      ))}
      <Text style={ui.note}>Source: {s.source}; prices moved to today with the federal house price index for the state.</Text>
      {!home && <WhoBuysHere zip={zip} price={v?.mid ?? null} />}
    </View>
  );
}

function WhoBuysHere({ zip, price }: { zip: string; price: number | null }) {
  const nav = useNav();
  const hide = useScreenshotMode();
  const [got, setGot] = useState<NearBuyers | "busy" | null>(null);
  async function load() {
    setGot("busy");
    try {
      setGot(await buyersNear(zip, price));
    } catch (e) {
      setGot(null);
      nav.toast(e instanceof Error ? e.message : "Buyers didn't load. Try again in a moment.");
    }
  }
  if (!got || got === "busy") {
    return (
      <Pressable style={[ui.button, got === "busy" && { opacity: 0.7 }]} disabled={got === "busy"} onPress={load} accessibilityRole="button">
        <Text style={ui.buttonText}>{got === "busy" ? "Reading the deeds" : "See who buys here"}</Text>
      </Pressable>
    );
  }
  return (
    <View style={{ gap: 10, borderTopColor: C.line, borderTopWidth: 1, paddingTop: 12 }}>
      <Text style={ui.label}>Who buys here</Text>
      {got.note && <Text style={ui.body}>{got.note}</Text>}
      {got.buyers.map((b) => (
        <View key={b.key} style={{ gap: 2 }}>
          <Text style={[ui.body, { fontWeight: "700" }]}>{mask(hide, nice(b.name))}</Text>
          <Text style={ui.note}>{[b.inZip ? `${b.inZip} bought in ${zip} in 2 years` : "Buys in the ZIPs around it", `pays ${dollars(b.low)} to ${dollars(b.high)}`, b.priceFits ? "this price fits" : null].filter(Boolean).join(" · ")}</Text>
          {b.purchases[0] && <Text style={ui.note}>Last: {mask(hide, nice(b.purchases[0].address))}, {niceDate(b.purchases[0].day)}, {dollars(b.purchases[0].price)}</Text>}
        </View>
      ))}
      {got.buyers.length > 0 && <Text style={ui.note}>Companies with two or more purchases in the last 12 months{got.area === "around" ? ", in this ZIP and the ones around it" : ""}, from public deeds. None of them has agreed to buy this house. Source: {got.source}.</Text>}
    </View>
  );
}
