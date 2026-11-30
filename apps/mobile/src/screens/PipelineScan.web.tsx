import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, Pressable, Text, View, useWindowDimensions } from "react-native";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { listDeals, modeOf, money, stageLabel, type DealListRow, type DealRow } from "../data";
import { nice } from "../format";
import { useNav } from "../nav";
import { C } from "../theme";

const DETROIT: [number, number] = [42.3486, -83.0567];
const STEPS = ["PULLING THE PARCEL", "READING 12 MONTHS OF SALES", "CHECKING RENOVATED COMPS", "TRACING INVESTOR DEEDS", "RE-CHECKING YOUR MAX OFFER"];
const HOLD = 7000; // ms on each house

const CSS = `
@keyframes ares-pulse { 0% { transform: scale(0.4); opacity: 1 } 100% { transform: scale(2.6); opacity: 0 } }
.ares-target { position: relative; width: 22px; height: 22px; }
.ares-target .dot { position: absolute; inset: 6px; background: #366948; border: 2px solid #ECEBE6; border-radius: 50%; box-shadow: 0 0 14px rgba(54,105,72,0.9); }
.ares-target .ring { position: absolute; inset: 0; border: 2px solid #ECEBE6; border-radius: 50%; animation: ares-pulse 1.4s ease-out infinite; }
.ares-pin { width: 10px; height: 10px; border-radius: 50%; background: rgba(236,235,230,0.9); border: 2px solid #366948; }
.ares-map .leaflet-control-attribution { background: rgba(245,243,236,0.85); color: #4A5057; font-size: 10px; }
.ares-map .leaflet-control-attribution a { color: #4A5057; }
`;
let cssAdded = false;

type Spot = DealRow & { lat: number; lng: number };

/**
 * WEB, Analyze before a search: the agents working the pipeline, live. The same satellite map as the search
 * flies to each deal in turn, runs the checks, locks on and shows what the agents know about it.
 */
