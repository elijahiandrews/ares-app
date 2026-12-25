import { useEffect, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Modal, Pressable, Text, View, useWindowDimensions } from "react-native";
import { Feather } from "@expo/vector-icons";
import { switchPatch, VERSION_ORDER, versionOf, VERSIONS, type AppMode } from "@ares/engine/src/appMode";
import { useNav, type Nav } from "../nav";
import { supabase, type Profile } from "../supabase";
import { C, ui } from "../theme";
import { onHomePlan } from "../billing";

export const VERSION_ICON: Record<AppMode, keyof typeof Feather.glyphMap> = { homebuyer: "home", investor: "trending-up", wholesaler: "repeat" };

/** What an account is told before it switches: the screens and the offer math change, the plan doesn't. */
export const switchNote = (from: AppMode, to: AppMode) =>
  `Your screens change, and offers use that version's math${to === "wholesaler" ? ", with your assignment fee taken off" : to === "homebuyer" ? ", inside your budget" : ""}. ` +
  `${from === "homebuyer" ? "Offers" : "Max offers"} you approved stay as they are; the rest are worked out again. Your plan and price don't change.`;

/**
 * The $50 Homebuyer plan covers the Homebuyer version only, for as long as it runs. The database holds the account there
 * (lock_homebuyer_mode), so say so before trying: switching is never a way to get Acq.Desk at the Homebuyer price.
 * The way up is Plan & billing (UpgradeCard). `held` comes from useHeld.
 */
export const heldNote = (held: boolean, to: AppMode): string | null =>
  held && to !== "homebuyer" ? `Your Homebuyer plan covers the Homebuyer version only. ${VERSIONS[to].name} comes with Acq.Desk, and you can move your plan up any time.` : null;

/** Whether a running Homebuyer plan holds this account. Checked when `ask` turns true. False until known: the database still decides. */
export function useHeld(ask: boolean): boolean {
  const p = useNav().profile;
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!ask) return;
    let live = true;
    onHomePlan(p).then((h) => live && setHeld(h)).catch(() => null);
    return () => {
      live = false;
    };
  }, [ask, p.id, p.plan]);
  return held;
}

/** Switches a signed-in account's version. True when it saved. */
export async function switchAccount(nav: Nav, m: AppMode): Promise<boolean> {
  const p = nav.profile;
  const { data, error } = await supabase.from("profiles").update(switchPatch(p, m)).eq("id", p.id).select("*").single();
  if (error || !data) {
    nav.toast("Couldn't switch. Check your connection and try again.");
    return false;
  }
  if (data.mode !== m) {
    // a running Homebuyer plan: the database kept the version it covers
    nav.setProfile({ ...(data as Profile), team: p.team } as Profile);
    nav.toast(`Your plan covers the ${versionOf(data.mode).name} version only. You can move it up in Plan & billing.`);
    return false;
  }
  // leads and open deals are re-checked with the new version's math; if that doesn't answer, the agents do it on their next run
  await supabase.functions.invoke("lookup", { body: { action: "box_rescore" } }).catch(() => null);
  nav.setProfile({ ...(data as Profile), team: p.team } as Profile);
  nav.touch();
  nav.toast(`You're on the ${VERSIONS[m].name} version.`);
  nav.go({ tab: VERSIONS[m].start });
  return true;
}

/**
 * The version switch in the top bar (Elijah, Dec 23: "there needs to be an easy to see toggle for the site version in
 * the top bar"): always says which version you're in, and opens the three. A visitor switches in one tap; an account
 * confirms first, because its offer math changes. A teammate works in the owner's version, so it isn't offered.
 */
