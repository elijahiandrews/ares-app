import { Pressable, Text, View, useWindowDimensions } from "react-native";
import { Feather } from "@expo/vector-icons";
import { AGENT, AGENT_ORDER, agentKey, type AgentKey } from "../../agentIdentity";
import AgentMark, { agentColor } from "../../AgentMark";
import HouseTile from "../../HouseTile";
import { Pulse, Rise, lift, useCountUp } from "../../motion";
import { inWords, showsAgent } from "@ares/engine/src/appMode";
import { useNav } from "../../nav";
import { seeFirst, unseenRead } from "@ares/engine";
import { ago, modeOf, money, stageKey, stageLabel, stagesFor, upside, upsideLabel, type DealRow, type Mode } from "../../data";
import { C } from "../../theme";
import type { QuietDay } from "../FocusCard";
import type { NetEvent } from "./AgentNetwork";
import { nextStepText } from "@ares/engine/src/nextStep";

// The command center's pieces (redesign, Dec 22; mockups: the "AcqDesk app redesign" canvas, Command).
// Every number and line here comes from the desk's own deals, leads and agent activity. Nothing is invented:
// what the lists don't carry (a verdict needs the saved comps) is left off the card and shown on the deal.

const TILE = 28;
const WORD = ["no", "one", "two", "three", "four", "five"];
const word = (n: number) => WORD[n] ?? String(n);
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
/** Web: whether the pointer is over a Pressable (its state carries `hovered` there). */
const hoveredOf = (state: object) => !!(state as { hovered?: boolean }).hovered;

/** A money figure that counts up to its value. */
function CountMoney({ value, style }: { value: number; style: object }) {
  const v = useCountUp(Math.round(value));
  return <Text style={style}>{money(v)}</Text>;
}
function CountNumber({ value, style }: { value: number; style: object }) {
  const v = useCountUp(value);
  return <Text style={style}>{v.toLocaleString("en-US")}</Text>;
}

/** The day in one sentence: how many of today's deals still need the user, then what the agents have found. */
/** The day in one sentence, from today's picks: how many still need the user. Shared by the web header and the phone home. */
export function dayHeadline(total: number, done: number, quiet: QuietDay | null, thing: "deal" | "home" = "deal"): string {
  const left = total - done;
  return quiet
    ? quiet.title
    : left === 0
      ? total === 1
        ? `You've worked today's ${thing}. Nice work.`
        : `You've worked all ${word(total)}. Nice work.`
      : left === total
        ? `${cap(word(total))} ${total === 1 ? `${thing} needs` : `${thing}s need`} you today.`
        : `${cap(word(left))} of ${word(total)} left today.`;
}

export function DayHeader({ total, done, quiet, counts }: { total: number; done: number; quiet: QuietDay | null; counts: { total: number; priced: number; fits: number } }) {
  const nav = useNav();
  const { width } = useWindowDimensions();
  const left = total - done;
  const headline = dayHeadline(total, done, quiet, nav.app.commandCenter ? "deal" : "home");
  const found = counts.total > 0 && !nav.app.commandCenter ? `Scout has found ${counts.total.toLocaleString("en-US")} homes in your ZIPs. ${counts.fits.toLocaleString("en-US")} fit your budget.` : counts.total > 0 ? `Your agents have found ${counts.total.toLocaleString("en-US")} leads, valued ${counts.priced.toLocaleString("en-US")} and marked ${counts.fits.toLocaleString("en-US")} that fit your buy box.` : null;
  const sub = quiet ? quiet.body : left === 0 ? "Nothing else on today's list needs you." : found;
  return (
    <Rise style={{ gap: 12 }}>
      <Text style={{ color: C.muted, fontSize: 14, fontWeight: "600" }}>{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</Text>
      <Text accessibilityRole="header" aria-level={1} style={{ color: C.ink, fontSize: width >= 1200 ? 56 : 40, lineHeight: width >= 1200 ? 58 : 44, fontWeight: "800", letterSpacing: width >= 1200 ? -2 : -1.2, maxWidth: 980 }}>
        {headline}
      </Text>
      {!!sub && <Text style={{ color: C.muted, fontSize: 18, lineHeight: 26, maxWidth: 680 }}>{sub}</Text>}
      {quiet && (
        <Pressable onPress={() => nav.go({ tab: quiet.tab })} accessibilityRole="button" style={{ alignSelf: "flex-start", height: 48, paddingHorizontal: 22, borderRadius: 24, backgroundColor: C.fill, justifyContent: "center", marginTop: 4 }}>
          <Text style={{ color: C.onFill, fontSize: 15, fontWeight: "700" }}>{cap(quiet.button.toLowerCase())}</Text>
        </Pressable>
      )}
    </Rise>
  );
}

/** How far a deal is along its stages, one segment per stage. */
function StageBar({ stage, mode }: { stage: string; mode: Mode }) {
  const list = stagesFor(mode);
  const at = list.findIndex((s) => s.key === stageKey(stage, mode));
  return (
    <View aria-hidden style={{ flexDirection: "row", gap: 4 }}>
      {list.map((s, i) => (
        <View key={s.key} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i <= at ? C.fill : C.line }} />
      ))}
    </View>
  );
}

