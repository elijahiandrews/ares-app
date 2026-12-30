import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { pickFocus } from "@ares/engine";
import { bestLevel, firstDeal, type PlanNotice } from "@ares/engine/src/setup";
import { billingStatus, isNoAccess, noticeFrom } from "../billing";
import { focusCandidate, leadCounts, listDeals, listLeadsPage, modeOf } from "../data";
import { useNav } from "../nav";
import { supabase } from "../supabase";
import { C, ui } from "../theme";

const POLL = 4000;
// a first run takes about a minute and a half; past this, stop making them watch
const GIVE_UP = 150_000;

/**
 * SETUP'S LAST SCREEN: the agents run right away, and setup ends on a real deal instead of an empty search box. Where
 * the agents can't value houses on their own it ends on the best lead or says plainly what works there (engine
 * firstDeal, tested). If the agents need a plan first, this is where that's said.
 */
export default function FirstDeal() {
  const nav = useNav();
  const zips = nav.profile.markets ?? [];
  const auto = bestLevel(zips) === "auto";
  const [notice, setNotice] = useState<PlanNotice | null>(null);
  const [counts, setCounts] = useState({ total: 0, priced: 0, fits: 0 });
  const [top, setTop] = useState<{ address: string; zip: string | null } | null>(null);
  const [dealId, setDealId] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const latest = useRef(nav);
  latest.current = nav;

  useEffect(() => {
    let live = true;
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();

    // `last`: nothing more is coming on this screen, so take the best deal even if its county sales aren't attached yet
    const look = async (last = false) => {
      const [c, all, leads, sales] = await Promise.all([
        leadCounts().catch(() => null),
        listDeals().catch(() => []),
        listLeadsPage("all", 0, 1).catch(() => null),
        supabase.from("deals").select("id").not("answer", "is", null).order("created_at", { ascending: false }).limit(50),
      ]);
      // a deal is added with its value first and its county sales moments later; opened in between, it would say
      // "verify, no sales" on a house that has them
      const ready = new Set(((sales.data ?? []) as { id: string }[]).map((d) => d.id));
      const deals = last ? all : all.filter((d) => ready.has(d.id));
      if (!live) return;
      if (c) setCounts(c);
      if (leads?.rows[0]) setTop({ address: leads.rows[0].address, zip: leads.rows[0].zip ?? null });
      const p = latest.current.profile;
      // the first deal a new user sees has a max offer to approve; houses to see first come after
      const cands = deals.filter((d) => (d.max_offer ?? 0) > 0).map((d) => focusCandidate(d, modeOf(p), p));
      const best = pickFocus(cands, new Set<string>(), 1).picks[0] ?? cands.find((d) => d.stage === "lead" && (d.max_offer ?? 0) > 0);
      if (best) setDealId(best.id);
    };
    const loop = async () => {
      const last = Date.now() - started > GIVE_UP;
      await look(last);
      if (!live || over) return;
      if (last) {
        setTimedOut(true);
        setFinished(true);
        return;
      }
      timer = setTimeout(loop, POLL);
    };

    (async () => {
      const n = noticeFrom(await billingStatus().catch(() => null), nav.profile.mode);
      if (!live) return;
      setNotice(n);
      if (n?.kind === "off") return;
      loop();
      const { data, error } = await supabase.functions.invoke<{ error?: string; busy?: boolean }>("agents", { body: { action: "run" } });
      if (!live) return;
      if (isNoAccess(data?.error)) {
        over = true;
        clearTimeout(timer);
        setNotice({ kind: "off", title: "Your agents are off", body: "They start when you have a plan.", button: "SEE PLANS" });
        return;
      }
      // the scheduled run got there first, or the request dropped: the agents may still be working, so keep looking
      if (error || data?.error) return;
      over = true;
      clearTimeout(timer);
      await look(true);
      if (live) setFinished(true);
    })();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);

  const r = firstDeal({ zips, dealId, leads: counts.total, priced: counts.priced, fits: counts.fits, topLead: top, finished, timedOut });

  useEffect(() => {
    if (r.kind !== "deal") return;
    nav.touch();
    nav.toast("Your first deal. Start with the button at the top.");
    nav.go({ tab: "deals", dealId: r.dealId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dealId]);

  const Main = ({ text, onPress }: { text: string; onPress: () => void }) => (
    <Pressable style={({ pressed }) => [ui.button, pressed && { opacity: 0.8 }]} onPress={onPress} accessibilityRole="button">
      <Text style={ui.buttonText}>{text}</Text>
    </Pressable>
  );
  const Quiet = ({ text, onPress }: { text: string; onPress: () => void }) => (
    <Pressable style={{ alignSelf: "center", padding: 10 }} onPress={onPress} accessibilityRole="button">
      <Text style={[ui.note, { color: C.gold, fontWeight: "700" }]}>{text}</Text>
    </Pressable>
  );
  const home = () => nav.go({ tab: "home" });

  return (
    <View style={{ gap: 16, width: "100%", maxWidth: 560, alignSelf: "center" }}>
      {notice?.kind === "off" ? (
        <>
          <Text accessibilityRole="header" style={ui.h1}>{notice.title === "Your agents are off" ? "One step left" : notice.title}</Text>
          <Text style={ui.body}>Your buy box is saved. {notice.body.replace(/^They start/, "Your agents start")}</Text>
          <Main text={notice.button} onPress={() => nav.go({ tab: "billing" })} />
          <Quiet text="Look around first" onPress={home} />
        </>
      ) : r.kind === "working" || r.kind === "deal" ? (
        <>
          <Text accessibilityRole="header" style={ui.h1}>{auto ? "Finding your first deal" : "Finding owners in your ZIPs"}</Text>
          <Text style={ui.note}>This takes about two minutes. You can leave this screen; your agents keep working.</Text>
          <View style={[ui.card, { gap: 12 }]} accessibilityLiveRegion="polite">
            <Line on={counts.total > 0} text={counts.total ? `${counts.total.toLocaleString("en-US")} owners found` : "Reading county records"} />
            {auto && <Line on={false} text={counts.priced ? `${counts.priced.toLocaleString("en-US")} houses valued` : "Valuing the strongest ones"} />}
            {auto && <Line on={false} text="Picking the best fit for you" />}
          </View>
          <Quiet text="Go to my Command center" onPress={home} />
        </>
      ) : (
        <>
          <Text accessibilityRole="header" style={ui.h1}>{r.title}</Text>
          <Text style={ui.body}>{r.body}</Text>
          {r.kind === "check" ? (
            <Main text="Value the strongest one" onPress={() => nav.go({ tab: "search", address: r.address })} />
          ) : r.kind === "leads" ? (
            <Main text="See my leads" onPress={() => nav.go({ tab: "leads" })} />
          ) : r.kind === "nofit" ? (
            <Main text="Change my buy box" onPress={() => nav.go({ tab: "buybox" })} />
          ) : (
            <Main text="Go to my command center" onPress={home} />
          )}
          {r.kind === "check" && <Quiet text="See all my leads" onPress={() => nav.go({ tab: "leads" })} />}
          {r.kind === "nofit" && <Quiet text="Go to my Command center" onPress={home} />}
          {r.kind === "later" && <Quiet text="Change my buy box" onPress={() => nav.go({ tab: "buybox" })} />}
        </>
      )}
      {notice?.kind === "soon" && <Text style={[ui.note, { textAlign: "center" }]}>{notice.body}</Text>}
    </View>
  );
}

function Line({ on, text }: { on: boolean; text: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: C.fill, marginHorizontal: 5 }} /> : <ActivityIndicator size="small" color={C.gold} />}
      <Text style={ui.body}>{text}</Text>
    </View>
  );
}
