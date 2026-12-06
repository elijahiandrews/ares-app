import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Text, View } from "react-native";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { C } from "../theme";

type LatLng = { lat: number; lng: number };

const DETROIT: [number, number] = [42.3486, -83.0567];
const SWEEP: [number, number][] = [
  [42.3801, -83.0961],
  [42.3612, -83.0201],
  [42.3389, -83.0702],
  [42.3955, -83.0488],
  [42.4122, -83.1404],
  [42.3712, -83.1123],
];
const LINES = ["PULLING COUNTY PARCELS", "MATCHING THE ADDRESS", "READING 12 MONTHS OF SALES", "MEASURING SALES WITHIN 1 MILE", "TRACING INVESTOR DEEDS", "RUNNING YOUR NUMBERS"];

// pulse ring for the locked target, injected once
const CSS = `
@keyframes ares-pulse { 0% { transform: scale(0.4); opacity: 1 } 100% { transform: scale(2.6); opacity: 0 } }
.ares-target { position: relative; width: 22px; height: 22px; }
.ares-target .dot { position: absolute; inset: 6px; background: #366948; border: 2px solid #F8F8FF; border-radius: 50%; box-shadow: 0 0 14px rgba(54,105,72,0.9); }
.ares-target .ring { position: absolute; inset: 0; border: 2px solid #F8F8FF; border-radius: 50%; animation: ares-pulse 1.4s ease-out infinite; }
.ares-map .leaflet-control-attribution { background: rgba(245,243,236,0.85); color: #4A5057; font-size: 10px; }
.ares-map .leaflet-control-attribution a { color: #4A5057; }
`;
let cssAdded = false;

/**
 * WEB: the immersive version of the search. Satellite imagery sweeps Detroit while the county answers,
 * dives onto the lot, locks, then hands off to the PROPERTY FOUND card. Look, don't touch: no panning or zooming.
 */