/** The number a deal turns on at its stage, and how the max offer was reached when the deal's own figures add up to it. */
function dealNumber(d: DealRow, mode: Mode, pct: number, fee: number, profile: Parameters<typeof unseenRead>[1]): { label: string; value: number | null; math: string | null } {
  const k = stageKey(d.stage, mode);
  if (k !== "lead" && k !== "analyzing" && k !== "offer_sent") return { label: d.contract_price != null ? "Accepted price" : "Max offer", value: d.contract_price ?? d.max_offer, math: null };
  if (k === "offer_sent" && d.offer_price != null) return { label: "Your offer", value: d.offer_price, math: d.max_offer != null ? `${mode === "homebuyer" ? "Up to" : "Max offer"} ${money(d.max_offer)}` : null };
  const u = unseenRead({ arvLow: d.arv_low, rehab: d.rehab, level: d.rehab_level }, profile);
  if (seeFirst(d.max_offer, u)) return { label: "See it first: about this with medium repairs", value: u!.medium, math: `Nothing left if it needs a full gut (${money(d.rehab)} repairs)` };
  let math: string | null = null;
  if (mode !== "homebuyer" && d.arv_low != null && d.rehab != null && d.max_offer != null) {
    const got = d.arv_low * pct - d.rehab - (mode === "wholesaler" ? fee : 0);
    // shown only when the saved figures reproduce the saved max offer (it is rounded down to the hundred)
    if (Math.abs(got - d.max_offer) <= 150)
      math = `${money(d.arv_low)} fixed-up value × ${Math.round(pct * 100)}% − ${money(d.rehab)} repairs${mode === "wholesaler" ? ` − ${money(fee)} fee` : ""}`;
  }
  return { label: "Max offer", value: d.max_offer, math };
}

type Pick = DealRow & { upside: number | null };

