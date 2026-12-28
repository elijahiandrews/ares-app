import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { CountyRecord } from "@ares/engine";
import { dollars, nice, niceDate } from "../format";
import { useNav } from "../nav";
import { mask, useScreenshotMode } from "../privacy";
import { saveRecordAsLead } from "../search";
import { C, ui } from "../theme";
import { SIGNAL_LABEL } from "./Leads";
import SalesValue from "./SalesValue";

/** A house that's on file with no fixed-up value: what the county published, plus the area estimate where one was tested. */
export default function RecordCard({ record: r }: { record: CountyRecord }) {
  const nav = useNav();
  const hide = useScreenshotMode();
  const [saved, setSaved] = useState<"no" | "busy" | "yes">("no");
  const viewer = nav.profile.team?.my_role === "viewer";
  const size = [r.sqft ? `${r.sqft.toLocaleString("en-US")} sq ft` : null, r.beds ? `${r.beds} bed` : null, r.baths ? `${r.baths} bath` : null, r.acres ? `${r.acres.toFixed(2)} acres` : null, r.yearBuilt ? `built ${r.yearBuilt}` : null].filter(Boolean).join(" · ");
  // found live by address, with no county property record behind it: show what there is instead of a column of blanks
  const addressOnly = !!r.confirmedBy && r.confirmedBy !== "parcel";
  const ground = r.building ? `About ${r.building.footprint.toLocaleString("en-US")} sq ft of ground, seen from the air. Not its living area.` : null;
  const all: [string, string | null][] = [
    ["Owner", mask(hide, nice(r.owner)) ?? null],
    ["Mails to", mask(hide, nice(r.mailing)) ?? null],
    ["Property", [r.kind, size].filter(Boolean).join(" · ") || null],
    ["Last sale", r.lastSale ? `${niceDate(r.lastSale.date)}${r.lastSale.price ? ` for ${dollars(r.lastSale.price)}` : ", price not on file"}${r.lastSale.buyer ? `, to ${mask(hide, nice(r.lastSale.buyer))}` : ""}` : null],
    ["County tax value", r.countyValue ? dollars(r.countyValue) : null],
    ...(ground ? [["Building", ground] as [string, string]] : []),
    ...(r.county ? [["County", nice(r.county)] as [string, string]] : []),
  ];
  const sales = r.fromSales ?? null;
  // Census proves only the street, unless a recorded sale names this very house
  const unproven = r.confirmedBy === "census" && !sales?.last;
  const rows = addressOnly ? all.filter(([, v]) => v) : all;
  async function save() {
    setSaved("busy");
    try {
      await saveRecordAsLead(nav.profile.id, r);
      setSaved("yes");
      nav.touch();
      nav.toast(nav.app.mode === "homebuyer" ? "Saved under Find homes." : "Saved to your leads.");
    } catch (e) {
      setSaved("no");
      nav.toast(e instanceof Error ? e.message : "Couldn't save this lead. Try again.");
    }
  }
  return (
    <View style={[ui.card, { gap: 10 }]}>
      <View style={{ gap: 2 }}>
        <Text style={ui.label}>{!addressOnly ? "County record" : unproven ? "Address not confirmed" : "Address confirmed"}</Text>
        <Text style={{ color: C.ink, fontSize: 20, fontWeight: "800" }}>{nice(r.address.split(",")[0])}</Text>
        <Text style={ui.note}>{[r.city ? `${nice(r.city)},` : null, r.state, r.zip].filter(Boolean).join(" ")}</Text>
      </View>
      {r.estimate && (
        <View style={{ gap: 2 }}>
          <Text style={ui.label}>Estimate, as it stands</Text>
          <Text style={{ color: C.ink, fontSize: 24, fontWeight: "800" }}>{dollars(r.estimate.low)} to {dollars(r.estimate.high)}</Text>
          <Text style={ui.note}>Around {dollars(r.estimate.mid)}, from the county's {r.estimate.valueYear ? `${r.estimate.valueYear} ` : ""}value for this house and {r.estimate.areaSales.toLocaleString("en-US")} recorded sales in {r.zip} through {niceDate(r.estimate.asOf)}{r.estimate.valueYear ? ", the newest this county has published" : ""}. In tests on newer sales, half of these landed within {Math.round(r.estimate.typicalMiss * 100)}% of the price. A house in rough shape sells for less.</Text>
        </View>
      )}
      {rows.map(([k, v]) => (
        <View key={k} style={{ flexDirection: "row", gap: 12, borderTopColor: C.line, borderTopWidth: 1, paddingTop: 8 }}>
          <Text style={[ui.note, { width: 110 }]}>{k}</Text>
          <Text style={[ui.body, { flex: 1 }, !v && { color: C.muted }]}>{v ?? "Not on file"}</Text>
        </View>
      ))}
      {sales && <SalesValue sales={sales} zip={r.zip} />}
      {unproven && <Text style={[ui.body, { color: C.red, fontWeight: "700" }]}>The street and this range of numbers are real, but no public list we can read has this exact house. Check the number first.</Text>}
      {addressOnly && <Text style={ui.note}>{r.lastSale ? "Owner and size" : "Owner, size and last sale"} aren't on file for this house yet.</Text>}
      {r.signals.length > 0 && <Text style={[ui.body, { color: C.gold, fontWeight: "700" }]}>{r.signals.map((s) => SIGNAL_LABEL[s] ?? s).join(" · ")}</Text>}
      <View style={{ backgroundColor: C.sunk, padding: 12, gap: 4 }}>
        <Text style={[ui.body, { fontWeight: "700" }]}>No fixed-up value or max offer here yet</Text>
        <Text style={ui.note}>{r.estimate || sales?.value ? "The estimate is for the house as it stands. A max offer needs what it would sell for fixed up, and that isn't tested here yet." : r.why}{r.countyValue ? " The county tax value is for taxes, not what the house would sell for." : ""}</Text>
      </View>
      {!viewer && (
        <Pressable style={[ui.button, saved !== "no" && { opacity: 0.7 }]} disabled={saved !== "no"} onPress={save} accessibilityRole="button">
          <Text style={ui.buttonText}>{nav.app.mode === "homebuyer" ? (saved === "yes" ? "Saved" : "Save this home") : saved === "yes" ? "Saved to leads" : "Save to my leads"}</Text>
        </Pressable>
      )}
      {r.asOf && <Text style={ui.note}>From public county records dated {niceDate(r.asOf)}.</Text>}
    </View>
  );
}
