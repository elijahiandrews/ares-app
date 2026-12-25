import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNav } from "../../nav";
import { C, ui } from "../../theme";
import { completeFollowup, dueFollowups, listDeals, modeOf, upside, listNetwork, listParties, logEvent, money, type DealEvent, type DealRow } from "../../data";
import { useAgentFeed } from "../useAgentFeed";
import PhoneCommand from "./PhoneCommand";
import FocusCard, { useFocus } from "../FocusCard";
import { AgentCards, DealCards, dayHeadline } from "../web/CommandParts";
import SetupCard from "../SetupCard";

type Due = DealEvent & { deals: { address: string } | null };

/** Agent task text without owner mailing addresses (kept off screen so screenshots stay private). */
const clean = (b: string | null | undefined) => (b ?? "").replace(/\s*\(mails to [^)]*\)/gi, "");
/** One reminder per new lead (Offer's "reach the owner") collapses into a single card. */
// the rolling "reach the owners" task (and the per-lead ones it replaced) share one card that opens Deals
const isLeadReach = (f: Due) => f.task_key === "reach-owners" || (f.task_key ?? "").startsWith("lead-offer:");
const isRolling = (f: Due) => f.task_key === "reach-owners";
const SHOW = 8;

/**
 * PHONE HOME: the agents first (Elijah, Dec 23): the command center (its visual, the agents and the system log),
 * then the day's headline and today's deals, the stat tiles and what's due. The homebuyer version has no
 * command center: the headline and homes first, then its agents.
 */
export default function Today() {
  const nav = useNav();
  const { events, stats } = useAgentFeed();
  return (
    <TodayBody
      before={
        nav.app.commandCenter ? (
          <View style={{ gap: 16 }}>
            <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 20, fontWeight: "800", letterSpacing: -0.4 }}>Command center</Text>
            <PhoneCommand events={events} stats={stats} />
          </View>
        ) : undefined
      }
      between={(focusCard) => (
        <View style={{ gap: 16 }}>
          {focusCard}
          {!nav.app.commandCenter && <AgentCards events={events} />}
        </View>
      )}
    />
  );
}

