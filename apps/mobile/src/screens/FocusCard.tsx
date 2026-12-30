import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { isUserAction, pickFocus, quietLine } from "@ares/engine";
import { bestLevel } from "@ares/engine/src/setup";
import { useNav, type Tab } from "../nav";
import { supabase } from "../supabase";
import { useVisiblePoll } from "../freshness";
import { focusCandidate, loadFocusHints, modeOf, money, offerShown, stageLabel, upside, upsideLabel, type DealRow } from "../data";
import { C, ui } from "../theme";

const N = 3;

/** Deal ids the user worked on today (calls, texts, approvals, stage moves, follow-ups done). */
async function workedToday(): Promise<Set<string>> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const since = start.toISOString();
  const { data } = await supabase
    .from("deal_events")
    .select("deal_id,kind,body,done_at")
    .or(`created_at.gte.${since},done_at.gte.${since}`)
    .not("deal_id", "is", null)
    .limit(1000);
  const ids = new Set<string>();
  for (const e of (data ?? []) as { deal_id: string; kind: string; body: string | null; done_at: string | null }[]) {
    if (isUserAction(e)) ids.add(e.deal_id);
  }
  return ids;
}

type Pick = DealRow & { upside: number | null; maxOffer: number | null; updatedAt: string };

/** What a quiet day says, and the one button under it. */
export interface QuietDay {
  title: string;
  body: string;
  button: string;
  tab: Tab;
}

/**
 * Today's picks: the few deals worth acting on (engine pickFocus), which of them were worked today, how many
 * things the desk's brain has learned, and what to say on a quiet day. One source for the phone card and the
 * web command center, so both always agree.
 */
export function useFocus(deals: DealRow[] | null): { ready: boolean; picks: Pick[]; done: number; worked: Set<string>; learned: number; quiet: QuietDay | null } {
  const nav = useNav();
  const [worked, setWorked] = useState<Set<string> | null>(null);
  const mode = modeOf(nav.profile);
  const pct = nav.profile.buyer_percent_of_arv;

  // what the desk's brain has learned, shown as one line so it isn't buried in Settings
  const [learned, setLearned] = useState(0);
  const [hints, setHints] = useState<Awaited<ReturnType<typeof loadFocusHints>> | null>(null);
  const load = useCallback(async () => {
    const [w, h] = await Promise.all([workedToday().catch(() => new Set<string>()), loadFocusHints().catch(() => null)]);
    setHints(h);
    setWorked(w);
    const { count } = await supabase.from("account_memory").select("id", { count: "exact", head: true }).is("deleted_at", null);
    setLearned(count ?? 0);
  }, []);
  useEffect(() => {
    load();
  }, [load, nav.version, deals]); // the deal list reloads after each action, so progress follows it
  useVisiblePoll(load, 2 * 60000, [load]);

  const { picks, done } = useMemo(() => {
    if (!deals || !worked) return { picks: [] as Pick[], done: 0 };
    const r = pickFocus(deals.map((d) => focusCandidate(d, mode, nav.profile, hints)), worked, N);
    return { picks: r.picks, done: r.worked };
  }, [deals, worked, mode, pct, nav.profile, hints]);

  if (!deals || !worked) return { ready: false, picks: [], done: 0, worked: new Set(), learned, quiet: null };
  // a quiet day says so, instead of disappearing or inventing busywork (simplification, Dec 18)
  let quiet: QuietDay | null = null;
  if (picks.length === 0) {
    const open = deals.filter((d) => d.stage !== "closed" && d.stage !== "dead").length;
    const off = nav.agentsOff;
    const q = off ? { title: off.title, body: off.body } : quietLine({ zips: nav.profile.markets ?? [], openDeals: open, level: bestLevel(nav.profile.markets ?? []) });
    const noZips = (nav.profile.markets ?? []).length === 0;
    const setBox = noZips && nav.profile.team?.role !== "member";
    // outside the automatic markets the next move is a lead, not a blank search
    const toLeads = !noZips && open === 0 && bestLevel(nav.profile.markets ?? []) !== "auto";
    quiet = {
      title: q.title,
      body: q.body,
      button: off ? off.button : setBox ? "SET YOUR BUY BOX" : toLeads ? "SEE MY LEADS" : "CHECK AN ADDRESS",
      tab: off ? "billing" : setBox ? "buybox" : toLeads ? "leads" : "search",
    };
  }
  return { ready: true, picks, done, worked, learned, quiet };
}