/** Today's deals as cards: the house from above, how far along it is, the number it turns on, and the next step. */
export function DealCards({ picks, worked }: { picks: Pick[]; worked: Set<string> }) {
  const nav = useNav();
  const mode = modeOf(nav.profile);
  const pct = Number(nav.profile.buyer_percent_of_arv) || 0.7;
  const fee = Number(nav.profile.min_fee) || 0;
  return (
    <View accessibilityLabel={`Your ${picks.length === 1 ? (nav.app.commandCenter ? "deal" : "home") : `${picks.length} ${nav.app.commandCenter ? "deals" : "homes"}`} today`} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "stretch", gap: 14 }}>
      {picks.map((p, i) => {
        const hero = i === 0;
        const isDone = worked.has(p.id);
        const num = dealNumber(p, mode, pct, fee, nav.profile);
        const next = stagesFor(mode).find((s) => s.key === stageKey(p.stage, mode))?.next;
        const up = (p.max_offer ?? 0) > 0 || p.offer_price != null || p.contract_price != null ? upside(p, mode, pct) : null;
        return (
          <Rise key={p.id} index={i} style={{ flexGrow: hero ? 1.5 : 1, flexShrink: 1, flexBasis: hero ? 340 : 250, minWidth: 0 }}>
            <Pressable
              onPress={() => nav.go({ tab: "deals", dealId: p.id })}
              accessibilityRole="button"
              accessibilityLabel={`${p.address}, ${stageLabel(p.stage, mode)}, ${num.label.toLowerCase()} ${money(num.value)}${isDone ? ", worked today" : ""}. Open deal`}
              style={(state) => [
                { flex: 1, backgroundColor: hero ? C.hero : C.card, borderColor: hero ? C.heroLine : C.line, borderWidth: 1, borderRadius: TILE, padding: 16, paddingBottom: 22, gap: 14, opacity: isDone ? 0.62 : 1 },
                lift(hoveredOf(state)),
              ]}
            >
              <HouseTile lat={p.lat} lng={p.lng} height={hero ? 132 : 112} />
              <View style={{ paddingHorizontal: 10, gap: 12, flex: 1 }}>
                <StageBar stage={p.stage} mode={mode} />
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                  <Text style={{ color: hero ? C.gold : C.muted, fontSize: 13, fontWeight: "700" }}>
                    {i + 1} · {stageLabel(p.stage, mode)}
                  </Text>
                  {isDone && (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: C.tint, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 }}>
                      <Feather name="check" size={13} color={C.green} />
                      <Text style={{ color: C.green, fontSize: 12, fontWeight: "700" }}>Worked today</Text>
                    </View>
                  )}
                </View>
                <View style={{ gap: 4 }}>
                  <Text numberOfLines={2} style={{ color: C.ink, fontSize: hero ? 26 : 21, fontWeight: "700", letterSpacing: -0.4 }}>{p.address}</Text>
                  <Text numberOfLines={2} style={{ color: C.muted, fontSize: 14 }}>{[p.zip, nextStepText(p.next_step)].filter(Boolean).join(" · ")}</Text>
                </View>
                <View>
                  <Text style={{ color: C.muted, fontSize: 13 }}>{!nav.app.commandCenter && num.label === "Max offer" ? "Offer up to" : num.label}</Text>
                  {num.value != null ? (
                    <CountMoney value={num.value} style={{ color: C.ink, fontSize: hero ? 64 : 46, lineHeight: hero ? 66 : 48, fontWeight: "800", letterSpacing: hero ? -2.4 : -1.4, marginTop: 6 }} />
                  ) : (
                    <Text style={{ color: C.muted, fontSize: hero ? 64 : 46, lineHeight: hero ? 66 : 48, fontWeight: "800", marginTop: 6 }}>—</Text>
                  )}
                  {!!num.math && <Text style={{ color: C.muted, fontSize: 13, marginTop: 10 }}>{num.math}</Text>}
                  {!!up && up.amount !== 0 && (
                    <Text style={{ color: C.hot, fontSize: 14, fontWeight: "700", marginTop: 8 }}>
                      {money(up.amount)} {upsideLabel(mode).toLowerCase()}
                    </Text>
                  )}
                </View>
                <View style={{ marginTop: "auto", paddingTop: 4, flexDirection: "row" }}>
                  <View style={[{ height: 48, paddingHorizontal: 22, borderRadius: 24, justifyContent: "center", flexGrow: 1, alignItems: "center" }, hero ? { backgroundColor: C.fill } : { backgroundColor: C.sunk, borderColor: C.line, borderWidth: 1 }]}>
                    <Text numberOfLines={1} style={{ color: hero ? C.onFill : C.ink, fontSize: 15, fontWeight: hero ? "700" : "600" }}>{next || (nav.app.commandCenter ? "Open deal" : "Open home")}</Text>
                  </View>
                </View>
              </View>
            </Pressable>
          </Rise>
        );
      })}
    </View>
  );
}