/** TODAY: follow-ups with one-tap call/text. On the phone home and the web command center. */
export function TodayBody({ showStats = true, heading = true, focus = true, before, between }: { showStats?: boolean; heading?: boolean; focus?: boolean; /** shown above the day's headline */ before?: React.ReactNode; between?: React.ReactNode | ((focusCard: React.ReactNode) => React.ReactNode) }) {
  const nav = useNav();
  const [deals, setDeals] = useState<DealRow[] | null>(null);
  const [due, setDue] = useState<Due[]>([]);
  const [phones, setPhones] = useState<Record<string, string>>({});
  const [all, setAll] = useState(false);

  const load = useCallback(async () => {
    const [d, f, net] = await Promise.all([listDeals().catch(() => []), dueFollowups().catch(() => []), listNetwork().catch(() => [])]);
    setDeals(d);
    setDue(f);
    // who each follow-up is with -> their number, from the buyer list and the deal's people
    const map: Record<string, string> = {};
    for (const c of net) if (c.phone) map[c.name] = c.phone;
    const dealIds = [...new Set(f.map((x) => x.deal_id).filter((x): x is string => !!x))].slice(0, 10);
    for (const id of dealIds) for (const p of await listParties(id).catch(() => [])) if (p.phone) map[p.name] = map[p.name] ?? p.phone;
    setPhones(map);
  }, []);
  useEffect(() => {
    load();
  }, [load, nav.version]);

  const day = useFocus(deals);
  const active = (deals ?? []).filter((d) => d.stage !== "closed" && d.stage !== "dead");
  const pipeline = active.filter((d) => ["under_contract", "marketing", "assigned", "at_title"].includes(d.stage)).reduce((a, d) => a + Math.max(0, upside(d, modeOf(nav.profile), nav.profile.buyer_percent_of_arv)?.amount ?? 0), 0);

  const leadReach = due.filter(isLeadReach);
  const rest = due.filter((f) => !isLeadReach(f));
  const cards = rest.length + (leadReach.length ? 1 : 0);
  const shown = all ? rest : rest.slice(0, SHOW);
  // the grouped card opens the deal when there's one, else Deals (fitting leads are Lead-stage deals), else Leads
  const openReach = () =>
    leadReach.some(isRolling) ? nav.go({ tab: "deals" }) : leadReach.length === 1 ? open(leadReach[0]) : leadReach.some((f) => f.deal_id) ? nav.go({ tab: "deals" }) : nav.go({ tab: "leads" });
  const reachBtn = leadReach.some(isRolling) ? "OPEN DEALS" : leadReach.length === 1 ? (leadReach[0].deal_id ? "OPEN DEAL" : "OPEN LEADS") : leadReach.some((f) => f.deal_id) ? "OPEN DEALS" : "OPEN LEADS";

  // agent tasks can be about a lead (no deal yet): those open Leads
  const open = (f: Due) => (f.deal_id ? nav.go({ tab: "deals", dealId: f.deal_id }) : nav.go({ tab: "leads" }));

  const act = async (f: Due, channel: "call" | "text") => {
    const phone = f.party ? phones[f.party] : undefined;
    if (!phone || !f.party || !f.deal_id) return open(f);
    const o = await nav.compose({ channel, toName: f.party, toAddress: phone, body: channel === "text" ? `Hi ${f.party.split(" ")[0]}, following up on ${f.deals?.address ?? "the house"}.` : "", dealId: f.deal_id, agent: "envoy" });
    if (o.note) nav.toast(o.note);
    if (o.ok) {
      if (o.status !== "logged") await logEvent(f.deal_id, { kind: channel, agent: "logger", party: f.party, body: channel === "call" ? `Called ${f.party}` : `Texted ${f.party} (follow-up)` });
      await completeFollowup(f.id);
      load();
    }
  };

  const top = focus ? (
    <>
      {/* redesign (Dec 22): today's deals as the same cards as the web, one under the other; a quiet day keeps its honest card */}
      {day.ready && day.picks.length > 0 ? <DealCards picks={day.picks} worked={day.worked} /> : <FocusCard deals={deals} />}
      <SetupCard />
    </>
  ) : null;

  return (
    <View style={{ gap: 16 }}>
      {before}
      {heading && (
        <View style={{ gap: 6 }}>
          <Text style={{ color: C.muted, fontSize: 13, fontWeight: "600" }}>{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</Text>
          <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 30, lineHeight: 34, fontWeight: "800", letterSpacing: -1 }}>
            {day.ready ? dayHeadline(day.picks.length, day.done, day.quiet, nav.app.commandCenter ? "deal" : "home") : "Today"}
          </Text>
        </View>
      )}

      {/* a render-prop `between` places Your 3 deals today itself */}
      {typeof between !== "function" && top}

      {typeof between === "function" ? between(top) : between}

      {showStats && (
        <View style={[ui.card, { flexDirection: "row", paddingVertical: 14, paddingHorizontal: 6 }]}>
          <Stat label={nav.app.commandCenter ? "Active deals" : "My homes"} value={String(active.length)} />
          <Stat label="Due today" value={String(cards)} hot={cards > 0} line />
          <Stat label={modeOf(nav.profile) === "homebuyer" ? "Under fair value" : modeOf(nav.profile) === "wholesaler" ? "Fees in play" : "Projected profit"} value={money(pipeline)} wide line />
        </View>
      )}


      <View style={{ gap: 8 }}>
        <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 20, fontWeight: "800", letterSpacing: -0.4, marginTop: 6 }}>Due today</Text>
        {deals === null && <ActivityIndicator color={C.gold} />}
        {deals && cards === 0 && <Text style={ui.note}>Nothing due. Your agents add tasks here as they work your leads and deals.</Text>}
        {leadReach.length > 0 && (
          <View style={[ui.card, { gap: 8 }]}>
            <Pressable accessibilityRole="button" onPress={openReach}>
              <Text style={{ color: C.ink, fontWeight: "700", fontSize: 15 }}>
                {leadReach.length === 1 ? clean(leadReach[0].body) : `Reach the owners of ${leadReach.length.toLocaleString("en-US")} leads that fit your buy box`}
              </Text>
              {leadReach.length > 1 && <Text style={ui.note}>Each one is a Lead-stage deal with a max offer ready.</Text>}
            </Pressable>
            <View style={ui.row}>
              <Pressable accessibilityRole="button" style={[ui.ghost, ui.small, { flex: 2 }]} onPress={openReach}>
                <Text style={ui.ghostText}>{reachBtn}</Text>
              </Pressable>
              {leadReach.length === 1 && (
                <Pressable accessibilityRole="button"
                  style={[ui.ghost, ui.small, { flex: 1 }]}
                  onPress={async () => {
                    await completeFollowup(leadReach[0].id);
                    load();
                  }}
                >
                  <Text style={ui.ghostText}>Done</Text>
                </Pressable>
              )}
            </View>
          </View>
        )}
        {shown.map((f) => {
          const phone = f.party ? phones[f.party] : undefined;
          return (
            <View key={f.id} style={[ui.card, { gap: 8 }]}>
              <Pressable accessibilityRole="button" onPress={() => open(f)}>
                <Text style={{ color: C.ink, fontWeight: "700", fontSize: 15 }}>{clean(f.body)}</Text>
                {f.deals?.address && !f.body?.includes(f.deals.address) ? <Text style={ui.note}>{f.deals.address}</Text> : null}
              </Pressable>
              <View style={ui.row}>
                {phone ? (
                  <>
                    <Pressable accessibilityRole="button" style={[ui.button, ui.small, { flex: 1, flexDirection: "row", gap: 6 }]} onPress={() => act(f, "call")}>
                      <Feather name="phone" size={14} color={C.onFill} />
                      <Text style={ui.buttonText}>Call</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" style={[ui.ghost, ui.small, { flex: 1, flexDirection: "row", gap: 6 }]} onPress={() => act(f, "text")}>
                      <Feather name="message-square" size={14} color={C.ink} />
                      <Text style={ui.ghostText}>Text</Text>
                    </Pressable>
                  </>
                ) : (
                  <Pressable accessibilityRole="button" style={[ui.ghost, ui.small, { flex: 2 }]} onPress={() => open(f)}>
                    <Text style={ui.ghostText}>{f.deal_id ? "Open deal" : "Open leads"}</Text>
                  </Pressable>
                )}
                <Pressable accessibilityRole="button"
                  style={[ui.ghost, ui.small, { flex: 1 }]}
                  onPress={async () => {
                    await completeFollowup(f.id);
                    load();
                  }}
                >
                  <Text style={ui.ghostText}>Done</Text>
                </Pressable>
              </View>
            </View>
          );
        })}
        {rest.length > SHOW && (
          <Pressable onPress={() => setAll((x) => !x)} accessibilityRole="button">
            <Text style={{ color: C.gold, fontWeight: "700" }}>{all ? "Show fewer" : `Show ${rest.length - SHOW} more`}</Text>
          </Pressable>
        )}
      </View>

    </View>
  );
}

function Stat({ label, value, hot, wide, line }: { label: string; value: string; hot?: boolean; wide?: boolean; line?: boolean }) {
  return (
    <View style={[{ flex: wide ? 1.5 : 1, paddingHorizontal: 12, gap: 2 }, line && { borderLeftColor: C.line, borderLeftWidth: 1 }]}>
      <Text style={{ color: hot ? C.red : C.hot, fontSize: 22, fontWeight: "800", letterSpacing: -0.5 }} numberOfLines={1}>{value}</Text>
      <Text style={{ color: C.muted, fontSize: 12 }} numberOfLines={1}>{label}</Text>
    </View>
  );
}
