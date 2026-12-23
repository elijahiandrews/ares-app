import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Platform, Pressable, Text, TextInput, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { readAddress } from "@ares/engine";
import { useNav, type Route } from "../nav";
import { C } from "../theme";
import { cityLine, nice, nicePhone } from "../format";
import { modeOf, money, stageLabel } from "../data";
import { mask, useScreenshotMode } from "../privacy";
import { recentSearches, searchDesk, suggestHouses, type CountyHouse, type MyContact, type MyHouse } from "../search";

const same = (a: string, b: string) => a.toUpperCase() === b.toUpperCase();

interface Row { key: string; group: string; icon: keyof typeof Feather.glyphMap; title: string; note: string; go: Route }

/**
 * One box for everything: your deals, leads and contacts, and any house in county records. A house with a deal opens
 * the deal; any other house is analyzed. Enter analyzes a typed address, or opens the first result for a name.
 */
export default function SearchBox({ floating, initial = "", onAnalyze }: { floating?: boolean; initial?: string; onAnalyze?: (address: string, ref?: string) => void }) {
  const nav = useNav();
  const hide = useScreenshotMode();
  const mode = modeOf(nav.profile);
  const [q, setQ] = useState(initial);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState(-1);
  const [mine, setMine] = useState<{ houses: MyHouse[]; contacts: MyContact[] }>({ houses: [], contacts: [] });
  const [county, setCounty] = useState<CountyHouse[]>([]);
  const [recent, setRecent] = useState<{ address: string; zip: string | null }[]>([]);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const turn = useRef(0);
  const text = q.trim();

  useEffect(() => {
    const mineTurn = ++turn.current;
    const current = () => turn.current === mineTurn;
    setAt(-1);
    if (!open || text.length < 2) {
      setMine({ houses: [], contacts: [] });
      setCounty([]);
      setBusy(false);
      return;
    }
    setBusy(true);
    // the two sources answer on their own time; each shows as soon as it's back
    const t = setTimeout(() => {
      const a = searchDesk(text).catch(() => ({ houses: [], contacts: [] })).then((r) => { if (current()) setMine(r); });
      const b = suggestHouses(text).catch(() => []).then((r) => { if (current()) setCounty(r); });
      Promise.all([a, b]).then(() => { if (current()) setBusy(false); });
    }, 220);
    return () => clearTimeout(t);
  }, [text, open]);

  // "/" jumps to the search box from anywhere on the web app
  useEffect(() => {
    if (!floating || Platform.OS !== "web" || typeof window === "undefined") return;
    const f = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || el?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName ?? "")) return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [floating]);

  const rows = useMemo<Row[]>(() => {
    if (text.length < 2)
      return recent.map((r) => ({ key: `r${r.address}`, group: "RECENT", icon: "clock", title: nice(r.address), note: cityLine(r.zip), go: { tab: "search", address: r.zip ? `${r.address}, ${r.zip}` : r.address } }));
    const own = mine.houses.map<Row>((h) => {
      const owner = h.owner ? mask(hide, nice(h.owner)) : null;
      const bits = [h.deal_id ? stageLabel(h.stage ?? "lead", mode) : mode === "homebuyer" ? "Found by Scout" : "Scout lead", h.max_offer ? `max offer ${money(h.max_offer)}` : null, cityLine(h.zip), owner];
      return {
        key: `h${h.deal_id ?? h.lead_id}`, group: mode === "homebuyer" ? "YOUR HOMES" : "YOUR DEALS AND LEADS", icon: h.deal_id ? "layers" : "radio", title: nice(h.address), note: bits.filter(Boolean).join(" · "),
        go: h.deal_id ? { tab: "deals", dealId: h.deal_id } : { tab: "search", address: h.zip ? `${h.address}, ${h.zip}` : h.address },
      };
    });
    const houses = county
      .filter((c) => !mine.houses.some((h) => same(h.address, c.address) && (!h.zip || h.zip === c.zip)))
      .map<Row>((c) => ({ key: `c${c.ref ?? c.line}`, group: "COUNTY RECORDS", icon: "home", title: nice(c.address), note: `${c.place} ${c.zip}`.trim(), go: { tab: "search", address: c.line, ref: c.ref ?? undefined } }));
    const people = mine.contacts.map<Row>((p) => ({ key: `p${p.id}`, group: "CONTACTS", icon: "user", title: mask(hide, p.name) ?? "", note: mask(hide, nicePhone(p.phone) || p.email) ?? "", go: { tab: "buyers", find: p.name } }));
    return readAddress(text).number ? [...own, ...houses, ...people] : [...own, ...people, ...houses];
  }, [text, mine, county, recent, hide, mode]);

  function analyze(address: string, ref?: string) {
    if (onAnalyze) onAnalyze(address, ref);
    else nav.go({ tab: "search", address, ref });
  }
  function choose(r: Row) {
    setOpen(false);
    input.current?.blur();
    if (r.go.tab === "search" && r.go.address) {
      setQ(floating ? "" : nice(r.go.address));
      analyze(r.go.address, r.go.ref);
    } else {
      setQ("");
      nav.go(r.go);
    }
  }
  function submit() {
    if (at >= 0 && rows[at]) return choose(rows[at]);
    if (!text) return;
    if (readAddress(text).number) {
      setOpen(false);
      input.current?.blur();
      if (floating) setQ("");
      analyze(text);
    } else if (rows[0]) choose(rows[0]);
  }
  function key(e: { nativeEvent: { key: string }; preventDefault?: () => void }) {
    const k = e.nativeEvent.key;
    if (k === "Escape") return setOpen(false);
    if ((k !== "ArrowDown" && k !== "ArrowUp") || !rows.length) return;
    e.preventDefault?.();
    setAt((i) => (k === "ArrowDown" ? (i + 1) % rows.length : i <= 0 ? rows.length - 1 : i - 1));
  }

  const empty = open && !busy && text.length >= 2 && !rows.length;
  const typedAddress = !!readAddress(text).number;
  const show = open && (rows.length > 0 || empty);
  return (
    <View style={{ flex: 1, zIndex: 50 }}>
      {/* in the top bar it is a pill; with the list open the bottom corners square off to meet it */}
      <View style={[{ flexDirection: "row", alignItems: "center", borderColor: open ? C.gold : C.line, borderWidth: open ? 2 : 1, backgroundColor: C.card, paddingHorizontal: open ? 11 : 12, marginVertical: open ? -1 : 0 }, floating ? { borderRadius: 22, paddingHorizontal: open ? 15 : 16 } : { borderRadius: 16, paddingHorizontal: open ? 15 : 16 }, floating && show && { borderRadius: 14, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }]}>
        <Feather name="search" size={16} color={C.muted} />
        <TextInput
          ref={input}
          value={q}
          onChangeText={(v) => { setQ(v); setOpen(true); }}
          onFocus={() => {
            setOpen(true);
            recentSearches().then(setRecent).catch(() => {});
          }}
          // wait a moment so a tap on a result lands before the list closes
          onBlur={() => setTimeout(() => setOpen(false), 180)}
          onSubmitEditing={submit}
          onKeyPress={key}
          placeholder={mode === "homebuyer" ? (floating ? "Check an address" : "Type an address") : floating ? "Analyze an address" : "Address, owner or contact"}
          placeholderTextColor={C.muted}
          autoCapitalize="words"
          autoCorrect={false}
          returnKeyType="search"
          // the whole box shows focus (thicker green edge), so the field inside doesn't draw its own ring
          style={{ flex: 1, minWidth: 0, color: C.ink, ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null), fontSize: floating ? 15 : 16, paddingVertical: floating ? 11 : 14, paddingHorizontal: 10 }}
          accessibilityLabel="Search an address, owner or contact"
        />
        {busy && <ActivityIndicator size="small" color={C.gold} />}
        {!busy && !!q && (
          <Pressable onPress={() => { setQ(""); input.current?.focus(); }} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear search">
            <Feather name="x" size={16} color={C.muted} />
          </Pressable>
        )}
      </View>
      {show && (
        <View
          style={[
            { backgroundColor: C.card, borderColor: C.line, borderWidth: 1, borderTopWidth: 0 },
            floating && { position: "absolute", top: "100%", left: 0, right: 0, zIndex: 60, borderBottomLeftRadius: 14, borderBottomRightRadius: 14, overflow: "hidden", shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 8 },
          ]}
        >
          {rows.map((r, i) => (
            <View key={r.key}>
              {r.group !== rows[i - 1]?.group && <Text style={{ color: C.muted, fontSize: 11, fontWeight: "700", letterSpacing: 1.5, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 4 }}>{r.group}</Text>}
              <Pressable
                onPress={() => choose(r)}
                onHoverIn={() => setAt(i)}
                accessibilityRole="button"
                accessibilityLabel={`${r.title}, ${r.note}`}
                style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 10, minHeight: 44, backgroundColor: at === i || pressed ? C.tint : "transparent" })}
              >
                <Feather name={r.icon} size={15} color={C.gold} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={1} style={{ color: C.ink, fontSize: 15, fontWeight: "600" }}>{r.title}</Text>
                  {!!r.note && <Text numberOfLines={1} style={{ color: C.muted, fontSize: 12 }}>{r.note}</Text>}
                </View>
              </Pressable>
            </View>
          ))}
          {county.length >= 8 && <Text style={{ color: C.muted, fontSize: 12, paddingHorizontal: 12, paddingVertical: 8 }}>Add the ZIP or state to narrow it down.</Text>}
          {empty && (
            <Text style={{ color: C.muted, fontSize: 13, padding: 12 }}>
              {typedAddress ? "No match yet. Press Enter to check county records for exactly what you typed." : "Nothing on your desk matches. To check any house, start with its number."}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}