/** Once today's list is worked: what the agents are doing about tomorrow, each in their own voice. Only true lines. */
export function LiningUp({ fits }: { fits: number }) {
  const lines: [AgentKey, string][] = [];
  if (fits > 0) lines.push(["offer", `${fits.toLocaleString("en-US")} ${fits === 1 ? "lead fits" : "leads fit"} your box. I add the ones with the most room first.`]);
  lines.push(["scout", "I read the county records for your ZIPs again tomorrow."]);
  lines.push(["logger", "Tomorrow morning's brief will be waiting when you open the app."]);
  return (
    <Rise style={{ backgroundColor: C.hero, borderColor: C.heroLine, borderWidth: 1, borderRadius: TILE, padding: 28, gap: 18 }}>
      <View style={{ gap: 6 }}>
        <Text style={{ color: C.gold, fontSize: 13, fontWeight: "700" }}>Lining up next</Text>
        <Text style={{ color: C.ink, fontSize: 26, fontWeight: "700", letterSpacing: -0.5 }}>Your agents are already on tomorrow's list.</Text>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 20 }}>
        {lines.map(([k, text]) => (
          <View key={k} style={{ flexGrow: 1, flexShrink: 1, flexBasis: 260, minWidth: 0, flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
            <AgentMark agent={k} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: agentColor(k), fontSize: 13, fontWeight: "700" }}>{AGENT[k].name}</Text>
              <Text style={{ color: C.ink, fontSize: 15, lineHeight: 22 }}>{text}</Text>
            </View>
          </View>
        ))}
      </View>
    </Rise>
  );
}

export interface FunnelStep {
  label: string;
  value: number;
  sub: string;
  go: () => void;
}

/** The deal funnel in one tile: every house the agents found, carried step by step toward a closing. */
export function FunnelTile({ steps }: { steps: FunnelStep[] }) {
  return (
    <Rise style={{ flexDirection: "row", flexWrap: "wrap", backgroundColor: C.card, borderColor: C.line, borderWidth: 1, borderRadius: TILE, paddingVertical: 8, paddingHorizontal: 12 }}>
      {steps.map((f, i) => (
        <Pressable
          key={f.label}
          onPress={f.go}
          accessibilityRole="button"
          accessibilityLabel={`${f.label}: ${f.value.toLocaleString("en-US")}. ${f.sub}`}
          style={(state) => ({ flexGrow: 1, flexShrink: 1, flexBasis: 150, minWidth: 0, paddingVertical: 18, paddingHorizontal: 16, gap: 4, borderRadius: 18, backgroundColor: hoveredOf(state) ? C.sunk : "transparent" })}
        >
          <CountNumber value={f.value} style={{ color: f.value ? [C.cyan, C.violet, C.gold][i] ?? C.ink : C.muted, fontSize: 30, fontWeight: "800", letterSpacing: -0.8 }} />
          <Text numberOfLines={1} style={{ color: C.ink, fontSize: 13, fontWeight: "600" }}>{f.label}</Text>
          <Text numberOfLines={2} style={{ color: C.muted, fontSize: 12 }}>{f.sub}</Text>
        </Pressable>
      ))}
    </Rise>
  );
}

const busyFor = 15 * 60_000;

