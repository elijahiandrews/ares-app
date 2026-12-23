import { useEffect, useRef, useState } from "react";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import MapView, { Marker } from "react-native-maps";
import { C, ON_LIGHT, themed } from "../theme";

type LatLng = { lat: number; lng: number };

const DETROIT = { latitude: 42.3486, longitude: -83.0567 };
// Where the camera sweeps while the county answers.
const SWEEP = [
  { latitude: 42.3801, longitude: -83.0961 },
  { latitude: 42.3612, longitude: -83.0201 },
  { latitude: 42.3389, longitude: -83.0702 },
  { latitude: 42.3955, longitude: -83.0488 },
];
const LINES = ["PULLING COUNTY PARCELS", "MATCHING THE ADDRESS", "READING 12 MONTHS OF SALES", "TRACING INVESTOR DEEDS", "RUNNING THE NUMBERS"];

/**
 * Non-interactive map: sweeps Detroit while the search runs, locks onto the lot when found,
 * then hands off to the PROPERTY FOUND card.
 */
export default function MapScan({ target, address, onLocked }: { target: LatLng | null | undefined; address?: string; onLocked: () => void }) {
  const s = styles();
  const map = useRef<MapView>(null);
  const [line, setLine] = useState(0);
  const [locked, setLocked] = useState(false);
  const sweep = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(1)).current;

  // scan line + status text
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(sweep, { toValue: 1, duration: 1600, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    const t = setInterval(() => setLine((l) => (l + 1) % LINES.length), 1100);
    return () => {
      loop.stop();
      clearInterval(t);
    };
  }, [sweep]);

  // camera sweep until there's a target
  useEffect(() => {
    if (target !== undefined) return;
    let i = 0;
    const move = () => {
      const c = SWEEP[i++ % SWEEP.length];
      map.current?.animateCamera({ center: c, zoom: 13, altitude: 9000, heading: (i * 37) % 360, pitch: 30 }, { duration: 1400 });
    };
    move();
    const t = setInterval(move, 1500);
    return () => clearInterval(t);
  }, [target]);

  // lock on, then hand off
  useEffect(() => {
    if (target === undefined) return;
    if (target === null) {
      onLocked();
      return;
    }
    const center = { latitude: target.lat, longitude: target.lng };
    map.current?.animateCamera({ center, zoom: 18.5, altitude: 350, heading: 0, pitch: 45 }, { duration: 1800 });
    const a = setTimeout(() => setLocked(true), 1700);
    const b = setTimeout(() => Animated.timing(fade, { toValue: 0, duration: 450, useNativeDriver: true }).start(onLocked), 3000);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
    // onLocked is stable for one search
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const y = sweep.interpolate({ inputRange: [0, 1], outputRange: [0, 260] });

  return (
    <Animated.View style={[s.wrap, { opacity: fade }]} pointerEvents="none">
      <MapView
        ref={map}
        style={StyleSheet.absoluteFill}
        mapType="satellite"
        initialCamera={{ center: DETROIT, zoom: 11, altitude: 30000, heading: 0, pitch: 0 }}
        scrollEnabled={false}
        zoomEnabled={false}
        rotateEnabled={false}
        pitchEnabled={false}
        toolbarEnabled={false}
        showsCompass={false}
        showsPointsOfInterests={false}
        showsBuildings
      >
        {locked && target && <Marker coordinate={{ latitude: target.lat, longitude: target.lng }} pinColor={C.gold} />}
      </MapView>
      <View style={s.tint} />
      {!locked && <Animated.View style={[s.scan, { transform: [{ translateY: y }] }]} />}
      <View style={s.reticle}>
        <View style={[s.corner, { top: 0, left: 0, borderTopWidth: 2, borderLeftWidth: 2 }]} />
        <View style={[s.corner, { top: 0, right: 0, borderTopWidth: 2, borderRightWidth: 2 }]} />
        <View style={[s.corner, { bottom: 0, left: 0, borderBottomWidth: 2, borderLeftWidth: 2 }]} />
        <View style={[s.corner, { bottom: 0, right: 0, borderBottomWidth: 2, borderRightWidth: 2 }]} />
      </View>
      <View style={s.hud}>
        <Text style={s.hudTop}>ACQ.DESK · {locked ? "TARGET LOCKED" : "SEARCHING"}</Text>
        <Text style={s.hudLine}>{locked ? address ?? "" : `${LINES[line]}…`}</Text>
      </View>
    </Animated.View>
  );
}

const styles = themed(() => StyleSheet.create({
  wrap: { height: 260, overflow: "hidden", borderColor: C.line, borderWidth: 1, borderRadius: 8, backgroundColor: C.sunk },
  tint: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(20,30,25,0.15)" },
  scan: { position: "absolute", left: 0, right: 0, height: 2, backgroundColor: "#F8F8FF", opacity: 0.9, shadowColor: C.gold, shadowOpacity: 1, shadowRadius: 8 },
  reticle: { position: "absolute", width: 90, height: 90, left: "50%", top: "50%", marginLeft: -45, marginTop: -45 },
  corner: { position: "absolute", width: 18, height: 18, borderColor: "#F8F8FF" },
  hud: { position: "absolute", left: 12, right: 12, bottom: 10, gap: 2, backgroundColor: "rgba(245,243,236,0.92)", borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6 },
  hudTop: { color: ON_LIGHT.red, fontSize: 11, letterSpacing: 3, fontWeight: "800" },
  hudLine: { color: ON_LIGHT.ink, fontSize: 13, letterSpacing: 2, fontWeight: "600" },
}));
