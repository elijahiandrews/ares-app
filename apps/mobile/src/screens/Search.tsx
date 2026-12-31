import { cityLine, nice, niceDate } from "../format";
import { PageHeader } from "../PageHeader";
import AgentTag from "../AgentTag";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { CountyDown, lookup, RecordOnly, WhichHouse, type LiveAnswer } from "../api";
import type { CountyHouse } from "../search";
import type { CountyRecord } from "@ares/engine";
import { searchedDealLine, searchJoinsDeals, type SearchedDeal } from "@ares/engine/src/searchedDeals";
import { HOME_LEVEL_LABEL } from "@ares/engine/src/rehabCondition";
import SearchBox from "./SearchBox";
import RecordCard from "./RecordCard";
import { PlanLimit } from "../limits";
import { useNav } from "../nav";
import { C, themed, ui } from "../theme";
import { findDealByAddress, modeOf, money as $, startDeal, type DealRow } from "../data";
import Buyers from "./Buyers";
import MapScan from "./MapScan";
import PipelineScan from "./PipelineScan";
import InvestorLine from "../InvestorLine";
import MaxOfferBar from "../MaxOfferBar";
import WhyNumber from "../WhyNumber";
import AnalyzeAnswer from "./web/AnalyzeAnswer";
import { Pulse } from "../motion";
import type { Profile } from "../supabase";

type Level = "light" | "medium" | "heavy";