export default function VersionSwitch({ small = false }: { small?: boolean }) {
  const nav = useNav();
  const { width } = useWindowDimensions();
  const button = useRef<ComponentRef<typeof View>>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const [next, setNext] = useState<AppMode | null>(null);
  const [busy, setBusy] = useState(false);
  const now = nav.app.mode;
  const held = useHeld(!!at && !nav.sample);
  const menu = Math.min(320, width - 24);
  const close = () => {
    setAt(null);
    setNext(null);
  };
  useEffect(close, [nav.route, width]);
  if (nav.profile.team?.role === "member") return null;

  const pick = (m: AppMode) => {
    if (m === now) return close();
    if (nav.sample) {
      close();
      return nav.switchVersion(m);
    }
    setNext(m);
  };
  const confirm = async () => {
    if (!next || busy) return;
    setBusy(true);
    await switchAccount(nav, next);
    setBusy(false);
    close();
  };

  return (
    <>
      <Pressable
        ref={button}
        onPress={() => (at ? close() : button.current?.measureInWindow((x: number, y: number, _w: number, h: number) => setAt({ top: y + h + 8, left: Math.max(12, Math.min(x, width - menu - 12)) })))}
        accessibilityRole="button"
        accessibilityState={{ expanded: !!at }}
        accessibilityLabel={`${VERSIONS[now].name} version. Switch version`}
        style={{ height: 40, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: small ? 10 : 12, borderRadius: 20, borderWidth: 1, borderColor: at ? C.gold : C.heroLine, backgroundColor: C.hero }}
      >
        {/* narrow phones drop the icon; the very narrowest drop the name instead */}
        {(width >= 385 || width < 340) && <Feather name={VERSION_ICON[now]} size={15} color={C.gold} />}
        {width >= 340 && <Text numberOfLines={1} style={{ color: C.gold, fontSize: 13, fontWeight: "700" }}>{VERSIONS[now].name}</Text>}
        <Feather name="chevron-down" size={14} color={C.gold} />
      </Pressable>
      <Modal visible={!!at} transparent animationType="fade" onRequestClose={close}>
        <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Close the version menu" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />
        {at && (
          <View style={{ position: "absolute", top: at.top, left: at.left, width: menu, borderRadius: 20, padding: 8, gap: 2, borderWidth: 1, borderColor: C.line, backgroundColor: C.card, shadowColor: "#000", shadowOpacity: 0.16, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 10 }}>
            {next ? (
              <View style={{ padding: 12, gap: 14 }}>
                <View style={{ gap: 6 }}>
                  <Text style={{ color: C.ink, fontSize: 17, fontWeight: "800" }}>{heldNote(held, next) ? `${VERSIONS[next].name} isn't on your plan` : `Switch to ${VERSIONS[next].name}?`}</Text>
                  <Text style={{ color: C.muted, fontSize: 14, lineHeight: 20 }}>{heldNote(held, next) ?? switchNote(now, next)}</Text>
                </View>
                {!!heldNote(held, next) && (
                  <Pressable style={[ui.button, { paddingVertical: 13 }]} onPress={() => { close(); nav.go({ tab: "billing" }); }} accessibilityRole="button">
                    <Text style={ui.buttonText}>See what it costs</Text>
                  </Pressable>
                )}
                {!heldNote(held, next) && <Pressable style={[ui.button, { paddingVertical: 13 }]} onPress={confirm} disabled={busy} accessibilityRole="button">
                  {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Switch to {VERSIONS[next].name}</Text>}
                </Pressable>}
                <Pressable style={[ui.ghost, { paddingVertical: 12 }]} onPress={close} disabled={busy} accessibilityRole="button">
                  <Text style={ui.ghostText}>Keep {VERSIONS[now].name}</Text>
                </Pressable>
              </View>
            ) : (
              VERSION_ORDER.map((m) => {
                const on = m === now;
                return (
                  <Pressable
                    key={m}
                    onPress={() => pick(m)}
                    accessibilityRole="button"
                    accessibilityLabel={`${VERSIONS[m].name}. ${VERSIONS[m].who}${on ? " You're on this one now." : ""}`}
                    style={(s) => ({ flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 14, backgroundColor: on ? C.hero : (s as { hovered?: boolean }).hovered || s.pressed ? C.sunk : "transparent" })}
                  >
                    <Feather name={VERSION_ICON[m]} size={18} color={C.gold} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ color: C.ink, fontSize: 15, fontWeight: "700" }}>{VERSIONS[m].name}</Text>
                      <Text style={{ color: C.muted, fontSize: 13 }}>{VERSIONS[m].who}</Text>
                    </View>
                    {on && <Feather name="check" size={17} color={C.gold} />}
                  </Pressable>
                );
              })
            )}
          </View>
        )}
      </Modal>
    </>
  );
}
