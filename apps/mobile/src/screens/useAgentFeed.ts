import { useCallback, useEffect, useState } from "react";
import { nice, niceRuns } from "../format";
import { leadCounts, listDeals, listNetwork } from "../data";
import { useNav } from "../nav";
import { supabase } from "../supabase";
import type { NetEvent, NetStats } from "./web/AgentNetwork";

/** What the agents are doing for this account, live: the activity feed plus the numbers the command center shows. */
export function useAgentFeed() {
  const nav = useNav();
  const [events, setEvents] = useState<NetEvent[] | null>(null);
  const [stats, setStats] = useState<NetStats>({ zips: nav.profile.markets ?? [], leads: 0, buyers: 0, activeDeals: 0, underContract: 0, asIs: null, fixedUp: null });

  const loadEvents = useCallback(async () => {
    const { data } = await supabase.from("deal_events").select("id, agent, kind, body, created_at, deals(address)").neq("kind", "followup").order("created_at", { ascending: false }).limit(60);
    setEvents(
      ((data ?? []) as unknown as (Omit<NetEvent, "address"> & { deals: { address: string } | null })[]).map((e) => ({
        id: e.id,
        agent: e.agent,
        kind: e.kind,
        body: niceRuns(e.body),
        created_at: e.created_at,
        address: nice(e.deals?.address ?? null),
      })),
    );
  }, []);

  const loadStats = useCallback(async () => {
    const [d, l, n] = await Promise.all([listDeals().catch(() => []), leadCounts().catch(() => ({ total: 0, priced: 0, fits: 0 })), listNetwork().catch(() => [])]);
    const active = d.filter((x) => x.stage !== "closed" && x.stage !== "dead");
    const latest = d.find((x) => x.as_is != null);
    setStats({
      zips: nav.profile.markets ?? [],
      leads: l.total,
      buyers: n.length,
      activeDeals: active.length,
      underContract: active.filter((x) => ["under_contract", "marketing", "assigned", "at_title"].includes(x.stage)).length,
      asIs: latest?.as_is != null ? Number(latest.as_is) : null,
      fixedUp: latest?.arv_low ?? null,
    });
  }, [nav.profile.markets]);

  const reload = useCallback(() => {
    loadEvents();
    loadStats();
  }, [loadEvents, loadStats]);

  useEffect(() => {
    reload();
  }, [reload, nav.version]);

  // agents light up the moment they act, from any device
  useEffect(() => {
    const ch = supabase
      .channel(`events-${nav.profile.id}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "deal_events", filter: `user_id=eq.${nav.profile.id}` }, () => reload())
      .subscribe();
    const poll = setInterval(loadEvents, 60000);
    return () => {
      supabase.removeChannel(ch);
      clearInterval(poll);
    };
  }, [loadEvents, reload, nav.profile.id]);

  return { events, stats, reload };
}
