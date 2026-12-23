import { useEffect, useRef, type ComponentRef } from "react";
import { Text, View } from "react-native";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { money, type Lead } from "../data";
import { addImagery } from "../mapTiles";
import { C, ON_LIGHT } from "../theme";

const CSS = `
.acq-leads .leaflet-control-attribution { background: rgba(245,243,236,0.85); color: #4A5057; font-size: 10px; margin: 0 14px 8px 0; border-radius: 6px; }
.acq-leads .leaflet-control-attribution a { color: #4A5057; }
.acq-leads .leaflet-tooltip { font: 600 12px Inter, system-ui, sans-serif; color: #1B1F1D; border: 0; border-radius: 10px; padding: 6px 10px; box-shadow: 0 8px 20px -10px rgba(27,31,29,0.6); }
`;
let cssAdded = false;
export const HAS_LEADS_MAP = true;

/**
 * Web: the leads on this page, from above (redesign, Dec 22: "leads on a map"). A filled dot fits the buy box,
 * a ring doesn't yet. Hover for the address and max offer, click to analyze it. Owner names are never on the map.
 * The picture comes from mapTiles.ts, shown live.
 */
export default function LeadsMap({ leads, onPick }: { leads: Lead[]; onPick: (l: Lead) => void }) {
  const host = useRef<ComponentRef<typeof View>>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const placed = leads.filter((l) => l.lat != null && l.lng != null);
  const key = placed.map((l) => `${l.id}:${l.fits_box ? 1 : 0}:${l.max_offer ?? ""}`).join("|");

  useEffect(() => {
    if (!placed.length) return;
    if (!cssAdded) {
      const s = document.createElement("style");
      s.textContent = CSS;
      document.head.appendChild(s);
      cssAdded = true;
    }
    const el = host.current as unknown as HTMLElement;
    el.classList.add("acq-leads");
    el.style.background = C.sunk;
    const m = L.map(el, { zoomControl: true, scrollWheelZoom: false, attributionControl: true });
    m.attributionControl.setPrefix(false);
    addImagery(m);
    const pts: L.LatLngExpression[] = [];
    // rings first, then the ones that fit, so a fit is never hidden under a ring
    for (const l of [...placed].sort((a, b) => Number(!!a.fits_box) - Number(!!b.fits_box))) {
      const at: L.LatLngExpression = [l.lat as number, l.lng as number];
      pts.push(at);
      const dot = L.circleMarker(at, l.fits_box ? { radius: 8, color: "#FFFFFF", weight: 2, fillColor: ON_LIGHT.green, fillOpacity: 1 } : { radius: 6, color: "#FFFFFF", weight: 2, fillColor: "#FFFFFF", fillOpacity: 0.25 });
      dot.bindTooltip(`${l.address}${l.max_offer != null ? ` · max offer ${money(l.max_offer)}` : ""}${l.fits_box ? " · fits your buy box" : ""}`, { direction: "top", offset: [0, -6] });
      dot.on("click", () => pick.current(l));
      dot.addTo(m);
    }
    m.fitBounds(L.latLngBounds(pts).pad(0.12), { maxZoom: 16 });
    return () => {
      m.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!placed.length) return <Text style={{ color: C.muted, fontSize: 13 }}>None of these leads has a location on file yet. A lead gets one when Analyst values it.</Text>;
  return (
    <View style={{ gap: 8 }}>
      <View ref={host} accessibilityLabel={`Map of ${placed.length} leads. The table view lists the same leads.`} style={{ height: 520, borderRadius: 22, overflow: "hidden", borderWidth: 1, borderColor: C.line }} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16, alignItems: "center" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: ON_LIGHT.green, borderWidth: 2, borderColor: C.line }} />
          <Text style={{ color: C.muted, fontSize: 13 }}>fits your buy box</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View style={{ width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: C.silver }} />
          <Text style={{ color: C.muted, fontSize: 13 }}>doesn't fit, or not valued yet</Text>
        </View>
        <Text style={{ color: C.muted, fontSize: 13 }}>
          {placed.length.toLocaleString("en-US")} of the {leads.length.toLocaleString("en-US")} leads shown have a location (a lead gets one when Analyst values it). Click a dot to analyze it.
        </Text>
      </View>
    </View>
  );
}