export default function MapScan({ target, address, onLocked }: { target: LatLng | null | undefined; address?: string; onLocked: () => void }) {
  const host = useRef<unknown>(null);
  const map = useRef<L.Map | null>(null);
  const [line, setLine] = useState(0);
  const [locked, setLocked] = useState(false);
  const [center, setCenter] = useState<LatLng>({ lat: DETROIT[0], lng: DETROIT[1] });
  const [elapsed, setElapsed] = useState(0);
  const sweep = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(0)).current;

  // map
  useEffect(() => {
    if (!cssAdded) {
      const s = document.createElement("style");
      s.textContent = CSS;
      document.head.appendChild(s);
      cssAdded = true;
    }
    const el = host.current as unknown as HTMLElement;
    const m = L.map(el, {
      center: DETROIT,
      zoom: 11,
      zoomControl: false,
      dragging: false,
      scrollWheelZoom: false,
      doubleClickZoom: false,
      boxZoom: false,
      keyboard: false,
      touchZoom: false,
      attributionControl: true,
    });
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 19,
      attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
    }).addTo(m);
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, opacity: 0.55 }).addTo(m);
    m.on("move", () => {
      const c = m.getCenter();
      setCenter({ lat: c.lat, lng: c.lng });
    });
    map.current = m;
    Animated.timing(fade, { toValue: 1, duration: 500, useNativeDriver: false }).start();
    return () => {
      m.remove();
      map.current = null;
    };
  }, [fade]);

  // scan line, status text, clock
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(sweep, { toValue: 1, duration: 2200, easing: Easing.linear, useNativeDriver: false }));
    loop.start();
    const t = setInterval(() => setLine((l) => (l + 1) % LINES.length), 1300);
    const start = Date.now();
    const c = setInterval(() => setElapsed((Date.now() - start) / 1000), 100);
    return () => {
      loop.stop();
      clearInterval(t);
      clearInterval(c);
    };
  }, [sweep]);

  // sweep the city until there's a target
  useEffect(() => {
    if (target !== undefined) return;
    let i = 0;
    const move = () => map.current?.flyTo(SWEEP[i++ % SWEEP.length], 13 + (i % 2), { duration: 2.1, easeLinearity: 0.4 });
    const first = setTimeout(move, 400);
    const t = setInterval(move, 2300);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [target]);

  // dive, lock, hand off
  useEffect(() => {
    if (target === undefined) return;
    if (target === null) {
      onLocked();
      return;
    }
    const m = map.current;
    m?.stop();
    m?.flyTo([target.lat, target.lng], 18, { duration: 2.6, easeLinearity: 0.2 });
    let marker: L.Marker | null = null;
    const a = setTimeout(() => {
      setLocked(true);
      if (m) marker = L.marker([target.lat, target.lng], { icon: L.divIcon({ className: "", html: '<div class="ares-target"><div class="ring"></div><div class="dot"></div></div>', iconSize: [22, 22], iconAnchor: [11, 11] }) }).addTo(m);
    }, 2700);
    const b = setTimeout(() => Animated.timing(fade, { toValue: 0, duration: 600, useNativeDriver: false }).start(() => onLocked()), 4600);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
      marker?.remove();
    };
    // onLocked is stable for one search
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const [boxW, setBoxW] = useState(800);
  const narrow = boxW < 600;
  const y = sweep.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] });
  const corner = { position: "absolute" as const, width: 28, height: 28, borderColor: locked ? "#9FE0B4" : "#F8F8FF" };

  return (
    <Animated.View onLayout={(e) => setBoxW(e.nativeEvent.layout.width)} style={{ opacity: fade, height: narrow ? 400 : 520, borderColor: locked ? C.gold : C.line, borderWidth: 1, borderRadius: 8, overflow: "hidden", backgroundColor: C.sunk }}>
      <View ref={host as never} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />
      {/* everything over the map ignores the mouse, so the map can't be moved */}
      <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 500 }}>
        <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: locked ? "rgba(20,30,25,0.05)" : "rgba(20,30,25,0.18)" }} />
        {/* grid */}
        {[20, 40, 60, 80].map((p) => (
          <View key={"v" + p} style={{ position: "absolute", top: 0, bottom: 0, left: `${p}%`, width: 1, backgroundColor: "rgba(245,243,236,0.16)" }} />
        ))}
        {[25, 50, 75].map((p) => (
          <View key={"h" + p} style={{ position: "absolute", left: 0, right: 0, top: `${p}%`, height: 1, backgroundColor: "rgba(245,243,236,0.16)" }} />
        ))}
        {!locked && <Animated.View style={{ position: "absolute", left: 0, right: 0, top: y, height: 2, backgroundColor: "#F8F8FF", opacity: 0.9, boxShadow: "0 0 16px rgba(54,105,72,0.9)" } as object} />}

        {/* reticle */}
        <View style={{ position: "absolute", width: 150, height: 150, left: "50%", top: "50%", marginLeft: -75, marginTop: -75 }}>
          <View style={[corner, { top: 0, left: 0, borderTopWidth: 2, borderLeftWidth: 2 }]} />
          <View style={[corner, { top: 0, right: 0, borderTopWidth: 2, borderRightWidth: 2 }]} />
          <View style={[corner, { bottom: 0, left: 0, borderBottomWidth: 2, borderLeftWidth: 2 }]} />
          <View style={[corner, { bottom: 0, right: 0, borderBottomWidth: 2, borderRightWidth: 2 }]} />
          <View style={{ position: "absolute", left: 74, top: 60, width: 2, height: 30, backgroundColor: "rgba(245,243,236,0.6)" }} />
          <View style={{ position: "absolute", top: 74, left: 60, height: 2, width: 30, backgroundColor: "rgba(245,243,236,0.6)" }} />
        </View>

        {/* HUD */}
        <View style={{ position: "absolute", top: 18, left: 22, right: narrow ? 22 : undefined, gap: 4, backgroundColor: "rgba(245,243,236,0.92)", borderRadius: 6, paddingHorizontal: 12, paddingVertical: 8 }}>
          <Text style={{ color: locked ? C.green : C.red, fontSize: 13, letterSpacing: 4, fontWeight: "900" }}>ACQ. DESK · {locked ? "TARGET LOCKED" : "SEARCHING"}</Text>
          <Text style={{ color: C.ink, fontSize: narrow ? 15 : 18, letterSpacing: narrow ? 2 : 3, fontWeight: "700" }}>{locked ? address ?? "" : `${LINES[line]}…`}</Text>
        </View>
        {!narrow && <View style={{ position: "absolute", top: 18, right: 22, alignItems: "flex-end", gap: 4, backgroundColor: "rgba(245,243,236,0.92)", borderRadius: 6, paddingHorizontal: 12, paddingVertical: 8 }}>
          <Text style={{ color: C.muted, fontSize: 11, letterSpacing: 2, fontFamily: "monospace" }}>LAT {center.lat.toFixed(5)}</Text>
          <Text style={{ color: C.muted, fontSize: 11, letterSpacing: 2, fontFamily: "monospace" }}>LNG {center.lng.toFixed(5)}</Text>
          <Text style={{ color: C.muted, fontSize: 11, letterSpacing: 2, fontFamily: "monospace" }}>T+{elapsed.toFixed(1)}s</Text>
        </View>}
        <View style={{ position: "absolute", bottom: 22, left: 22, gap: 6, backgroundColor: "rgba(245,243,236,0.92)", borderRadius: 6, paddingHorizontal: 12, paddingVertical: 8 }}>
          {LINES.map((l, i) => {
            const done = locked || i < line;
            return (
              <Text key={l} style={{ color: done ? C.green : i === line ? C.red : C.silver, fontSize: 11, letterSpacing: 2, fontFamily: "monospace" }}>
                {done ? "■" : i === line ? "▶" : "□"} {l}
              </Text>
            );
          })}
        </View>
        {!narrow && <Text style={{ position: "absolute", bottom: 22, right: 22, color: C.steel, fontSize: 11, letterSpacing: 2, backgroundColor: "rgba(245,243,236,0.92)", borderRadius: 6, paddingHorizontal: 12, paddingVertical: 8 }}>LIVE · CITY OF DETROIT COUNTY RECORDS</Text>}
      </View>
    </Animated.View>
  );
}