/** The newest thing an agent did, with that agent's mark, then the eight agents: who they are and their latest work. */
export function AgentCards({ events }: { events: NetEvent[] | null }) {
  const nav = useNav();
  const off = nav.agentsOff;
  const evs = (events ?? []).filter((e) => showsAgent(nav.app, agentKey(e.agent)));
  const agents = AGENT_ORDER.filter((k) => showsAgent(nav.app, k));
  const today = new Date().toDateString();
  const count: Partial<Record<AgentKey, number>> = {};
  const last: Partial<Record<AgentKey, NetEvent>> = {};
  for (const e of evs) {
    const a = agentKey(e.agent);
    if (new Date(e.created_at).toDateString() === today) count[a] = (count[a] ?? 0) + 1;
    if (!last[a]) last[a] = e;
  }
  const newest = evs[0];
  const nk = newest ? agentKey(newest.agent) : null;
  return (
    <View accessibilityLabel="Your agents" style={{ gap: 14 }}>
      {newest && nk && !off && (
        <Rise>
          <View aria-live="polite" style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 12, paddingHorizontal: 20, borderRadius: 22, backgroundColor: C.card, borderColor: C.line, borderWidth: 1, minHeight: 58 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Pulse color={C.green} />
              <Text style={{ color: C.gold, fontSize: 13, fontWeight: "700" }}>{cap(ago(newest.created_at))}</Text>
            </View>
            <AgentMark agent={nk} size={34} />
            <Text numberOfLines={2} style={{ flex: 1, minWidth: 0, fontSize: 15, lineHeight: 21, color: C.muted }}>
              <Text style={{ color: agentColor(nk), fontWeight: "800" }}>{AGENT[nk].name}</Text>
              {"  "}
              {inWords(nav.app, newest.body ?? "")}
            </Text>
          </View>
        </Rise>
      )}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {agents.map((k, i) => {
          const e = last[k];
          const color = off ? C.muted : agentColor(k);
          const working = !off && !!e && Date.now() - new Date(e.created_at).getTime() < busyFor;
          return (
            <Rise key={k} index={i} style={{ flexGrow: 1, flexShrink: 1, flexBasis: 280, minWidth: 0 }}>
              <View style={{ flex: 1, backgroundColor: off ? C.card : color + "0D", borderColor: off ? C.line : color + "38", borderWidth: 1, borderRadius: 22, padding: 18, gap: 12, opacity: off ? 0.7 : 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <AgentMark agent={k} size={54} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: C.ink, fontSize: 17, fontWeight: "800", letterSpacing: -0.2 }}>{AGENT[k].name}</Text>
                    <Text numberOfLines={2} style={{ color, fontSize: 13, fontWeight: "600" }}>{AGENT[k].tagline}</Text>
                  </View>
                  <View style={{ alignSelf: "flex-start", alignItems: "flex-end", gap: 4 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      {working && <Pulse color={color} size={7} />}
                      <Text style={{ color: C.muted, fontSize: 12 }}>{off ? "Off" : e ? cap(ago(e.created_at)) : "Standing by"}</Text>
                    </View>
                    {!off && !!count[k] && <Text style={{ color: C.muted, fontSize: 12 }}>{count[k]} today</Text>}
                  </View>
                </View>
                <Text numberOfLines={3} style={{ color: C.muted, fontSize: 14, lineHeight: 20 }}>{off ? "Waiting for your plan." : inWords(nav.app, e?.body || AGENT[k].idle)}</Text>
              </View>
            </Rise>
          );
        })}
      </View>
    </View>
  );
}

/** What the brain has learned from this desk's own decisions, with the way in to see or edit it. */
export function BrainTile({ learned }: { learned: number }) {
  const nav = useNav();
  if (learned <= 0) return null;
  return (
    <Rise style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12, paddingVertical: 18, paddingHorizontal: 24, borderRadius: 22, backgroundColor: C.card, borderColor: C.line, borderWidth: 1 }}>
      <Text style={{ color: C.ink, fontSize: 15, flexShrink: 1 }}>
        Yasuke, the brain behind AcqDesk, has learned {learned === 1 ? "1 thing" : `${learned} things`} from how you buy.
      </Text>
      <Pressable onPress={() => nav.go({ tab: "brain" })} accessibilityRole="button" style={{ height: 44, paddingHorizontal: 18, borderRadius: 22, borderColor: C.heroLine, borderWidth: 1, justifyContent: "center" }}>
        <Text style={{ color: C.gold, fontSize: 14, fontWeight: "600" }}>See or edit them</Text>
      </Pressable>
    </Rise>
  );
}
