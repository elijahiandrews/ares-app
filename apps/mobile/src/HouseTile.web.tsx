import { useEffect, useRef, type ComponentRef } from "react";
import { View } from "react-native";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { addImagery, houseZoom } from "./mapTiles";
import { C } from "./theme";

const CSS = `
.acq-tile .leaflet-control-attribution { background: rgba(245,243,236,0.85); color: #4A5057; font-size: 9px; line-height: 1.3; }
.acq-tile .leaflet-control-attribution a { color: #4A5057; }
`;
let cssAdded = false;

/**
 * Web: the aerial picture of one house, from above (redesign, Dec 22). A still map: no dragging or zooming,
 * shown live from the map source and never saved (mapTiles.ts). Nothing is drawn without a location.
 */
export default function HouseTile({ lat, lng, height = 120 }: { lat: number | null; lng: number | null; height?: number }) {
  const host = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    if (lat == null || lng == null) return;
    if (!cssAdded) {
      const s = document.createElement("style");
      s.textContent = CSS;
      document.head.appendChild(s);
      cssAdded = true;
    }
    const el = host.current as unknown as HTMLElement;
    el.classList.add("acq-tile");
    el.style.background = C.sunk; // what shows until the picture arrives, or if it never does
    const m = L.map(el, { center: [lat, lng], zoom: houseZoom(), zoomControl: false, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false, attributionControl: true });
    m.attributionControl.setPrefix(false); // the picture's own credit stays; the map library's badge is too much on a tile this small
    addImagery(m, { labels: false });
    return () => {
      m.remove();
    };
  }, [lat, lng]);
  if (lat == null || lng == null) return null;
  return (
    <View
      ref={host}
      aria-hidden
      // the picture is decoration: clicks go to the card
      style={{ height, borderRadius: 18, overflow: "hidden", borderWidth: 1, borderColor: C.line, pointerEvents: "none" }}
    />
  );
}