/**
 * "Your 3 deals today": the few deals worth acting on, instead of a pipeline of thousands.
 * Ranked by what each deal is worth to the user (engine pickFocus); deals worked today stay on the list.
 */
export default function FocusCard({ deals }: { deals: DealRow[] | null }) {
  const nav = useNav();
  const mode = modeOf(nav.profile);
  const { ready, picks, done, worked, learned, quiet } = useFocus(deals);

  if (!ready) return null;
  if (quiet) {
    return (
      <View style={[ui.card, { gap: 10, borderColor: C.gold, borderWidth: 1 }]}>
        <Text style={ui.label}>{quiet.title}</Text>
        <Text style={ui.body}>{quiet.body}</Text>
        <Pressable style={[ui.ghost, ui.small, { alignSelf: "flex-start" }]} onPress={() => nav.go({ tab: quiet.tab })} accessibilityRole="button">
          <Text style={ui.ghostText}>{quiet.button.charAt(0) + quiet.button.slice(1).toLowerCase()}</Text>
        </Pressable>
        {learned > 0 && <BrainLine n={learned} />}
      </View>
    );
  }
  const total = picks.length;
  const all = done >= total;

  return (
    <View style={[ui.card, { gap: 12, borderColor: C.gold, borderWidth: 1 }]}>
      <View style={ui.between}>
        <Text style={ui.label}>Your {total === 1 ? "deal" : `${total} deals`} today</Text>
        <Text style={[ui.agent, { color: all ? C.green : C.gold }]}>{all ? "ALL WORKED" : `${done} OF ${total} WORKED`}</Text>
      </View>

      {/* one segment per deal: filled when that deal was worked today */}
      <View style={{ flexDirection: "row", gap: 6 }}>
        {picks.map((p) => (
          <View key={p.id} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: worked.has(p.id) ? C.fill : C.sunk }} />
        ))}
      </View>

      {picks.map((p, i) => {
        const isDone = worked.has(p.id);
        const open = () => nav.go({ tab: "deals", dealId: p.id });
        return (
          <Pressable
            key={p.id}
            onPress={open}
            accessibilityRole="button"
            style={({ pressed }) => [
              { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, paddingHorizontal: 10, borderRadius: 6, backgroundColor: isDone ? C.tint : C.bg },
              pressed && { opacity: 0.85 },
            ]}
          >
            <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: isDone ? C.fill : C.card, borderWidth: isDone ? 0 : 1, borderColor: C.line }}>
              {isDone ? <Feather name="check" size={15} color={C.card} /> : <Text style={{ color: C.hot, fontWeight: "800" }}>{i + 1}</Text>}
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: C.ink, fontWeight: "700", fontSize: 15 }} numberOfLines={1}>
                {p.address}
              </Text>
              <Text style={ui.note} numberOfLines={2}>
                {stageLabel(p.stage, mode)}{p.upside ? ` · max offer ${offerShown(p, nav.profile).replace("See it first", "after you see it")}` : ""}
              </Text>
            </View>
            <View style={{ alignItems: "flex-end" }}>
              <Text style={{ color: C.hot, fontWeight: "800", fontSize: 17 }}>{p.upside ? money(p.upside) : offerShown(p, nav.profile)}</Text>
              <Text style={[ui.note, { fontSize: 11 }]}>{p.upside ? upsideLabel(mode).toLowerCase() : "max offer"}</Text>
            </View>
            <Feather name="chevron-right" size={18} color={C.silver} />
          </Pressable>
        );
      })}

      <Text style={[ui.note, { fontSize: 12 }]}>
        {all
          ? "That's everything on today's list. Tomorrow's picks come from your newest deals."
          : "What's due today comes first, then offers already out, then what each deal is worth to you. A house you tried rests for a week. Approve the max offer, call or move a deal forward and it counts as worked."}
      </Text>
      {learned > 0 && <BrainLine n={learned} />}
    </View>
  );
}

/** One line to the brain screen: what AcqDesk has learned from this desk's own decisions. */
export function BrainLine({ n }: { n: number }) {
  const nav = useNav();
  return (
    <Pressable onPress={() => nav.go({ tab: "brain" })} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Feather name="cpu" size={13} color={C.gold} />
      <Text style={[ui.note, { color: C.gold, fontSize: 12 }]}>
        AcqDesk has learned {n === 1 ? "1 thing" : `${n} things`} from how you buy. See or edit them →
      </Text>
    </Pressable>
  );
}
