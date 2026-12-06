import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { dayKey, isUserAction, pickFocus, workStreak } from "@ares/engine";
import { useNav } from "../nav";
import { supabase } from "../supabase";
import { useVisiblePoll } from "../freshness";
import { modeOf, money, stageLabel, upside, upsideLabel, type DealRow } from "../data";
import { C, ui } from "../theme";

const N = 3;

const STREAK_DAYS = 45;

/**
 * What the user did (not the agents) over the last few weeks: the deals they worked today, and
 * every day they worked any deal (for the streak). Only the kinds a person creates are fetched.
 */
async function myWork(): Promise<{ today: Set<string>; days: Set<string> }> {
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  const startToday = since.getTime();
  since.setDate(since.getDate() - STREAK_DAYS);
  const iso = since.toISOString();
  const { data } = await supabase
    .from("deal_events")
    .select("deal_id,kind,body,done_at,created_at")
    // one or() with the date inside each branch: a follow-up counts on the day it was done
    .or(
      [
        `and(kind.in.(call,text),created_at.gte.${iso})`,
        `and(kind.eq.offer,body.like."Max offer approved*",created_at.gte.${iso})`,
        `and(kind.eq.offer,body.like."Offer range approved*",created_at.gte.${iso})`,
        `and(kind.eq.stage,body.like."Moved to*",created_at.gte.${iso})`,
        `and(kind.eq.followup,done_at.gte.${iso})`,
      ].join(","),
    )
    .not("deal_id", "is", null)
    .limit(2000);
  const today = new Set<string>();
  const days = new Set<string>();
  for (const e of (data ?? []) as { deal_id: string; kind: string; body: string | null; done_at: string | null; created_at: string }[]) {
    if (!isUserAction(e)) continue;
    const at = new Date(e.kind === "followup" && e.done_at ? e.done_at : e.created_at);
    days.add(dayKey(at));
    if (at.getTime() >= startToday) today.add(e.deal_id);
  }
  return { today, days };
}

/**
 * "Your 3 deals today": the few deals worth acting on, instead of a pipeline of thousands.
 * Ranked by what each deal is worth to the user (engine pickFocus); deals worked today stay on the list.
 */
export default function FocusCard({ deals }: { deals: DealRow[] | null }) {
  const nav = useNav();
  const [worked, setWorked] = useState<Set<string> | null>(null);
  const [days, setDays] = useState<Set<string>>(new Set());
  const mode = modeOf(nav.profile);
  const pct = nav.profile.buyer_percent_of_arv;

  const load = useCallback(async () => {
    const w = await myWork().catch(() => ({ today: new Set<string>(), days: new Set<string>() }));
    setWorked(w.today);
    setDays(w.days);
  }, []);
  useEffect(() => {
    load();
  }, [load, nav.version, deals]); // the deal list reloads after each action, so progress follows it
  useVisiblePoll(load, 2 * 60000, [load]);

  const { picks, done } = useMemo(() => {
    if (!deals || !worked) return { picks: [], done: 0 };
    const cands = deals.map((d) => ({ ...d, upside: upside(d, mode, pct)?.amount ?? null, maxOffer: d.max_offer, updatedAt: d.updated_at }));
    const r = pickFocus(cands, worked, N);
    return { picks: r.picks, done: r.worked };
  }, [deals, worked, mode, pct]);

  if (!deals || !worked || picks.length === 0) return null;
  const total = picks.length;
  const all = done >= total;
  const streak = workStreak(days, new Date());

  return (
    <View style={[ui.card, { gap: 12, borderColor: C.gold, borderWidth: 1 }]}>
      <View style={ui.between}>
        <Text style={ui.label}>YOUR {total === 1 ? "DEAL" : `${total} DEALS`} TODAY</Text>
        <Text style={[ui.agent, { color: all ? C.green : C.gold }]}>{all ? "ALL WORKED" : `${done} OF ${total} WORKED`}</Text>
      </View>

      {/* one segment per deal: filled when that deal was worked today */}
      <View style={{ flexDirection: "row", gap: 6 }}>
        {picks.map((p) => (
          <View key={p.id} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: worked.has(p.id) ? C.green : C.sunk }} />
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
            <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: isDone ? C.green : C.card, borderWidth: isDone ? 0 : 1, borderColor: C.line }}>
              {isDone ? <Feather name="check" size={15} color={C.card} /> : <Text style={{ color: C.hot, fontWeight: "800" }}>{i + 1}</Text>}
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: C.ink, fontWeight: "700", fontSize: 15 }} numberOfLines={1}>
                {p.address}
              </Text>
              <Text style={ui.note} numberOfLines={1}>
                {stageLabel(p.stage, mode)} · max offer {money(p.max_offer)}
              </Text>
            </View>
            <View style={{ alignItems: "flex-end" }}>
              <Text style={{ color: C.hot, fontWeight: "800", fontSize: 17 }}>{money(p.upside)}</Text>
              <Text style={[ui.note, { fontSize: 11 }]}>{upsideLabel(mode).toLowerCase()}</Text>
            </View>
            <Feather name="chevron-right" size={18} color={C.silver} />
          </Pressable>
        );
      })}

      {streak.days >= 2 && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 6, backgroundColor: streak.today ? C.tint : C.sunk }}>
          <Feather name="zap" size={14} color={streak.today ? C.green : C.gold} />
          <Text style={{ color: C.ink, fontSize: 13, fontWeight: "600", flex: 1 }}>
            {streak.today
              ? `${streak.days}-day streak. You've worked a deal every day since ${since(streak.days)}.`
              : `${streak.days}-day streak. Work one deal today to keep it going.`}
          </Text>
        </View>
      )}

      <Text style={[ui.note, { fontSize: 12 }]}>
        {all
          ? "That's everything on today's list. Tomorrow's picks come from your newest deals."
          : "Offers already out come first, then what each deal is worth to you, then the bigger deal. Approve the max offer, call or move a deal forward and it counts as worked."}
      </Text>
    </View>
  );
}

/** "Tuesday" for a streak that started this week, else "Dec 1". */
function since(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - (n - 1));
  return n <= 7 ? d.toLocaleDateString("en-US", { weekday: "long" }) : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