/** Analyze: one address in, three answers out, then START THIS DEAL. */
export default function Search({ initialAddress, initialRef }: { initialAddress?: string; initialRef?: string }) {
  const s = styles();
  const nav = useNav();
  const [address, setAddress] = useState(initialAddress ?? "");
  // full gut until you've seen it (set light or medium on the deal after a walkthrough or photos)
  const [level, setLevel] = useState<Level>("heavy");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cap, setCap] = useState<string | null>(null);
  const [choices, setChoices] = useState<CountyHouse[]>([]);
  const [record, setRecord] = useState<CountyRecord | null>(null);
  const picked = useRef<string | undefined>(initialRef);
  const [countyDown, setCountyDown] = useState(false);
  // 0 = normal, 1 = county is slow, 2 = very slow
  const [slow, setSlow] = useState(0);
  const [result, setResult] = useState<LiveAnswer | null>(null);
  const [pulledAt, setPulledAt] = useState<Date | null>(null);
  const [existing, setExisting] = useState<DealRow | null>(null);
  const [starting, setStarting] = useState(false);
  // a searched house joins Deals by itself (engine searchedDeals.ts)
  const [joined, setJoined] = useState<SearchedDeal>("off");
  // map: undefined = still searching, null = found but no pin, else the lot
  const [scanning, setScanning] = useState(false);
  const [target, setTarget] = useState<{ lat: number; lng: number } | null | undefined>(undefined);
  const pending = useRef<LiveAnswer | null>(null);

  const rates = { light: nav.profile.rehab_light ?? 25, medium: nav.profile.rehab_medium ?? 40, heavy: nav.profile.rehab_heavy ?? 60 };

  /** Put a new house in Deals. One that's already there is left exactly as it is, approved max offer included. */
  async function join(r: LiveAnswer, lvl: Level, there: DealRow | null) {
    if (there) return setJoined("already");
    if (!searchJoinsDeals({ mode: modeOf(nav.profile), maxOffer: r.offer.maxOffer, viewer: nav.profile.team?.my_role === "viewer", sample: nav.sample })) return setJoined("off");
    setJoined("adding");
    try {
      const d = await startDeal(r, lvl);
      nav.touch(); // the deal is saved whether or not this search is still on screen
      if (pending.current !== r) return;
      setExisting(d);
      setJoined("added");
    } catch {
      if (pending.current === r) setJoined("failed");
    }
  }

  async function run(lvl: Level = level, quiet = false, typed = address, ref = picked.current) {
    if (busy || !typed.trim()) return;
    setAddress(typed);
    picked.current = ref;
    setChoices([]);
    setRecord(null);
    setBusy(true);
    setError(null);
    setCap(null);
    setCountyDown(false);
    setSlow(0);
    const t1 = setTimeout(() => setSlow(1), 7000);
    const t2 = setTimeout(() => setSlow(2), 18000);
    if (!quiet) {
      setResult(null);
      setTarget(undefined);
      setScanning(true);
    }
    try {
      const r = await lookup(typed, lvl, ref);
      pending.current = r;
      setPulledAt(new Date());
      let there: DealRow | null = null;
      let looked = true;
      try {
        there = await findDealByAddress(r.subject.address, r.subject.zip);
      } catch {
        looked = false; // can't tell if it's there: don't risk a second one, the button still works
      }
      setExisting(there);
      if (!quiet) {
        if (looked) void join(r, lvl, there);
        else setJoined("off");
      }
      if (quiet) {
        setResult(r);
        setBusy(false);
      } else setTarget(r.location ?? null); // the map locks on, then onLocked shows the answer
    } catch (e) {
      setScanning(false);
      setBusy(false);
      if (e instanceof CountyDown) setCountyDown(true);
      else if (e instanceof PlanLimit) setCap(e.message);
      else if (e instanceof RecordOnly) setRecord(e.record);
      else if (e instanceof WhichHouse) {
        setChoices(e.choices);
        setError(e.message);
      } else setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      clearTimeout(t1);
      clearTimeout(t2);
      setSlow(0);
    }
  }

  function onLocked() {
    setScanning(false);
    setBusy(false);
    setResult(pending.current);
  }

  useEffect(() => {
    if (initialAddress) run();
    // run once for a lead handed over from Scout
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function start() {
    if (!result) return;
    // just added from this very answer: open it, there is nothing to refresh
    if (joined === "added" && existing) return nav.go({ tab: "deals", dealId: existing.id });
    setStarting(true);
    try {
      const d = await startDeal(result, level);
      nav.touch();
      nav.go({ tab: "deals", dealId: d.id });
    } catch (e) {
      if (e instanceof PlanLimit) setCap(e.message);
      else setError(e instanceof Error ? e.message : "Couldn't start the deal.");
    } finally {
      setStarting(false);
    }
  }

  // wide screens: the answer has its own layout (the address is the headline; the search box in the top bar finds the next one)
  const home = modeOf(nav.profile) === "homebuyer";
  if (result && !home)
    return <AnalyzeAnswer result={result} level={level} pulledAt={pulledAt} onStart={start} starting={starting || joined === "adding"} note={nav.sample ? null : searchedDealLine(joined, result.offer.maxOffer)} existing={!!existing} onAnother={() => { setResult(null); setAddress(""); }} />;

  return (
    <View style={{ gap: 14 }}>
      {nav.wide ? (
        <View style={{ gap: 10, marginBottom: 6 }}>
          <View style={s.liveRow}>
            <Pulse color={C.green} />
            <Text style={{ color: C.gold, fontSize: 13, fontWeight: "600" }}>Live county records</Text>
          </View>
          <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 56, lineHeight: 58, fontWeight: "800", letterSpacing: -2 }}>
            {result ? `${result.subject.address}.` : home ? "Type an address. See what it's worth." : "Type an address. Get the deal."}
          </Text>
          <Text style={{ color: C.muted, fontSize: 18, lineHeight: 26, maxWidth: 720 }}>
            {result ? cityLine(result.subject.zip) : "Every search pulls the county's sales and deeds the moment you pick a house."}
          </Text>
        </View>
      ) : (
        <PageHeader above={home ? "Check a home · Live county records" : "Analyze · Live county records"} title={home ? "Type an address. See what it's worth." : "Type an address. Get the deal."} sub="Every search pulls the county's sales and deeds the moment you pick a house." />
      )}

      <View style={s.searchRow}>
        <SearchBox key={address} initial={address} onAnalyze={(a, ref) => run(level, false, a, ref ?? "")} />
        {busy && <ActivityIndicator color={C.gold} />}
      </View>

      {/* the condition names are long, so phones put the question on its own line */}
      {!record && home && !nav.wide && <Text style={[ui.note, { marginBottom: -8 }]}>What shape is it in?</Text>}
      {!record && <View style={[ui.row, nav.wide && { maxWidth: 620 }, home && !nav.wide && { gap: 6 }]}>
        {(nav.wide || !home) && <Text style={[ui.note, { marginRight: 2 }]}>{home ? "Condition:" : "Repairs:"}</Text>}
        {(["light", "medium", "heavy"] as const).map((l) => (
          <Pressable
            key={l}
            style={[ui.chip, level === l && ui.chipOn, { flex: 1, alignItems: "center" }, home && !nav.wide && { flex: 0, flexGrow: 1, paddingHorizontal: 8 }]}
            onPress={() => {
              setLevel(l);
              if (result) run(l, true);
            }}
            accessibilityRole="button"
          >
            <Text numberOfLines={1} style={[ui.chipText, level === l && ui.chipOnText, home && !nav.wide && { fontSize: 13 }]}>
              {modeOf(nav.profile) === "homebuyer" ? HOME_LEVEL_LABEL[l] : `${l} $${rates[l]}`}
            </Text>
          </Pressable>
        ))}
      </View>}

      {error && <Text style={choices.length ? ui.body : ui.error}>{error}</Text>}
      {choices.map((c) => (
        <Pressable key={c.ref ?? c.line} style={({ pressed }) => [ui.card, { gap: 2 }, pressed && { opacity: 0.8 }]} onPress={() => run(level, false, c.line, c.ref ?? "")} accessibilityRole="button">
          <Text style={[ui.body, { fontWeight: "700" }]}>{nice(c.address)}</Text>
          <Text style={ui.note}>{c.place} {c.zip}</Text>
        </Pressable>
      ))}
      {cap && (
        <View style={[ui.card, { gap: 8, borderColor: C.green }]}>
          <Text style={ui.label}>This plan is full</Text>
          <Text style={ui.body}>{cap}</Text>
          <Text style={ui.note}>County sales stay visible on the analyses you already ran. A higher plan raises the cap.</Text>
          <Pressable style={ui.button} onPress={() => nav.go({ tab: "billing" })} accessibilityRole="button">
            <Text style={ui.buttonText}>See plans</Text>
          </Pressable>
        </View>
      )}
      {countyDown && (
        <View style={[ui.card, { gap: 8, borderColor: C.silver }]}>
          <Text style={ui.label}>County records are offline</Text>
          <Text style={ui.body}>
            The county's records aren't answering right now, and AcqDesk hasn't priced this address before, so there are no saved numbers to show yet. This is on the county's side; your deals, leads and buyers are all here.
          </Text>
          <Pressable style={ui.button} onPress={() => run()} accessibilityRole="button">
            <Text style={ui.buttonText}>Try again</Text>
          </Pressable>
        </View>
      )}

      {record && <RecordCard record={record} />}
      {!scanning && !result && !record && !countyDown && <PipelineScan />}
      {scanning && <MapScan target={target} address={pending.current?.subject.address} onLocked={onLocked} />}
      {scanning && slow > 0 && (
        <Text style={[ui.note, { textAlign: "center" }]}>
          {slow === 1
            ? "The county's records are slow right now. Still working…"
            : "Still waiting on the county. If it doesn't answer, AcqDesk shows the last numbers it saved for this address."}
        </Text>
      )}

      {result && (
        <View style={{ gap: 12 }}>
          <View style={[s.found, nav.wide && { display: "none" }]}>
            <Text style={s.foundTitle}>PROPERTY FOUND</Text>
            <Text style={s.foundAddr}>
              {result.subject.address}, {cityLine(result.subject.zip)}
            </Text>
          </View>
          {result.countyAsOf ? (
            <View style={[ui.card, { borderColor: C.silver, gap: 4, paddingVertical: 10 }]}>
              <Text style={[ui.label, { color: C.steel }]}>Saved county data</Text>
              <Text style={ui.note}>
                The county's records didn't answer, so these numbers use county data AcqDesk saved{" "}
                {new Date(result.countyAsOf).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. Search it again later for a fresh pull.
              </Text>
            </View>
          ) : result.salesThrough ? (
            <Text style={ui.note}>This county publishes its sales once a year. These numbers use sales through {niceDate(result.salesThrough)}, the newest there are, so check for more recent ones before you offer.</Text>
          ) : (
            pulledAt && (
              <Text style={[ui.note, { color: C.green }]}>
                Pulled live from county records at {pulledAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
              </Text>
            )
          )}

          <View style={{ flexDirection: nav.wide ? "row" : "column", gap: 12, alignItems: "stretch" }}>
            <View style={[ui.card, nav.wide && { flex: 1 }]}>
              <View style={ui.between}>
                <Text style={ui.label}>1 · What it's really worth</Text>
                <AgentTag agent="pricer" />
              </View>
              <Text style={ui.big}>
                {$(result.valuation.lowArv)} – {$(result.valuation.highArv)}
              </Text>
              <Text style={ui.body}>fixed up{result.valuation.asIsMedian && !home && !result.investor ? ` · investors pay about ${$(result.valuation.asIsMedian)} as-is` : ""}</Text>
              <Text style={ui.note}>
                {result.subject.sqft.toLocaleString("en-US")} sq ft{result.subject.yearBuilt ? ` · built ${result.subject.yearBuilt}` : ""} · from the {result.valuation.renovatedComps.length} closest renovated county sales, last 12 months
                {result.valuation.confidence === "thin" ? " · few or disagreeing sales, walk it before offering" : ""}
              </Text>
              {result.valuation.renovatedComps.slice(0, 4).map((c) => (
                <Text key={c.address + c.saleDate} style={s.comp}>
                  {c.address} · {$(c.price)} · sold {niceDate(c.saleDate)}{c.miles != null ? ` · ${c.miles < 0.1 ? "<0.1" : c.miles.toFixed(1)} mi` : ""}
                </Text>
              ))}
              <Text style={ui.note}>Sales reach county records a few weeks after closing.</Text>
            </View>

            <View style={[ui.card, nav.wide && { flex: 1 }]}>
              <View style={ui.between}>
                <Text style={ui.label}>2 · What to offer</Text>
                <AgentTag agent="offer" />
              </View>
              <Text style={ui.big}>Up to {$(result.offer.maxOffer)}</Text>
              <Text style={ui.note}>{result.offer.math}</Text>
              {modeOf(nav.profile) !== "homebuyer" && (
                <View style={{ marginVertical: 6 }}>
                  <MaxOfferBar arv={result.valuation.lowArv} repairs={result.offer.rehab} maxOffer={result.offer.maxOffer} heldLabel={heldLabel(result, nav.profile)} />
                </View>
              )}
              {!home && <InvestorLine investor={result.investor} />}
              <Text style={[ui.note, { color: C.ink }]}>Repairs: {result.offer.rehabMath ?? $(result.offer.rehab)}</Text>
              <Text style={ui.note}>Repairs use your local price per sq ft (set in Settings). Walk it before you sign.</Text>
            </View>

            <View style={[ui.card, nav.wide && { flex: 1 }]}>
              <View style={ui.between}>
                <Text style={ui.label}>3 · {modeOf(nav.profile) === "homebuyer" ? "What neighbors paid" : modeOf(nav.profile) === "wholesaler" ? "Who buys it" : "Who bought closest"}</Text>
                <AgentTag agent="matchmaker" />
              </View>
              <Buyers deal={{ answer: result, zip: result.subject.zip, max_offer: result.offer.maxOffer } as unknown as DealRow} mode={modeOf(nav.profile)} />
            </View>
          </View>

          <View style={ui.card}>
            <WhyNumber answer={result} />
          </View>

          <Pressable style={({ pressed }) => [ui.button, { paddingVertical: 18 }, pressed && { opacity: 0.85 }]} onPress={start} disabled={starting} accessibilityRole="button">
            {starting ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>{home ? (existing ? "Open this home (numbers refreshed)" : "Save this home") : existing ? "Open this deal (numbers refreshed)" : "Start this deal"}</Text>}
          </Pressable>
          <Text style={[ui.note, { textAlign: "center" }]}>
            {home ? "AcqDesk" : "The deal"} keeps these numbers and the county sales behind them. Next you'll log your offer. When the seller accepts, Closer lays out your closing checklist.
          </Text>
        </View>
      )}
    </View>
  );
}

/** Names the bar's third part only when this answer's figures match the desk's own MAO % (and fee); else it is just the rest. */
function heldLabel(r: LiveAnswer, p: Profile): string {
  const wholesale = modeOf(p) === "wholesaler";
  const expected = r.valuation.lowArv * (1 - (Number(p.buyer_percent_of_arv) || 0)) + (wholesale ? Number(p.min_fee) || 0 : 0);
  const held = r.valuation.lowArv - r.offer.rehab - r.offer.maxOffer;
  return Math.abs(held - expected) <= 150 ? (wholesale ? "held back by your MAO % and fee" : "held back by your MAO %") : "the rest of the fixed-up value";
}

const styles = themed(() => StyleSheet.create({
  live: { color: C.green, fontSize: 11, letterSpacing: 2 },
  liveRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.fill },
  searchRow: { flexDirection: "row", gap: 8, alignItems: "center", zIndex: 50 },
  found: { borderColor: C.gold, borderWidth: 1, borderRadius: 22, backgroundColor: C.card, padding: 18, gap: 4, alignItems: "center" },
  foundTitle: { color: C.hot, fontSize: 20, fontWeight: "900", letterSpacing: 2, textAlign: "center" },
  foundAddr: { color: C.ink, fontSize: 14, letterSpacing: 2 },
  comp: { color: C.ink, fontSize: 12, opacity: 0.85 },
}));