export default function PipelineScan() {
  const nav = useNav();
  const { height } = useWindowDimensions();
  const host = useRef<unknown>(null);
  const map = useRef<L.Map | null>(null);
  const [deals, setDeals] = useState<Spot[] | null>(null);
  const [i, setI] = useState(0);
  const [step, setStep] = useState(0);
  const [locked, setLocked] = useState(false);
  const [boxW, setBoxW] = useState(900);
  const sweep = useRef(new Animated.Value(0)).current;

  // the pipeline (one per address), with a spot on the map
  useEffect(() => {
    listDeals()
      .then((d) => {
        const seen = new Set<string>();
        const spots = d.filter((x): x is Spot => {
          if (x.stage === "dead" || x.stage === "closed" || x.lat == null || x.lng == null) return false;
          const k = x.address.toUpperCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        setDeals(spots);
      })
      .catch(() => setDeals([]));
  }, [nav.version]);

  // map
  useEffect(() => {
    if (!cssAdded) {
      const s = document.createElement("style");
      s.textContent = CSS;
      document.head.appendChild(s);
      cssAdded = true;
    }
    const el = host.current as unknown as HTMLElement;
    el.classList.add("ares-map");
    const m = L.map(el, { center: DETROIT, zoom: 12, zoomControl: false, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false, attributionControl: true });
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Imagery © Esri, Maxar, Earthstar Geographics" }).addTo(m);
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, opacity: 0.55 }).addTo(m);
    map.current = m;
    const loop = Animated.loop(Animated.timing(sweep, { toValue: 1, duration: 2200, easing: Easing.linear, useNativeDriver: false }));
    loop.start();
    return () => {
      loop.stop();
      m.remove();
      map.current = null;
    };
  }, [sweep]);

  // a pin for every deal
  useEffect(() => {
    const m = map.current;
    if (!m || !deals?.length) return;
    const pins = deals.map((d) => L.marker([d.lat, d.lng], { icon: L.divIcon({ className: "", html: '<div class="ares-pin"></div>', iconSize: [10, 10], iconAnchor: [5, 5] }) }).addTo(m));
    return () => pins.forEach((p) => p.remove());
  }, [deals]);

  // one house at a time: fly in, run the checks, lock, move on
  useEffect(() => {
    const m = map.current;
    if (!m || !deals?.length) return;
    const d = deals[i % deals.length];
    setLocked(false);
    setStep(0);
    m.flyTo([d.lat, d.lng], 17, { duration: 2.2, easeLinearity: 0.3 });
    const steps = STEPS.map((_, k) => setTimeout(() => setStep(k), 600 + k * 650));
    let marker: L.Marker | null = null;
    const lock = setTimeout(() => {
      setLocked(true);
      marker = L.marker([d.lat, d.lng], { icon: L.divIcon({ className: "", html: '<div class="ares-target"><div class="ring"></div><div class="dot"></div></div>', iconSize: [22, 22], iconAnchor: [11, 11] }) }).addTo(m);
    }, 600 + STEPS.length * 650);
    const next = setTimeout(() => setI((n) => n + 1), HOLD);
    return () => {
      steps.forEach(clearTimeout);
      clearTimeout(lock);
      clearTimeout(next);
      marker?.remove();
    };
  }, [deals, i]);

  // no pipeline yet: drift over the city
  useEffect(() => {
    if (!deals || deals.length) return;
    const pts: [number, number][] = [[42.3801, -83.0961], [42.3612, -83.0201], [42.3389, -83.0702], [42.3955, -83.0488]];
    let k = 0;
    const t = setInterval(() => map.current?.flyTo(pts[k++ % pts.length], 13, { duration: 3, easeLinearity: 0.4 }), 3500);
    return () => clearInterval(t);
  }, [deals]);

  const d = deals?.length ? deals[i % deals.length] : null;
  // market evidence only; buyer names show in investor mode (Agent Re-point Spec)
  const buyer = useMemo(() => (nav.profile.mode === "homebuyer" ? null : (d as DealListRow | null)?.top_buyer ?? null), [d, nav.profile.mode]);
  const narrow = boxW < 700;
  const y = sweep.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] });
  const corner = { position: "absolute" as const, width: 28, height: 28, borderColor: locked ? "#9FE0B4" : "#ECEBE6" };
  const panel = { backgroundColor: "rgba(245,243,236,0.94)", borderRadius: 6, paddingHorizontal: 14, paddingVertical: 10 };

  return (
    <View onLayout={(e) => setBoxW(e.nativeEvent.layout.width)} style={{ height: Math.max(420, height - 520), borderColor: locked ? C.gold : C.line, borderWidth: 1, borderRadius: 8, overflow: "hidden", backgroundColor: C.sunk }}>
      <View ref={host as never} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />
      <View pointerEvents="box-none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 500 }}>
        <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: locked ? "rgba(20,30,25,0.05)" : "rgba(20,30,25,0.16)" }} />
        {[20, 40, 60, 80].map((p) => (
          <View pointerEvents="none" key={"v" + p} style={{ position: "absolute", top: 0, bottom: 0, left: `${p}%`, width: 1, backgroundColor: "rgba(245,243,236,0.14)" }} />
        ))}
        {[25, 50, 75].map((p) => (
          <View pointerEvents="none" key={"h" + p} style={{ position: "absolute", left: 0, right: 0, top: `${p}%`, height: 1, backgroundColor: "rgba(245,243,236,0.14)" }} />
        ))}
        {!locked && <Animated.View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: y, height: 2, backgroundColor: "#ECEBE6", opacity: 0.85, boxShadow: "0 0 16px rgba(54,105,72,0.9)" } as object} />}

        {/* reticle */}
        <View pointerEvents="none" style={{ position: "absolute", width: 150, height: 150, left: "50%", top: "50%", marginLeft: -75, marginTop: -75 }}>
          <View style={[corner, { top: 0, left: 0, borderTopWidth: 2, borderLeftWidth: 2 }]} />
          <View style={[corner, { top: 0, right: 0, borderTopWidth: 2, borderRightWidth: 2 }]} />
          <View style={[corner, { bottom: 0, left: 0, borderBottomWidth: 2, borderLeftWidth: 2 }]} />
          <View style={[corner, { bottom: 0, right: 0, borderBottomWidth: 2, borderRightWidth: 2 }]} />
        </View>

        {/* what's happening */}
        <View pointerEvents="none" style={[panel, { position: "absolute", top: 18, left: 20, right: narrow ? 20 : undefined, gap: 4 }]}>
          <Text style={{ color: locked ? C.green : C.red, fontSize: 12, letterSpacing: 3, fontWeight: "900" }}>
            YOUR AGENTS · {d ? (locked ? "CHECKED" : "CHECKING YOUR PIPELINE") : "WATCHING YOUR MARKETS"}
          </Text>
          <Text style={{ color: C.ink, fontSize: narrow ? 15 : 18, letterSpacing: 2, fontWeight: "700" }}>
            {d ? (locked ? nice(d.address) : `${STEPS[step]}…`) : "Your deals show up here as your agents add them"}
          </Text>
        </View>
        {d && !narrow && (
          <View pointerEvents="none" style={[panel, { position: "absolute", top: 18, right: 20, alignItems: "flex-end", gap: 2 }]}>
            <Text style={{ color: C.muted, fontSize: 11, letterSpacing: 2, fontFamily: "monospace" }}>
              DEAL {(i % deals!.length) + 1} OF {deals!.length}
            </Text>
            <Text style={{ color: C.muted, fontSize: 11, letterSpacing: 2, fontFamily: "monospace" }}>LAT {d.lat.toFixed(5)}</Text>
            <Text style={{ color: C.muted, fontSize: 11, letterSpacing: 2, fontFamily: "monospace" }}>LNG {d.lng.toFixed(5)}</Text>
          </View>
        )}

        {d && !narrow && (
          <View pointerEvents="none" style={[panel, { position: "absolute", bottom: 20, left: 20, gap: 5 }]}>
            {STEPS.map((l, k) => {
              const done = locked || k < step;
              return (
                <Text key={l} style={{ color: done ? C.green : k === step ? C.red : C.silver, fontSize: 11, letterSpacing: 2, fontFamily: "monospace" }}>
                  {done ? "■" : k === step ? "▶" : "□"} {l}
                </Text>
              );
            })}
          </View>
        )}

        {/* the result for this house */}
        {d && locked && (
          <Pressable
            onPress={() => nav.go({ tab: "deals", dealId: d.id })}
            style={[panel, { position: "absolute", bottom: 20, right: 20, left: narrow ? 20 : undefined, width: narrow ? undefined : 330, gap: 4, borderColor: C.gold, borderWidth: 1, paddingVertical: 12 }]}
            accessibilityRole="button"
          >
            <Text style={{ color: C.gold, fontSize: 10, letterSpacing: 2, fontWeight: "900" }}>{stageLabel(d.stage, modeOf(nav.profile)).toUpperCase()}</Text>
            <Text style={{ color: C.ink, fontSize: 18, fontWeight: "800" }}>{nice(d.address)}</Text>
            {d.arv_low != null && (
              <Text style={{ color: C.ink, fontSize: 13 }}>
                Fixed up {money(d.arv_low)}–{money(d.arv_high ?? d.arv_low)}
                {d.rehab != null ? ` · repairs ${money(d.rehab)}` : ""}
              </Text>
            )}
            {d.max_offer != null && <Text style={{ color: C.hot, fontSize: 20, fontWeight: "800" }}>Offer up to {money(d.max_offer)}</Text>}
            {buyer && <Text style={{ color: C.muted, fontSize: 12 }}>Bought closest: {nice(buyer)}</Text>}
            <Text style={{ color: C.gold, fontSize: 12, fontWeight: "700", marginTop: 2 }}>Open deal →</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}
