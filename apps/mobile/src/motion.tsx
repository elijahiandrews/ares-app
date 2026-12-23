import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, type StyleProp, type ViewStyle } from "react-native";

// Movement for the redesign (Dec 22): numbers count up, cards rise in one after another, the live dot breathes.
// Everything here stands still when the person has asked their device for less motion.

let reduced = Platform.OS === "web" && typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
if (Platform.OS !== "web") AccessibilityInfo.isReduceMotionEnabled().then((v) => (reduced = v)).catch(() => {});
export const reducedMotion = () => reduced;

const native = Platform.OS !== "web";

/** Counts from the last value shown to `value` over about a second. Returns the number to show now. */
export function useCountUp(value: number, ms = 900): number {
  const [shown, setShown] = useState(reduced ? value : 0);
  const from = useRef(reduced ? value : 0);
  useEffect(() => {
    if (reduced || from.current === value) {
      from.current = value;
      setShown(value);
      return;
    }
    const a = from.current, t0 = Date.now();
    let raf = 0;
    const step = () => {
      const k = Math.min(1, (Date.now() - t0) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      const v = Math.round(a + (value - a) * e);
      from.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}

/** Fades and lifts its children into place once; `index` delays each one a little so a row arrives in order. */
export function Rise({ index = 0, style, children }: { index?: number; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const t = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) return;
    const a = Animated.timing(t, { toValue: 1, duration: 520, delay: Math.min(index, 8) * 70, easing: Easing.out(Easing.cubic), useNativeDriver: native });
    a.start();
    return () => a.stop();
  }, [t, index]);
  return <Animated.View style={[style, { opacity: t, transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }] }]}>{children}</Animated.View>;
}

/** A dot that breathes while something is live. */
export function Pulse({ color, size = 8, on = true }: { color: string; size?: number; on?: boolean }) {
  const t = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced || !on) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(t, { toValue: 0.35, duration: 1100, useNativeDriver: native }),
        Animated.timing(t, { toValue: 1, duration: 1100, useNativeDriver: native }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [t, on]);
  return <Animated.View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, opacity: t }} />;
}

/** Web: a card that lifts a little under the pointer. Add to a Pressable's style with its `hovered` flag. */
export const lift = (hovered: boolean | undefined): ViewStyle =>
  Platform.OS !== "web"
    ? {}
    : ({
        transitionProperty: "transform, box-shadow",
        transitionDuration: reduced ? "0s" : "0.2s",
        transform: [{ translateY: hovered && !reduced ? -4 : 0 }],
        boxShadow: hovered ? "0 18px 34px -20px rgba(27,31,29,0.5)" : "none",
      } as unknown as ViewStyle);
