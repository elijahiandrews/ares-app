import { cityLine, dollars, fullAddress, niceDate, nicePhone } from "../format";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import AgentTag from "../AgentTag";
import HouseTile from "../HouseTile";
import InvestorLine from "../InvestorLine";
import WhyNumber from "../WhyNumber";
import MaxOfferBar from "../MaxOfferBar";
import { shareCard } from "@ares/engine/src/shareCard";
import { shareDealCard } from "../shareCardImage";
import { AGENT, agentKey, type AgentKey } from "../agentIdentity";
import {
  addClosingChecklist,
  callCheck,
  addFollowup,
  addParty,
  ago,
  completeFollowup,
  getCloseout,
  attachSales,
  dealAsk,
  dealAskWhy,
  remindPapers,
  getDealRow,
  listEvents,
  listParties,
  logEvent,
  money,
  saveCloseout,
  removeParty,
  trackRecord,
  setStage,
  shortDate,
  modeOf,
  stagesFor,
  stageKey,
  stageLabel,
  updateDeal,
  upcomingFollowups,
  upside,
  type Mode,
  type DealEvent,
  type DealRow,
  type Party,
} from "../data";
import { paperwork } from "../compose";
import { dealPanels, morePanels, PANEL_NAME, type DealPanel } from "@ares/engine";
import { closeoutReasons, endedAs, REASON_LABEL, typedDollars, type CloseoutReason } from "@ares/engine/src/closeout";
import { levelLabel } from "@ares/engine/src/rehabCondition";
import { allowedLevel, analystVerdict,bidLine, buyerBlast, conditionSeen, lighterText, repriceForBid, unseenRead, type BuyBoxProfile, currentApproval, offerRange, REPAIR_LEVEL_LABEL, repairsLine, repriceForLevel, savedMath, startAsk, type RepairLevel } from "@ares/engine";
import { calibratedRehab, calibrationFrom, type Outcome } from "@ares/rellm";
import { saveCampaign } from "../messages";
import { dealPageLink } from "../deal";
import * as ImagePicker from "expo-image-picker";
import { addPhotos } from "../deal";
import DealPackage from "./DealPackage";
import { inWords } from "@ares/engine/src/appMode";
import Buyers from "./Buyers";
import IntrosPanel from "./IntrosPanel";
import OwnerPanel from "./OwnerPanel";
import TaxesPanel from "./TaxesPanel";
import { stageColor } from "./Deals";

/** "APPROVE YOUR MAX OFFER" -> "Approve your max offer", for the wide layout's sentence-case titles. */
const sentence = (t: string) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase().replace(/\byasuke\b/g, "Yasuke").replace(/\bcloser\b/g, "Closer");

/** Names the bar's third part only when the saved figures match the desk's own MAO % (and fee); else it is just the rest. */
function heldLabelFor(deal: DealRow, profile: { buyer_percent_of_arv?: number | string | null; min_fee?: number | null }, mode: Mode): string {
  const wholesale = mode === "wholesaler";
  const pct = Number(profile.buyer_percent_of_arv) || 0;
  const expected = deal.arv_low != null ? deal.arv_low * (1 - pct) + (wholesale ? Number(profile.min_fee) || 0 : 0) : null;
  const held = deal.arv_low != null && deal.rehab != null && deal.max_offer != null ? deal.arv_low - deal.rehab - deal.max_offer : null;
  return held != null && expected != null && Math.abs(held - expected) <= 150 ? (wholesale ? "held back by your MAO % and fee" : "held back by your MAO %") : "the rest of the fixed-up value";
}

const MORE_ABOUT: Record<DealPanel | "people", string> = {
  owner: "Call script, emails and owner research",
  taxes: "What the county treasurer shows",
  documents: "Contracts and walkthrough photos",
  intros: "Emails to your buyers who fit",
  people: "Seller, title company, lender",
};

const toInt = (s: string) => {
  const d = s.replace(/[^\d]/g, "");
  return d ? parseInt(d, 10) : null;
};

/** One deal from analysis to closed. The next action is always the big button at the top. */
export default function DealScreen({ id }: { id: string }) {
  const nav = useNav();
  const [deal, setDeal] = useState<DealRow | null | undefined>(undefined);
  // wide layout: which Reach the owner tab the side tile opened, and which More tile is open (People opens itself once someone is on the deal)
  const [ownerTab, setOwnerTab] = useState<"call" | "email" | "find" | null>(null);
  const [openMore, setOpenMore] = useState<DealPanel | "people" | null | undefined>(undefined);
  const [events, setEvents] = useState<DealEvent[]>([]);
  const [followups, setFollowups] = useState<DealEvent[]>([]);
  const [parties, setParties] = useState<Party[]>([]);

  const reload = useCallback(async () => {
    const [d, e, f, p] = await Promise.all([getDealRow(id), listEvents(id), upcomingFollowups(id), listParties(id)]);
    setDeal(d);
    setEvents(e.filter((x) => x.kind !== "followup"));
    setFollowups(f);
    setParties(p);
  }, [id]);

  useEffect(() => {
    reload();
  }, [reload]);

  // the agents add a deal with its value first and its county sales on a later run: ask for them when one is opened
  const bare = !!deal && !deal.answer && deal.arv_low != null && !nav.sample;
  const [salesTried, setSalesTried] = useState<string | null>(null);
  const pending = bare && salesTried !== id;
  useEffect(() => {
    if (!bare || salesTried === id) return;
    let live = true;
    attachSales(id).then(async (got) => {
      if (got && live) await reload();
      if (live) setSalesTried(id);
    });
    return () => { live = false; };
  }, [bare, id, salesTried, reload]);

  const onDeal = (d: DealRow) => {
    setDeal(d);
    nav.touch();
    reload();
  };

  if (deal === undefined) return <ActivityIndicator color={C.gold} style={{ marginTop: 40 }} />;
  if (deal === null)
    return (
      <View style={{ gap: 12 }}>
        <Back />
        <Text style={ui.body}>This deal isn't available.</Text>
      </View>
    );

  const mode = modeOf(nav.profile);
  const stages = stagesFor(mode);
  const stageIndex = stages.findIndex((s) => s.key === stageKey(deal.stage, mode));
  // each panel shows when this stage needs it; the rest waits behind "More on this deal" (engine dealPanels, tested)
  const placed = dealPanels({
    stage: deal.stage,
    mode,
    taxColumns: "tax_status" in deal,
    taxRecorded: !!(deal as DealRow & { tax_status?: string | null }).tax_status,
    fileCount: (deal.contract_path ? 1 : 0) + (deal.photo_paths?.length ?? 0),
  });
  const more = morePanels(placed);
  const owner = (
    <Section title="Reach the owner" agent="ENVOY">
      <OwnerPanel key={ownerTab ?? "call"} start={ownerTab ?? "call"} deal={deal} parties={parties} events={events} mode={mode} reload={reload} />
    </Section>
  );
  const taxes = (
    <Section title="Taxes and liens" agent="CLOSER">
      <TaxesPanel deal={deal} mode={mode} onDeal={onDeal} />
    </Section>
  );
  const documents = (
    <Section title="Documents" agent="CLOSER">
      <DealPackage deal={deal} onDeal={onDeal} />
    </Section>
  );
  const intros = (
    <Section title="Buyer intros" agent="ENVOY">
      <IntrosPanel deal={deal} />
    </Section>
  );
  const panel: Record<DealPanel, React.ReactNode> = { owner, taxes, documents, intros };

  {
    const small = !nav.wide;
    const gate = deal.stage === "lead" || deal.stage === "analyzing";
    const verdict = gate && !pending && (deal.answer || deal.arv_low != null) ? analystVerdict({ comps: deal.answer?.valuation.renovatedComps.length ?? (deal.answer ? 0 : null), maxOffer: deal.max_offer, spread: deal.answer?.valuation.spread, ifMedium: unseenFor(deal, events, nav.profile)?.medium }).verdict : null;
    const dead = deal.stage === "dead";
    const tiles: (DealPanel | "people")[] = [...more.filter((k) => !(k === "owner" && placed.owner === "show")), "people"];
    const shownMore = openMore === undefined ? (parties.length ? "people" : null) : openMore;
    const people = <Parties deal={deal} parties={parties} events={events} reload={reload} />;
    const row = { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: small ? 14 : 16, alignItems: "stretch" as const };
    return (
      <View style={{ gap: small ? 14 : 24 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap-reverse", alignItems: "stretch", gap: small ? 12 : 24 }}>
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: small ? "100%" : 520, minWidth: 0, gap: small ? 8 : 14 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Pressable onPress={() => nav.go({ tab: "deals" })} hitSlop={10} accessibilityRole="link">
                <Text style={{ color: C.gold, fontSize: 13, fontWeight: "600" }}>{mode === "homebuyer" ? "My homes" : "Deals"}</Text>
              </Pressable>
              <Text style={{ color: C.muted, fontSize: 13, fontWeight: "600" }} numberOfLines={1}>/ {deal.address}</Text>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 14 }}>
              <Text accessibilityRole="header" style={small ? { color: C.ink, fontSize: 30, lineHeight: 34, fontWeight: "800", letterSpacing: -1 } : { color: C.ink, fontSize: 56, lineHeight: 58, fontWeight: "800", letterSpacing: -2 }}>{deal.address}</Text>
              {verdict && (
                <View
                  accessibilityLabel={`Analyst's verdict: ${verdict}`}
                  style={[{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1 }, verdict === "GO" ? { backgroundColor: C.fill, borderColor: C.gold } : { borderColor: verdict === "PASS" ? C.red : C.steel }]}
                >
                  <Text style={{ color: verdict === "GO" ? C.onFill : verdict === "PASS" ? C.red : C.ink, fontSize: 12, fontWeight: "800", letterSpacing: 0.6 }}>{verdict}</Text>
                </View>
              )}
            </View>
            <Text style={{ color: C.muted, fontSize: small ? 14 : 18 }}>
              {cityLine(deal.zip)}{deal.sqft ? ` · ${deal.sqft.toLocaleString("en-US")} sq ft` : ""}{deal.year_built ? ` · built ${deal.year_built}` : ""}
            </Text>
            {small && <Text style={{ color: C.muted, fontSize: 13, fontWeight: "600" }}>{dead ? "Dead" : `Stage ${stageIndex + 1} of ${stages.length} · ${stageLabel(deal.stage, mode)}`}</Text>}
            <View accessibilityLabel={`Stage: ${stageLabel(deal.stage, mode)}`} style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6, display: small ? "none" : "flex" }}>
              {stages.map((s, i) => {
                const now = !dead && i === stageIndex;
                const done = !dead && i < stageIndex;
                return (
                  <View key={s.key} style={{ height: 36, paddingHorizontal: 14, borderRadius: 18, justifyContent: "center", borderWidth: 1, backgroundColor: now ? C.fill : done ? C.tint : "transparent", borderColor: now ? C.gold : C.line }}>
                    <Text style={{ color: now ? C.onFill : done ? C.gold : C.muted, fontSize: 13, fontWeight: "600" }}>{s.label}</Text>
                  </View>
                );
              })}
              {dead && (
                <View style={{ height: 36, paddingHorizontal: 14, borderRadius: 18, justifyContent: "center", borderWidth: 1, borderColor: C.red }}>
                  <Text style={{ color: C.red, fontSize: 13, fontWeight: "600" }}>Dead</Text>
                </View>
              )}
            </View>
          </View>
          {deal.lat != null && deal.lng != null && (
            <View style={small ? { width: "100%" } : { width: 380, justifyContent: "center" }}>
              <HouseTile lat={deal.lat} lng={deal.lng} height={small ? 150 : 190} />
            </View>
          )}
        </View>

        <View style={row}>
          <NextAction deal={deal} parties={parties} followups={followups} events={events} mode={mode} onDeal={onDeal} reload={reload} pending={pending} />
          {placed.owner === "show" && (
            <View style={[ui.card, { flexGrow: 1, flexShrink: 1, flexBasis: 320, minWidth: 0, borderRadius: small ? 24 : 28, padding: small ? 20 : 28, gap: 14 }]}>
              <View style={ui.between}>
                <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 20, fontWeight: "700" }}>Reach the owner</Text>
                <AgentTag agent="envoy" />
              </View>
              <Text style={{ color: C.muted, fontSize: 14, lineHeight: 20 }}>A call script built on the public record, four follow-up emails you send yourself, and free ways to find the owner.</Text>
              <View style={{ gap: 8, marginTop: "auto" }}>
                {([["call", "Open the call script"], ["email", "Draft the emails"], ["find", "Find the owner"]] as const).map(([k, label]) => (
                  <Pressable key={k} onPress={() => setOwnerTab(ownerTab === k ? null : k)} accessibilityRole="button" accessibilityState={{ expanded: ownerTab === k }} style={[ui.ghost, ownerTab === k && { borderColor: C.gold, backgroundColor: C.tint }]}>
                    <Text style={{ color: C.ink, fontSize: 15, fontWeight: "600" }}>{label}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={{ color: C.muted, fontSize: 13, lineHeight: 19 }}>A number you find isn't consent to text, and it needs a Do Not Call check before you call it.</Text>
            </View>
          )}
        </View>
        {placed.owner === "show" && ownerTab && owner}
        {/* phones keep the one-tap bar: call or text the seller, add a photo, log a call */}
        {small && <QuickBar deal={deal} parties={parties} events={events} onDeal={onDeal} reload={reload} />}

        <View style={row}>
          <View style={{ flexGrow: 1.3, flexShrink: 1, flexBasis: 520, minWidth: 0 }}>
            <Numbers deal={deal} mode={mode} events={events} onDeal={onDeal} pending={pending} />
          </View>
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 380, minWidth: 0 }}>
            <Section title={mode === "homebuyer" ? "What neighbors paid" : mode === "wholesaler" ? "Buyers for this deal" : "Who bought closest"} agent="MATCHMAKER">
              <Buyers deal={deal} mode={mode} />
            </Section>
          </View>
        </View>
        {(placed.taxes === "show" || placed.documents === "show" || placed.intros === "show") && (
          <View style={row}>
            {placed.taxes === "show" && <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 380, minWidth: 0 }}>{taxes}</View>}
            {placed.documents === "show" && <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 380, minWidth: 0 }}>{documents}</View>}
            {placed.intros === "show" && <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 380, minWidth: 0 }}>{intros}</View>}
          </View>
        )}

        <View style={row}>
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 380, minWidth: 0 }}>
            <Followups deal={deal} items={followups} reload={reload} />
          </View>
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 380, minWidth: 0 }}>
            <Activity deal={deal} events={events} reload={reload} />
          </View>
        </View>

        {/* what this stage doesn't need yet, one tap away (simplification, Dec 18), as tiles */}
        <View style={{ gap: 12 }}>
          <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 14, fontWeight: "700" }}>{mode === "homebuyer" ? "More on this home" : "More on this deal"}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
            {tiles.map((k) => (
              <Pressable
                key={k}
                onPress={() => setOpenMore(shownMore === k ? null : k)}
                accessibilityRole="button"
                accessibilityState={{ expanded: shownMore === k }}
                style={{ flexGrow: 1, flexShrink: 1, flexBasis: 220, minWidth: 0, gap: 4, paddingVertical: 18, paddingHorizontal: 20, borderRadius: 20, backgroundColor: shownMore === k ? C.tint : C.card, borderWidth: 1, borderColor: shownMore === k ? C.gold : C.line }}
              >
                <Text style={{ color: C.ink, fontSize: 15, fontWeight: "700" }}>{k === "people" ? `People on this ${mode === "homebuyer" ? "home" : "deal"}${parties.length ? ` (${parties.length})` : ""}` : PANEL_NAME[k]}</Text>
                <Text style={{ color: C.muted, fontSize: 13 }}>{MORE_ABOUT[k]}</Text>
              </Pressable>
            ))}
          </View>
          {shownMore && (shownMore === "people" ? people : panel[shownMore])}
        </View>

        {!dead && deal.stage !== "closed" && (
          <Pressable accessibilityRole="button" onPress={async () => onDeal(await setStage(deal, "dead", {}, "auditor", mode))} style={{ alignSelf: "center", padding: 10 }}>
            <Text style={ui.note}>{mode === "homebuyer" ? "Pass on this home" : "Mark this deal dead"}</Text>
          </Pressable>
        )}
      </View>
    );
  }
}

/** PHONE: the things you do standing in front of the house or on the phone with the seller. */
function QuickBar({ deal, parties, events, onDeal, reload }: { deal: DealRow; parties: Party[]; events: DealEvent[]; onDeal: (d: DealRow) => void; reload: () => void }) {
  const nav = useNav();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seller = parties.find((p) => p.role === "seller" && p.phone);

  const camera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return nav.toast("Allow camera access in Settings to take walkthrough photos.");
    const r = await ImagePicker.launchCameraAsync({ quality: 0.6 });
    if (r.canceled || !r.assets?.length) return;
    setBusy(true);
    try {
      onDeal(await addPhotos(deal, r.assets));
      nav.toast("Photo added to the deal.");
    } catch (e) {
      nav.toast(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  };

  const btn = (icon: keyof typeof Feather.glyphMap, label: string, onPress: () => void, disabled = false) => (
    <Pressable onPress={onPress} disabled={disabled} style={[ui.card, { flex: 1, alignItems: "center", padding: 10, gap: 4 }, disabled && { opacity: 0.4 }]} accessibilityRole="button">
      <Feather name={icon} size={20} color={C.gold} />
      <Text style={[ui.chipText, { fontSize: 10 }]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={{ gap: 8 }}>
      <View style={[ui.row, { gap: 8 }]}>
        {btn("phone", seller ? "Call seller" : "NO SELLER #", async () => {
          if (!seller) return;
          const gate = await callCheck(seller.phone, events);
          if (!gate.ok) return nav.toast(`${gate.why}. Check this number on the Do Not Call registry first (REACH THE OWNER → FIND THE OWNER).`);
          const o = await nav.compose({ channel: "call", toName: seller.name, toAddress: seller.phone!, body: "", dealId: deal.id, agent: "logger" });
          if (o.note && o.status === "logged") nav.toast(o.note);
          if (o.ok) {
            if (o.status !== "logged") await logEvent(deal.id, { kind: "call", agent: "logger", party: seller.name, body: `Called ${seller.name} (seller)` });
            reload();
          }
        }, !seller)}
        {btn("camera", busy ? "Uploading" : "Photo", camera, busy)}
        {btn("edit-3", "LOG CALL", () => setNote(note === null ? "" : null))}
      </View>
      {note !== null && (
        <View style={[ui.card, { gap: 8 }]}>
          <TextInput accessibilityLabel="What was said on the call" style={[ui.input, { minHeight: 70 }]} multiline autoFocus placeholder="Who did you talk to, and what did they say?" placeholderTextColor={C.muted} value={note} onChangeText={setNote} />
          <Pressable accessibilityRole="button"
            style={[ui.button, ui.small]}
            onPress={async () => {
              if (!note.trim()) return;
              await logEvent(deal.id, { kind: "call", agent: "logger", body: note.trim() });
              setNote(null);
              reload();
              nav.toast("Saved to the deal's log.");
            }}
          >
            <Text style={ui.buttonText}>Save</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

function Back() {
  const nav = useNav();
  return (
    <Pressable onPress={() => nav.go({ tab: "deals" })} style={[ui.row, { gap: 4 }]} hitSlop={10} accessibilityRole="button">
      <Feather name="chevron-left" size={18} color={C.gold} />
      <Text style={{ color: C.gold, fontWeight: "700" }}>Deals</Text>
    </Pressable>
  );
}

function Section({ title, agent, children }: { title: string; agent?: string; children: React.ReactNode }) {
  const wide = useNav().wide;
  return (
    <View style={[ui.card, wide ? { borderRadius: 28, padding: 28, gap: 12, flex: 1 } : { borderRadius: 24, padding: 20, gap: 10 }]}>
      <View style={ui.between}>
        <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 20, fontWeight: "700" }}>{sentence(title)}</Text>
        {agent && <AgentTag agent={agentKey(agent === "ANALYST" ? "pricer" : agent.toLowerCase())} />}
      </View>
      {children}
    </View>
  );
}

/** The panels this stage doesn't need yet, folded into one row; one tap opens them. Nothing is removed. */
function MoreOnThisDeal({ names, children }: { names: string[]; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 14 }}>
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={[ui.card, ui.between, { paddingVertical: 12 }]}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={ui.label}>More on this deal</Text>
          <Text style={ui.note} numberOfLines={1}>{names.join(" · ")}</Text>
        </View>
        <Feather name={open ? "chevron-up" : "chevron-down"} size={18} color={C.gold} />
      </Pressable>
      {open && children}
    </View>
  );
}

/** The one thing to do next, for the stage the deal is in. */
export function NextAction({
  deal,
  parties,
  followups,
  events,
  mode,
  onDeal,
  reload,
  pending,
}: {
  deal: DealRow;
  parties: Party[];
  followups: DealEvent[];
  events: DealEvent[];
  mode: Mode;
  onDeal: (d: DealRow) => void;
  reload: () => void;
  /** the county sales behind the value are being fetched */
  pending?: boolean;
}) {
  const nav = useNav();
  const [amount, setAmount] = useState("");
  const [overOk, setOverOk] = useState(false);
  const [amountBuyer, setAmountBuyer] = useState({ name: "" });
  const [ask, setAsk] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<DealRow | void>) => {
    setErr(null);
    setBusy(true);
    try {
      const d = await fn();
      if (d) {
        onDeal(d);
        setAmount("");
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const title = parties.find((p) => p.role === "title");
  const ended = endedAs(deal);
  const box = (label: string, hint: string, children?: React.ReactNode, big?: { amount: string; bar?: React.ReactNode }) =>
    // the hero: the one thing this deal needs next, large (redesign, Dec 22); phones get it at their own sizes
    (
      <View style={[{ flexGrow: 2, flexShrink: 1, flexBasis: nav.wide ? 520 : "100%", minWidth: 0, backgroundColor: C.hero, borderColor: C.heroLine, borderWidth: 1, borderRadius: nav.wide ? 28 : 24, padding: nav.wide ? 32 : 20, gap: nav.wide ? 16 : 10, overflow: "hidden" }, { boxShadow: `inset ${nav.wide ? 5 : 4}px 0 0 ${C.gold}` } as object]}>
        <Text style={{ color: C.gold, fontSize: 13, fontWeight: "700" }}>Your next move</Text>
        <Text accessibilityRole="header" style={nav.wide ? { color: C.ink, fontSize: 30, lineHeight: 36, fontWeight: "700", letterSpacing: -0.6 } : { color: C.ink, fontSize: 20, lineHeight: 26, fontWeight: "700", letterSpacing: -0.3 }}>{sentence(label)}</Text>
        {big && <Text style={nav.wide ? { color: C.ink, fontSize: 84, lineHeight: 88, fontWeight: "800", letterSpacing: -3.4 } : { color: C.ink, fontSize: 52, lineHeight: 56, fontWeight: "800", letterSpacing: -2 }}>{big.amount}</Text>}
        {big?.bar}
        <Text style={{ color: C.muted, fontSize: nav.wide ? 15 : 14, lineHeight: nav.wide ? 22 : 20, maxWidth: 640 }}>{hint}</Text>
        {children}
        {err && <Text style={ui.error}>{err}</Text>}
        {ended && ended !== "closed" && <DealEnded key={`${deal.id}:${ended}`} deal={deal} mode={mode} onDeal={onDeal} reload={reload} />}
      </View>
    );
  const Btn = ({ text, onPress }: { text: string; onPress: () => void }) => (
    <Pressable style={[ui.button, { marginTop: 6 }, nav.wide && { alignSelf: "flex-start", minWidth: 260, paddingHorizontal: 28 }, busy && { opacity: 0.6 }]} onPress={onPress} disabled={busy} accessibilityRole="button">
      {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>{text}</Text>}
    </Pressable>
  );
  const Amount = ({ placeholder }: { placeholder: string }) => (
    <TextInput accessibilityLabel={placeholder} style={[ui.input, nav.wide && { maxWidth: 380, backgroundColor: C.card }]} keyboardType="number-pad" placeholder={placeholder} placeholderTextColor={C.muted} value={amount} onChangeText={setAmount} />
  );

  const up = upside(deal, mode, nav.profile.buyer_percent_of_arv);
  const checklistOpen = followups.filter((f) => f.agent === "closer" && f.task_key?.startsWith("close:")).length;
  const sendToTitle =
    title && (title.email || title.phone) ? (
      <Btn
        text={`Send the deal to ${title.name}`}
        onPress={() =>
          run(async () => {
            const o = await nav.compose({
              channel: title.email ? "email" : "text",
              toName: title.name,
              toAddress: (title.email ?? title.phone)!,
              subject: `Accepted offer: ${fullAddress(deal.address, deal.zip)}`,
              body: paperwork(deal, "title", title.name),
              dealId: deal.id,
              agent: "closer",
            });
            if (o.note) nav.toast(o.note);
            if (!o.ok) return;
            await logEvent(deal.id, { kind: title.email ? "email" : "text", agent: "closer", party: title.name, body: `Deal sent to title (${title.name})` });
          })
        }
      />
    ) : null;

  const wholesale = mode === "wholesaler";
  /** Wholesaler: Matchmaker writes the deal text for your opted-in buyers; you check it and send it in Messages. */
  const textBuyers = (
    <Btn
      text="Text my buyers"
      onPress={() =>
        run(async () => {
          const fee = nav.profile.min_fee || 0;
          const typed = ask === "" ? null : toInt(ask);
          if (typed != null && deal.contract_price != null && typed <= deal.contract_price) throw new Error(`That's not above your ${money(deal.contract_price)} contract, so it would leave you nothing.`);
          const price = deal.assignment_price ?? typed ?? dealAsk(deal, fee);
          // saved, so the text, the intro emails and Envoy's answers all quote one price
          if (price && deal.assignment_price == null && price !== deal.buyer_price) onDeal(await updateDeal(deal.id, { buyer_price: price }));
          if (!price) throw new Error("Enter the contract price first (THE NUMBERS → Edit).");
          const c = await saveCampaign({
            name: deal.address,
            deal_id: deal.id,
            body: buyerBlast({ address: deal.address, zip: deal.zip, sqft: deal.sqft, arvLow: deal.arv_low, arvHigh: deal.arv_high, rehab: deal.rehab, price, link: dealPageLink(deal) }),
          });
          nav.go({ tab: "messages", blastId: c.id });
        })
      }
    />
  );
  const askBox = deal.contract_price != null && deal.assignment_price == null && (
    <View style={{ gap: 6 }}>
      <Text style={ui.label}>What to ask your buyers</Text>
      <TextInput accessibilityLabel="Price to ask buyers" style={ui.input} keyboardType="numeric" placeholder={money(dealAsk(deal, nav.profile.min_fee || 0))} placeholderTextColor={C.muted} value={ask} onChangeText={setAsk} />
      <Text style={ui.note}>{dealAskWhy(deal, nav.profile.min_fee || 0)}</Text>
    </View>
  );
  const [buyerName, setBuyerName] = [amountBuyer.name, (t: string) => setAmountBuyer({ ...amountBuyer, name: t })];
  const buyerFound = (
    <>
      <TextInput accessibilityLabel="Your buyer's name or company" style={ui.input} placeholder="Your buyer's name or company" placeholderTextColor={C.muted} value={buyerName} onChangeText={setBuyerName} />
      {Amount({ placeholder: "Their price (what they pay you)" })}
      <Btn
        text="Buyer found: assign it"
        onPress={() =>
          run(async () => {
            const v = toInt(amount);
            if (!buyerName.trim() || !v) throw new Error("Enter your buyer and the price they're paying.");
            const d = await setStage(deal, "assigned", { assigned_buyer: buyerName.trim(), assignment_price: v }, "closer", mode);
            if (deal.contract_price != null)
              await logEvent(deal.id, { kind: "note", agent: "closer", body: `Assigned to ${buyerName.trim()} at ${money(v)}: your fee is ${money(v - deal.contract_price)}. Title prepares the assignment.` });
            setAmountBuyer({ name: "" });
            return d;
          })
        }
      />
    </>
  );

  switch (stageKey(deal.stage, mode)) {
    case "lead":
    case "analyzing": {
      // MAO gate (Agent Re-point Spec): no offer number until Analyst's verdict isn't VERIFY and the user approved it
      const unseen = unseenFor(deal, events, nav.profile);
      const v0 = analystVerdict({ comps: deal.answer?.valuation.renovatedComps.length ?? (deal.answer ? 0 : null), maxOffer: deal.max_offer, spread: deal.answer?.valuation.spread, ifMedium: unseen?.medium });
      const verified = events.some((e) => e.body?.startsWith("Checked in person"));
      // an approval made before the repairs changed no longer counts (engine currentApproval)
      const approval = currentApproval(events);
      const approved = !!approval;
      // the ceiling the user actually approved (the last dollar figure in the approval), even if the buy box changed since
      const approvedTop = (() => {
        const m = [...(approval?.body ?? "").matchAll(/\$([\d,]+)/g)].pop();
        return m ? parseInt(m[1].replace(/,/g, ""), 10) : null;
      })();
      const fair = deal.arv_low != null ? deal.arv_low - (deal.rehab ?? 0) : null;
      const range = mode === "homebuyer" && fair != null ? offerRange(fair, nav.profile.max_budget) : null;
      // a budget under 90% of fair value leaves one number, not a range
      const span = !range ? "" : range.low >= range.high ? `up to ${money(range.high)}` : `${money(range.low)}–${money(range.high)}`;
      const top = approvedTop ?? (range ? range.high : deal.max_offer);
      const note = (body: string, kind: DealEvent["kind"] = "note", agent = "pricer") =>
        run(async () => {
          await logEvent(deal.id, { kind, agent, body });
          reload();
        });
      if (!deal.answer && deal.arv_low == null)
        return box("Valuing it", "Analyst hasn't valued this house yet. It does on its next run, or refresh it from Analyze.");
      if (pending) return box("Getting the county sales", "Analyst has valued this house. The sales behind the number are on their way, in a few seconds.");
      if (v0.verdict === "PASS")
        return box("Pass", `${v0.why}. ${mode !== "homebuyer" && deal.repair_bid == null && (deal.rehab_level ?? "heavy") === "heavy" ? "If it needs less than a full gut, set the repairs you saw under The numbers. Otherwise move on," : "Move on,"} or loosen your ${mode === "homebuyer" ? "budget" : "buy box"}.`, <Btn text={mode === "homebuyer" ? "Pass on it" : "Mark dead"} onPress={() => run(() => setStage(deal, "dead", {}, "auditor", mode))} />);
      if (v0.verdict === "VERIFY" && !verified)
        return box("Verify before you offer", `${v0.why}. ${mode === "homebuyer" ? "See it in person before you put a number on it." : "Analyst won't put an offer number on it until you've seen it."}`, (
          <Btn text="I walked it or have photos" onPress={() => note("Checked in person: the user walked it or has photos")} />
        ));
      if (!approved)
        return box(
          mode === "homebuyer" ? "Approve your offer range" : "Approve your max offer",
          mode === "homebuyer"
            ? range
              ? `Fair value is about ${money(fair)} (fixed-up value minus repairs). Offer ${range.low >= range.high ? span : `between ${money(range.low)} and ${money(range.high)}`}${nav.profile.max_budget ? `, inside your ${money(nav.profile.max_budget)} budget` : ""}.`
              : "Analyst needs a value before it can suggest a range."
            : `${savedMath(deal, nav.profile) || `Max offer ${money(deal.max_offer)} (${money(deal.rehab)} repairs)`}. Approve it and it becomes your ceiling for this house.${unseen && unseen.medium > (deal.max_offer ?? 0) ? ` This is the lowest it gets: repairs are priced as a full gut because nobody has seen it. It could be ${lighterText(unseen)}, so if the owner wants more, see the house before you say no.` : ""}`,
          range || (mode !== "homebuyer" && deal.max_offer) ? (
            <Btn
              text={range ? `Approve ${span}` : `Approve ${money(deal.max_offer)}`}
              onPress={() => note(range ? `Offer range approved: ${money(range.low)}–${money(range.high)}` : `Max offer approved: ${money(deal.max_offer)}`, "offer", "offer")}
            />
          ) : undefined,
          range
            ? { amount: range.low >= range.high ? money(range.high) : span }
            : mode !== "homebuyer" && deal.max_offer
              ? { amount: money(deal.max_offer), bar: <MaxOfferBar arv={deal.arv_low} repairs={deal.rehab} maxOffer={deal.max_offer} heldLabel={heldLabelFor(deal, nav.profile, mode)} /> }
              : undefined,
        );
      return box(
        "Make the seller an offer",
        mode === "homebuyer" ? `You approved offers up to ${money(top)}. What did you offer?` : `Your approved max offer is ${money(top)}. What did you offer?`,
        <>
          {Amount({ placeholder: top ? `Offer, e.g. ${dollars(mode === "homebuyer" && range ? range.low : top)}` : "Offer" })}
          {top != null && (toInt(amount) ?? 0) > top && (
            <Text style={ui.error}>
              {mode === "homebuyer" ? `That's above fair value (${money(top)}).` : `That's above your approved max offer (${money(top)}).`} Tap again to log it anyway.
            </Text>
          )}
          <Btn
            text="I made this offer"
            onPress={() =>
              run(async () => {
                const v = toInt(amount);
                if (!v) throw new Error("Enter the offer amount.");
                if (top != null && v > top && !overOk) {
                  setOverOk(true); // the warning above stays; the next tap logs it
                  return;
                }
                setOverOk(false);
                const d = await setStage(deal, "offer_sent", { offer_price: v }, "offer", mode);
                await addFollowup(deal.id, "Seller", `Follow up with the seller on your ${money(v)} offer`, 2, "envoy");
                // a yes is worth nothing until there is something to sign, and an attorney needs days for the first one
                if (mode !== "homebuyer") await remindPapers(deal.id).catch(() => null);
                if (top != null && v > top) await logEvent(deal.id, { kind: "alert", agent: "auditor", body: `Offer ${money(v)} is above ${mode === "homebuyer" ? "fair value" : "the approved max offer"} (${money(top)})` });
                return d;
              })
            }
          />
        </>,
      );
    }
    case "offer_sent":
      return box("Waiting on the seller", wholesale ? "When the seller signs, enter the contract price. Closer then lays out your wholesale checklist." : "When the seller accepts, enter the price you agreed on. Closer then lays out your closing checklist.", (
        <>
          {Amount({ placeholder: wholesale ? (deal.offer_price ? `Contract price, e.g. ${dollars(deal.offer_price)}` : "Contract price") : deal.offer_price ? `Accepted price, e.g. ${dollars(deal.offer_price)}` : "Accepted price" })}
          <Btn
            text={wholesale ? "Under contract" : "Offer accepted"}
            onPress={() =>
              run(async () => {
                const v = toInt(amount) ?? deal.offer_price;
                if (!v) throw new Error("Enter the price the seller accepted.");
                const d = await setStage(deal, "under_contract", { contract_price: v, ...(wholesale ? { buyer_price: startAsk({ contract: v, maxOffer: deal.max_offer, fee: nav.profile.min_fee || 0 }) } : {}) }, "closer", mode);
                await addClosingChecklist(deal.id, mode, nav.profile.home_state ?? null, deal);
                await logEvent(deal.id, { kind: "note", agent: "closer", body: wholesale ? "Wholesale checklist ready: your title company or attorney handles the contract and the assignment" : "Closing checklist ready: your title company or attorney prepares the purchase agreement" });
                return d;
              })
            }
          />
        </>
      ));
    case "under_contract":
      if (wholesale)
        return box("Get it to your buyers", `Under contract at ${money(deal.contract_price)}. Matchmaker writes the text for your opted-in buyers; you check it and send it. Found a buyer already? Enter them below.`, (
          <>
            {askBox}
            {textBuyers}
            {buyerFound}
          </>
        ));
      return box(
        "Work the closing checklist",
        checklistOpen
          ? `${checklistOpen} step${checklistOpen === 1 ? "" : "s"} left on Closer's checklist, under Follow-ups and on Today. Your title company or attorney prepares the purchase agreement. When they set a closing date, tap Closing scheduled.`
          : title
            ? `When ${title.name} sets a closing date, tap Closing scheduled.`
            : "Add your title company or attorney under People. They prepare the purchase agreement and set the closing date.",
        <>
          {sendToTitle}
          {!followups.some((f) => f.task_key?.startsWith("close:")) && (
            <Btn text="Make Closer's checklist" onPress={() => run(async () => {
                await addClosingChecklist(deal.id, mode, nav.profile.home_state ?? null, deal);
                reload();
              })} />
          )}
          <Btn text="Closing scheduled" onPress={() => run(() => setStage(deal, "at_title", {}, "closer", mode))} />
        </>,
      );
    case "marketing":
      return box("Find your buyer", "Your deal is out to your buyers. When one commits, enter them and their price; title prepares the assignment.", (
        <>
          {buyerFound}
          {askBox}
          {textBuyers}
        </>
      ));
    case "assigned":
      return box("Close at title", `Assigned to ${deal.assigned_buyer ?? "your buyer"}${deal.assignment_price ? ` at ${money(deal.assignment_price)}` : ""}.${up ? ` ${up.label} ${money(up.amount)}.` : ""} When title closes and pays your fee, mark it closed.`, (
        <>
          {sendToTitle}
          {!followups.some((f) => f.task_key?.startsWith("close:")) && (
            <Btn text="Make Closer's checklist" onPress={() => run(async () => {
                await addClosingChecklist(deal.id, mode, nav.profile.home_state ?? null, deal);
                reload();
              })} />
          )}
          <Btn text="Mark closed" onPress={() => run(() => setStage(deal, "closed", {}, "closer", mode))} />
        </>
      ));
    case "at_title":
      return box("Close it", "When title funds and you have the keys, mark it closed.", <Btn text="Mark closed" onPress={() => run(() => setStage(deal, "closed", {}, "closer", mode))} />);
    case "closed":
      return box(
        "Closed",
        `Closed ${deal.closed_at ? shortDate(deal.closed_at) : ""}.${up ? (wholesale && deal.assignment_price != null ? ` Your assignment fee: ${money(up.amount)}, from your two contract prices. If title wired something else, correct the buyer's price under The numbers.` : ` ${up.label} ${money(up.amount)} (projected, not cash collected).`) : ""}`,
        <OutcomeForm deal={deal} mode={mode} />,
      );
    default:
      return box("Dead", "This deal is off.", <Btn text="Reopen" onPress={() => run(() => setStage(deal, "analyzing", {}, "auditor", mode))} />);
  }
}

function Numbers({ deal, mode, events, onDeal, pending }: { deal: DealRow; mode: Mode; events: DealEvent[]; onDeal: (d: DealRow) => void; pending?: boolean }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState({ offer: "", contract: "", buyer: "" });
  const a = deal.answer;
  const nav = useNav();
  const up = upside(deal, mode, nav.profile.buyer_percent_of_arv);
  const wholesale = mode === "wholesaler";
  const heldLabel = heldLabelFor(deal, nav.profile, mode);
  // on wide screens the bar sits in the hero while the max offer waits for approval, so it isn't drawn twice
  const gateVerdict = analystVerdict({ comps: a?.valuation.renovatedComps.length ?? (a ? 0 : null), maxOffer: deal.max_offer, spread: a?.valuation.spread }).verdict;
  const barInHero =
    (deal.stage === "lead" || deal.stage === "analyzing") &&
    !currentApproval(events) &&
    gateVerdict !== "PASS" &&
    (gateVerdict !== "VERIFY" || events.some((e) => e.body?.startsWith("Checked in person")));

  return (
    <Section title="The numbers" agent="ANALYST">
      <Text style={ui.big}>
        {money(deal.arv_low)} – {money(deal.arv_high)}
      </Text>
      <Text style={ui.note}>{a ? `Fixed-up value from ${a.valuation.renovatedComps.length} renovated county sales in ${deal.zip}, last 12 months:` : pending ? "Getting the county sales behind this value…" : "Fixed-up value from county sales. The sales behind it show up here once Analyst re-checks this house."}</Text>
      {(a?.valuation.renovatedComps ?? []).slice(0, 4).map((c) => (
        <Text key={c.address + c.saleDate} style={{ color: C.ink, fontSize: 12, opacity: 0.85 }}>
          {c.address} · {money(c.price)}{c.sqft ? ` · ${c.sqft.toLocaleString("en-US")} sq ft` : ""} · sold {niceDate(c.saleDate)}
        </Text>
      ))}
      <View style={ui.divider}>
        <Line k={mode === "homebuyer" ? "Offer up to" : "Max offer"} v={money(deal.max_offer)} strong />
        {!!savedMath(deal, nav.profile) && <Text style={ui.note}>{savedMath(deal, nav.profile)}</Text>}
        {mode !== "homebuyer" && !barInHero && (
          <View style={{ marginVertical: 8 }}>
            <MaxOfferBar arv={deal.arv_low} repairs={deal.rehab} maxOffer={deal.max_offer} heldLabel={heldLabel} />
          </View>
        )}
        {mode !== "homebuyer" && !!a?.investor && (
          <View style={{ marginVertical: 8 }}>
            <InvestorLine investor={a.investor} />
          </View>
        )}
        <Line k={deal.repair_bid != null ? "Repairs (your contractor's bid)" : `Repairs (${levelLabel((deal.rehab_level ?? "heavy") as RepairLevel, mode).toLowerCase()})`} v={money(deal.rehab)} />
        {a?.offer.rehabMath && deal.repair_bid == null && a.offer.rehab === deal.rehab && <Text style={ui.note}>{a.offer.rehabMath}</Text>}
        <Condition deal={deal} events={events} onDeal={onDeal} />
        <RepairTrack estimate={deal.rehab} />
      </View>
      {!!a && (deal.stage === "lead" || deal.stage === "analyzing" || deal.stage === "offer_sent") && (
        <View style={ui.divider}>
          <WhyNumber answer={a} saved={deal} />
        </View>
      )}
      <ShareNumbers deal={deal} verdict={gateVerdict} comps={a?.valuation.renovatedComps.length} />
      <View style={ui.divider}>
        <Line k="Your offer" v={money(deal.offer_price)} />
        <Line k={wholesale ? "Contract price" : "Accepted price"} v={money(deal.contract_price)} />
        {wholesale && <Line k="Buyer's price" v={money(deal.assignment_price)} />}
        {up && <Line k={up.label} v={money(up.amount)} strong />}
        {mode === "investor" && up && (
          <Text style={ui.note}>How far under your max offer this price is. Your MAO % already leaves room for profit and costs; this is extra, not cash collected.</Text>
        )}
      </View>
      {edit ? (
        <View style={{ gap: 8 }}>
          <TextInput accessibilityLabel={`Your offer (${deal.offer_price ?? "—"})`} style={ui.input} keyboardType="number-pad" placeholder={`Your offer (${deal.offer_price ?? "—"})`} placeholderTextColor={C.muted} value={v.offer} onChangeText={(t) => setV({ ...v, offer: t })} />
          <TextInput accessibilityLabel={`${wholesale ? "Contract" : "Accepted"} price (${deal.contract_price ?? "—"})`} style={ui.input} keyboardType="number-pad" placeholder={`${wholesale ? "Contract" : "Accepted"} price (${deal.contract_price ?? "—"})`} placeholderTextColor={C.muted} value={v.contract} onChangeText={(t) => setV({ ...v, contract: t })} />
          {wholesale && (
            <TextInput accessibilityLabel={`Buyer's price (${deal.assignment_price ?? "—"})`} style={ui.input} keyboardType="number-pad" placeholder={`Buyer's price (${deal.assignment_price ?? "—"})`} placeholderTextColor={C.muted} value={v.buyer} onChangeText={(t) => setV({ ...v, buyer: t })} />
          )}
          <Pressable accessibilityRole="button"
            style={ui.button}
            onPress={async () => {
              const patch: Partial<DealRow> = {};
              if (toInt(v.offer)) patch.offer_price = toInt(v.offer);
              if (toInt(v.contract)) patch.contract_price = toInt(v.contract);
              if (toInt(v.buyer)) patch.assignment_price = toInt(v.buyer);
              if (Object.keys(patch).length) onDeal(await updateDeal(deal.id, patch));
              setEdit(false);
              setV({ offer: "", contract: "", buyer: "" });
            }}
          >
            <Text style={ui.buttonText}>Save</Text>
          </Pressable>
        </View>
      ) : (
        <Pressable accessibilityRole="button" onPress={() => setEdit(true)}>
          <Text style={[ui.note, { color: C.gold }]}>Edit prices</Text>
        </Pressable>
      )}
    </Section>
  );
}

/** What the max offer would be with lighter repairs, while nobody has seen the house (engine unseen.ts). Null once they have. */
function unseenFor(deal: DealRow, events: DealEvent[], profile: BuyBoxProfile) {
  if (conditionSeen({ photoCount: deal.photo_paths?.length ?? 0 }, events).seen) return null;
  return unseenRead({ arvLow: deal.arv_low, rehab: deal.rehab, level: deal.rehab_level, bid: deal.repair_bid, sqft: deal.sqft, yearBuilt: deal.year_built }, profile);
}

/**
 * Repairs by condition: light / medium / full gut, set once the house has been seen (photos on the deal, or the
 * walkthrough check). Full gut until then. A change reprices repairs and the max offer from the same value, and the
 * max offer has to be approved again (engine rehabCondition.ts).
 */
function Condition({ deal, events, onDeal }: { deal: DealRow; events: DealEvent[]; onDeal: (d: DealRow) => void }) {
  const nav = useNav();
  const [busy, setBusy] = useState(false);
  const [bid, setBid] = useState("");
  const current = (deal.rehab_level ?? "heavy") as RepairLevel;
  const seen = conditionSeen({ photoCount: deal.photo_paths?.length ?? 0 }, events);
  if (deal.stage === "closed" || deal.stage === "dead") return null;
  async function pick(level: RepairLevel) {
    if ((level === current && deal.repair_bid == null) || busy) return;
    const ok = allowedLevel(level, seen.seen);
    if (ok.held) return nav.toast(ok.why);
    const r = repriceForLevel(
      { address: deal.address, zip: deal.zip, sqft: deal.sqft, yearBuilt: deal.year_built ?? deal.answer?.subject.yearBuilt ?? null, arvLow: deal.arv_low, arvHigh: deal.arv_high, comps: deal.answer?.valuation.renovatedComps.length ?? 0 },
      nav.profile,
      level,
    );
    if (!r) return nav.toast("Analyst needs this house's size and value before repairs can change.");
    setBusy(true);
    try {
      const d = await updateDeal(deal.id, { rehab_level: level, rehab: r.rehab, max_offer: r.maxOffer, buyer_price: deal.contract_price != null ? startAsk({ contract: deal.contract_price, maxOffer: r.maxOffer, fee: r.fee }) : r.maxOffer + r.fee, ...("repair_bid" in deal ? { repair_bid: null } : {}) });
      await logEvent(deal.id, { kind: "note", agent: "pricer", body: repairsLine(level, seen.how || "full gut until seen", r.rehab, r.maxOffer) });
      onDeal(d);
    } catch {
      nav.toast("Couldn't change repairs. Try again.");
    } finally {
      setBusy(false);
    }
  }
  async function saveBid() {
    const v = toInt(bid);
    if (busy) return;
    if (v == null) return nav.toast("Type what the contractor said it would cost.");
    const r = repriceForBid({ arvLow: deal.arv_low }, nav.profile, v);
    if (!r) return nav.toast("Analyst needs this house's value before repairs can change.");
    // the level is no longer the unseen full gut, so lists that don't load the bid stop saying "See it first"
    setBusy(true);
    try {
      const d = await updateDeal(deal.id, { repair_bid: v, rehab_level: "medium", rehab: r.rehab, max_offer: r.maxOffer, buyer_price: deal.contract_price != null ? startAsk({ contract: deal.contract_price, maxOffer: r.maxOffer, fee: r.fee }) : r.maxOffer + r.fee });
      await logEvent(deal.id, { kind: "note", agent: "pricer", body: bidLine(v, r.maxOffer) });
      setBid("");
      onDeal(d);
    } catch {
      nav.toast("Couldn't save the bid. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 4, marginTop: 4 }}>
      <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
        {(["light", "medium", "heavy"] as const).map((l) => (
          <Pressable key={l} onPress={() => pick(l)} style={[ui.chip, current === l && deal.repair_bid == null && { backgroundColor: C.fill }, !seen.seen && l !== "heavy" && { opacity: 0.5 }]} accessibilityRole="button" accessibilityState={{ selected: current === l && deal.repair_bid == null }}>
            <Text style={[ui.chipText, current === l && deal.repair_bid == null && { color: C.onFill }]}>{levelLabel(l, nav.profile.mode)}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={ui.note}>
        {seen.seen
          ? `Set repairs from what you saw (${seen.how}). Changing them reprices the max offer, and you approve it again.`
          : "Priced as a full gut until you add photos or walk it. Then set light or medium here."}
      </Text>
      {"repair_bid" in deal && (
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 4 }}>
          <TextInput accessibilityLabel="Your contractor's bid" style={[ui.input, { flexGrow: 1, flexBasis: 180 }]} keyboardType="number-pad" placeholder={deal.repair_bid != null ? `Contractor's bid: ${money(deal.repair_bid)}` : "Got a contractor's bid? Type it"} placeholderTextColor={C.muted} value={bid} onChangeText={setBid} />
          <Pressable accessibilityRole="button" style={[ui.ghost, ui.small, (busy || !bid.trim()) && { opacity: 0.5 }]} disabled={busy || !bid.trim()} onPress={saveBid}>
            <Text style={ui.ghostText}>Use this bid</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

/** Your track record on repairs (3+ closed deals), shown as its own line; the max offer above doesn't change. */
function RepairTrack({ estimate }: { estimate: number | null }) {
  const [outcomes, setOutcomes] = useState<Outcome[] | null>(null);
  useEffect(() => {
    trackRecord().then(setOutcomes).catch(() => setOutcomes([]));
  }, []);
  if (!estimate || !outcomes) return null;
  const line = calibratedRehab(estimate, calibrationFrom(outcomes)).line;
  return line ? <Text style={[ui.note, { color: C.ink }]}>{line}.</Text> : null;
}

/** One row of choices, one tap each; tapping the picked one clears it. */
function Choices<T extends string>({ options, label, value, onPick }: { options: readonly T[]; label: (o: T) => string; value: T | null; onPick: (o: T | null) => void }) {
  return (
    <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
      {options.map((o) => (
        <Pressable key={o} onPress={() => onPick(value === o ? null : o)} style={[ui.chip, value === o && ui.chipOn]} accessibilityRole="button" accessibilityState={{ selected: value === o }}>
          <Text style={[ui.chipText, value === o && ui.chipOnText]}>{label(o)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const LEVELS = ["light", "medium", "heavy"] as const;

/** An offer that went nowhere, or a deal that fell through: why, in one tap. Saving it also marks the deal dead. */
function DealEnded({ deal, mode, onDeal, reload }: { deal: DealRow; mode: Mode; onDeal: (d: DealRow) => void; reload: () => void }) {
  const nav = useNav();
  const ended = endedAs(deal)!;
  const dead = deal.stage === "dead";
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<CloseoutReason | null>(null);
  const [condition, setCondition] = useState<RepairLevel | null>(null);
  const [price, setPrice] = useState("");
  const [recorded, setRecorded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!dead) return;
    let on = true;
    getCloseout(deal.id, ended)
      .then((c) => {
        if (!on || !c) return;
        setRecorded(true);
        setReason(c.reason);
        setCondition(c.condition);
        setPrice(c.seller_price ? String(c.seller_price) : "");
      })
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [deal.id, dead, ended]);
  async function save() {
    if (!reason) return;
    const wanted = price.trim() ? typedDollars(price) : null;
    if (price.trim() && !wanted) return setErr("Enter their price as a number, or leave it blank.");
    setBusy(true);
    setErr(null);
    try {
      await saveCloseout(deal.id, { reason, condition, sellerPrice: wanted });
      const d = await getDealRow(deal.id);
      if (d) onDeal(d);
      setRecorded(true);
      setOpen(false);
      nav.touch();
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }
  if (!open)
    return (
      <Pressable style={[ui.ghost, { marginTop: 6, alignSelf: "flex-start" }]} onPress={() => setOpen(true)} accessibilityRole="button">
        <Text style={ui.ghostText}>{dead ? (recorded && reason ? `Why: ${REASON_LABEL[reason]}. Change` : "Why did it end?") : "It didn't work out"}</Text>
      </Pressable>
    );
  return (
    <View style={{ gap: 8, marginTop: 6 }}>
      <Text style={ui.note}>What happened?</Text>
      <Choices options={closeoutReasons(ended, mode)} label={(r) => REASON_LABEL[r]} value={reason} onPick={setReason} />
      {reason && (
        <>
          <Text style={ui.note}>What price did they want? (skip if you don't know)</Text>
          <TextInput accessibilityLabel="What price did they want?" style={[ui.input, nav.wide && { maxWidth: 380 }]} value={price} onChangeText={setPrice} keyboardType="number-pad" placeholder="e.g. 85000" placeholderTextColor={C.muted} />
          <Text style={ui.note}>What shape was the house in? (skip if you didn't see it)</Text>
          <Choices options={LEVELS} label={(l) => levelLabel(l, mode)} value={condition} onPick={setCondition} />
        </>
      )}
      <Pressable style={[ui.button, nav.wide && { alignSelf: "flex-start", minWidth: 260 }, (busy || !reason) && { opacity: 0.6 }]} onPress={save} disabled={busy || !reason} accessibilityRole="button">
        {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>{dead ? "Save" : mode === "homebuyer" ? "Save and pass on it" : "Save and mark it dead"}</Text>}
      </Pressable>
      {err && <Text style={ui.error}>{err}</Text>}
    </View>
  );
}

/** After closing: record what really happened, so the brain learns this desk's real repairs and resale values. */
function OutcomeForm({ deal, mode }: { deal: DealRow; mode: Mode }) {
  const nav = useNav();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ paid: deal.contract_price ? String(deal.contract_price) : "", rehab: "", resale: "", closedOn: (deal.closed_at ?? new Date().toISOString()).slice(0, 10) });
  const [condition, setCondition] = useState<RepairLevel | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    getCloseout(deal.id, "closed")
      .then((c) => {
        if (!on || !c) return;
        setCondition(c.condition);
        setF((x) => ({ ...x, paid: x.paid || (c.paid != null ? String(c.paid) : ""), rehab: c.repairs != null ? String(c.repairs) : "", resale: c.resale != null ? String(c.resale) : "" }));
      })
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [deal.id]);
  async function save() {
    const v = { paid: typedDollars(f.paid), repairs: typedDollars(f.rehab), resale: typedDollars(f.resale) };
    if ((f.paid.trim() && !v.paid) || (f.rehab.trim() && v.repairs == null) || (f.resale.trim() && !v.resale)) return setMsg("Enter amounts as numbers, or leave them blank.");
    setBusy(true);
    setMsg(null);
    try {
      await saveCloseout(deal.id, { ...v, condition, closedOn: f.closedOn });
      setMsg(v.repairs != null || v.resale ? "Saved. Thanks." : mode === "homebuyer" ? "Saved. Add repairs when you know them." : "Saved. Add repairs or the sale price when you know them.");
      nav.touch();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Couldn't save. Try again.");
    } finally {
      setBusy(false);
    }
  }
  if (!open)
    return (
      <Pressable style={[ui.ghost, { marginTop: 6 }]} onPress={() => setOpen(true)} accessibilityRole="button">
        <Text style={ui.ghostText}>What really happened?</Text>
      </Pressable>
    );
  const field = (label: string, key: "paid" | "rehab" | "resale", hint: string) => (
    <View style={{ gap: 4 }}>
      <Text style={ui.note}>{label}</Text>
      <TextInput accessibilityLabel={label} style={ui.input} value={f[key]} onChangeText={(t) => setF({ ...f, [key]: t })} keyboardType="number-pad" placeholder={hint} placeholderTextColor={C.muted} />
    </View>
  );
  const empty = !f.rehab.trim() && !f.resale.trim() && !f.paid.trim() && !condition;
  return (
    <View style={{ gap: 8, marginTop: 6 }}>
      <Text style={ui.note}>{mode === "wholesaler" ? "What shape was the house in when you signed it?" : "What shape was the house in when you bought it?"}</Text>
      <Choices options={LEVELS} label={(l) => levelLabel(l, mode)} value={condition} onPick={setCondition} />
      {field(mode === "wholesaler" ? "What did your buyer spend on repairs? (skip if you don't know)" : "What did the repairs really cost?", "rehab", deal.rehab ? `we estimated ${money(deal.rehab)}` : "e.g. 38000")}
      {mode !== "homebuyer" && field(mode === "wholesaler" ? "What did your buyer resell it for? (skip if you don't know)" : "What did it sell for? (skip if not sold yet)", "resale", deal.arv_low ? `we estimated ${money(deal.arv_low)}` : "e.g. 185000")}
      {!deal.contract_price && field("What did you pay?", "paid", "e.g. 62000")}
      <Pressable style={[ui.button, (busy || empty) && { opacity: 0.6 }]} onPress={save} disabled={busy || empty} accessibilityRole="button">
        {busy ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>Save</Text>}
      </Pressable>
      {msg && <Text style={ui.note}>{msg}</Text>}
    </View>
  );
}

function Line({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  const wide = useNav().wide;
  return (
    <View style={[ui.between, { paddingVertical: wide ? 7 : 6 }]}>
      <Text style={{ color: strong ? C.ink : C.muted, fontWeight: strong ? "800" : "500", fontSize: 15 }}>{k}</Text>
      <Text style={{ color: strong ? C.hot : C.ink, fontWeight: strong ? "800" : "600", fontSize: strong ? 20 : 15, letterSpacing: strong ? -0.4 : 0 }}>{v}</Text>
    </View>
  );
}

function Followups({ deal, items, reload }: { deal: DealRow; items: DealEvent[]; reload: () => void }) {
  const [note, setNote] = useState("");
  return (
    <Section title="Follow-ups" agent="ENVOY">
      {items.length === 0 && <Text style={ui.note}>None scheduled. Closer adds your closing checklist here when an offer is accepted.</Text>}
      {items.map((f) => (
        <View key={f.id} style={[ui.between, ui.divider]}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.ink, fontWeight: "600" }}>{f.body}</Text>
            <Text style={[ui.note, new Date(f.due_at!) < new Date() && { color: C.red }]}>Due {shortDate(f.due_at!)}</Text>
          </View>
          <Pressable accessibilityRole="button"
            style={[ui.ghost, ui.small]}
            onPress={async () => {
              await completeFollowup(f.id);
              reload();
            }}
          >
            <Text style={ui.ghostText}>Done</Text>
          </Pressable>
        </View>
      ))}
      <View style={[ui.divider, { gap: 8 }]}>
        <TextInput accessibilityLabel="Add a follow-up" style={ui.input} placeholder="Add a follow-up (e.g. call the seller)" placeholderTextColor={C.muted} value={note} onChangeText={setNote} />
        <View style={ui.row}>
          {[1, 3, 7].map((d) => (
            <Pressable accessibilityRole="button"
              key={d}
              style={[ui.chip, { flex: 1, alignItems: "center" }]}
              onPress={async () => {
                if (!note.trim()) return;
                await addFollowup(deal.id, null, note.trim(), d, "envoy");
                setNote("");
                reload();
              }}
            >
              <Text style={ui.chipText}>{d === 1 ? "Tomorrow" : `In ${d} days`}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </Section>
  );
}

const ROLES: Party["role"][] = ["seller", "title", "attorney", "lender", "agent", "other"];

/** Everyone on the deal. Call, text or email from here (LOGGER records it); send paperwork in one tap (CLOSER). */
function Parties({ deal, parties, events, reload }: { deal: DealRow; parties: Party[]; events: DealEvent[]; reload: () => void }) {
  const nav = useNav();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<{ role: Party["role"]; name: string; phone: string; email: string }>({ role: "seller", name: "", phone: "", email: "" });
  const [err, setErr] = useState<string | null>(null);

  const call = async (p: Party) => {
    // a number found through owner research needs a clear Do Not Call check first
    const gate = await callCheck(p.phone, events);
    if (!gate.ok) return nav.toast(`${gate.why}. Check this number on the Do Not Call registry first (REACH THE OWNER → FIND THE OWNER).`);
    const o = await nav.compose({ channel: "call", toName: p.name, toAddress: p.phone!, body: "", dealId: deal.id, agent: "logger" });
    if (o.note) nav.toast(o.note);
    if (!o.ok || o.status === "copied") return;
    if (o.status === "logged") return reload();
    await logEvent(deal.id, { kind: "call", agent: "logger", party: p.name, body: o.status === "queued" ? `Call to ${p.name} (${p.role}) sent to your phone` : `Called ${p.name} (${p.role})` });
    reload();
  };
  const sendDocs = async (p: Party) => {
    const body = paperwork(deal, p.role, p.name);
    const o = await nav.compose({
      channel: p.email ? "email" : "text",
      toName: p.name,
      toAddress: (p.email ?? p.phone)!,
      subject: `${fullAddress(deal.address, deal.zip)}: documents`,
      body,
      dealId: deal.id,
      agent: "closer",
    });
    if (o.note) nav.toast(o.note);
    if (!o.ok) return;
    await logEvent(deal.id, { kind: p.email ? "email" : "text", agent: "closer", party: p.name, body: `Paperwork sent to ${p.name} (${p.role})` });
    reload();
  };

  return (
    <Section title="People on this deal" agent="LOGGER">
      {parties.length === 0 && <Text style={ui.note}>Add the seller, your title company or attorney, and your lender. Calls, texts and emails are logged automatically.</Text>}
      {parties.map((p) => (
        <View key={p.id} style={[ui.divider, { gap: 6 }]}>
          <View style={ui.between}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: C.ink, fontWeight: "700" }}>{p.name}</Text>
              <Text style={ui.note}>{p.role.toUpperCase()}{p.phone ? ` · ${nicePhone(p.phone)}` : ""}{p.email ? ` · ${p.email}` : ""}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${p.name}`}
              onPress={async () => {
                await removeParty(p.id);
                reload();
              }}
              hitSlop={8}
            >
              <Feather name="x" size={16} color={C.muted} />
            </Pressable>
          </View>
          <View style={ui.row}>
            {p.phone && (
              <Pressable accessibilityRole="button" style={[ui.chip, { flex: 1, alignItems: "center" }]} onPress={() => call(p)}>
                <Text style={ui.chipText}>Call</Text>
              </Pressable>
            )}
            {p.phone && (
              <Pressable accessibilityRole="button"
                style={[ui.chip, { flex: 1, alignItems: "center" }]}
                onPress={async () => {
                  const known = await callCheck(p.phone, events);
                  if (known.found || !known.ok) return nav.toast(!known.found ? `${known.why}.` : "A number you found isn't consent to text. Call first, and text only if they say it's OK.");
                  const o = await nav.compose({ channel: "text", toName: p.name, toAddress: p.phone!, body: "", dealId: deal.id, agent: "logger" });
                  if (o.note) nav.toast(o.note);
                  if (!o.ok || o.status === "copied") return;
                  await logEvent(deal.id, { kind: "text", agent: "logger", party: p.name, body: `Texted ${p.name}` });
                  reload();
                }}
              >
                <Text style={ui.chipText}>Text</Text>
              </Pressable>
            )}
            {(p.email || p.phone) && (
              <Pressable accessibilityRole="button" style={[ui.chip, ui.chipOn, { flex: 2, alignItems: "center" }]} onPress={() => sendDocs(p)}>
                <Text style={[ui.chipText, ui.chipOnText]}>Send paperwork</Text>
              </Pressable>
            )}
          </View>
        </View>
      ))}
      {open ? (
        <View style={[ui.divider, { gap: 8 }]}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {ROLES.map((r) => (
              <Pressable accessibilityRole="button" key={r} style={[ui.chip, f.role === r && ui.chipOn]} onPress={() => setF({ ...f, role: r })}>
                <Text style={[ui.chipText, f.role === r && ui.chipOnText]}>{r}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput accessibilityLabel="Name or company" style={ui.input} placeholder="Name or company" placeholderTextColor={C.muted} value={f.name} onChangeText={(t) => setF({ ...f, name: t })} />
          <TextInput accessibilityLabel="Phone" style={ui.input} placeholder="Phone" placeholderTextColor={C.muted} keyboardType="phone-pad" value={f.phone} onChangeText={(t) => setF({ ...f, phone: t })} />
          <TextInput accessibilityLabel="Email" style={ui.input} placeholder="Email" placeholderTextColor={C.muted} keyboardType="email-address" autoCapitalize="none" value={f.email} onChangeText={(t) => setF({ ...f, email: t })} />
          {err && <Text style={ui.error}>{err}</Text>}
          <Pressable accessibilityRole="button"
            style={ui.button}
            onPress={async () => {
              setErr(null);
              if (!f.name.trim()) return setErr("Add a name.");
              try {
                await addParty(deal.id, { role: f.role, name: f.name.trim(), phone: f.phone.trim() || null, email: f.email.trim() || null });
                setF({ role: "seller", name: "", phone: "", email: "" });
                setOpen(false);
                reload();
              } catch (e) {
                setErr(e instanceof Error ? e.message : "Couldn't save.");
              }
            }}
          >
            <Text style={ui.buttonText}>Add</Text>
          </Pressable>
        </View>
      ) : (
        <Pressable accessibilityRole="button" style={[ui.ghost, ui.small, { marginTop: 6 }]} onPress={() => setOpen(true)}>
          <Text style={ui.ghostText}>Add a person</Text>
        </Pressable>
      )}
    </Section>
  );
}

/** The deal's log: every call, text, email, document and stage change, and which agent did it. */
function Activity({ deal, events, reload }: { deal: DealRow; events: DealEvent[]; reload: () => void }) {
  const nav = useNav();
  const [kind, setKind] = useState<"call" | "text" | "note">("call");
  const [text, setText] = useState("");
  return (
    <Section title="Activity log" agent="AUDITOR">
      <View style={{ gap: 8 }}>
        <View style={ui.row}>
          {(["call", "text", "note"] as const).map((k) => (
            <Pressable accessibilityRole="button" key={k} style={[ui.chip, kind === k && ui.chipOn, { flex: 1, alignItems: "center" }]} onPress={() => setKind(k)}>
              <Text style={[ui.chipText, kind === k && ui.chipOnText]}>{k === "call" ? "Log a call" : k === "text" ? "Log a text" : "Note"}</Text>
            </Pressable>
          ))}
        </View>
        <TextInput accessibilityLabel={kind === "call" ? "Who, and what was said?" : kind === "text" ? "Who, and what was said?" : "Anything worth remembering"}
          style={ui.input}
          placeholder={kind === "call" ? "Who, and what was said?" : kind === "text" ? "Who, and what was said?" : "Anything worth remembering"}
          placeholderTextColor={C.muted}
          value={text}
          onChangeText={setText}
          multiline
        />
        <Pressable accessibilityRole="button"
          style={[ui.ghost, ui.small]}
          onPress={async () => {
            if (!text.trim()) return;
            await logEvent(deal.id, { kind, agent: "logger", body: text.trim() });
            setText("");
            reload();
          }}
        >
          <Text style={ui.ghostText}>Save to log</Text>
        </Pressable>
      </View>
      {events.map((e) => (
        <View key={e.id} style={ui.divider}>
          <View style={ui.between}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              {e.agent && e.agent in AGENT ? <AgentTag agent={e.agent as AgentKey} size={24} /> : <Text style={{ color: C.ink, fontSize: 13, fontWeight: "700" }}>You</Text>}
              <Text style={{ color: C.muted, fontSize: 12 }}>{e.kind}</Text>
            </View>
            <Text style={ui.note}>{ago(e.created_at)}</Text>
          </View>
          <Text style={{ color: C.ink }}>{inWords(nav.app, e.body ?? "")}</Text>
        </View>
      ))}
    </Section>
  );
}

/**
 * Share these numbers (Dec 23): the deal's max offer, value and repairs as a picture to post or send.
 * Engine shareCard decides whether a deal gets one (GO deals whose figures add up) and what's on it:
 * never the address, the owner or a price offered. Not in the sample desk: its numbers are made up.
 */
function ShareNumbers({ deal, verdict, comps }: { deal: DealRow; verdict: "GO" | "VERIFY" | "PASS"; comps: number | undefined }) {
  const nav = useNav();
  const [busy, setBusy] = useState(false);
  if (!nav.app.tools.share || nav.sample) return null;
  const card = shareCard(deal, { verdict, comps });
  if (!card) return null;
  return (
    <View style={[ui.divider, { gap: 8 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy }}
        disabled={busy}
        style={[ui.ghost, busy && { opacity: 0.6 }]}
        onPress={async () => {
          setBusy(true);
          try {
            const r = await shareDealCard(card);
            if (r === "saved") nav.toast("Card saved. The caption is copied.");
          } catch (e) {
            nav.toast((e as Error)?.message || "Couldn't make the card.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <Text style={ui.ghostText}>Share these numbers</Text>
      </Pressable>
      <Text style={ui.note}>A card with the max offer, the fixed-up value and the repairs. No address, no owner, no price you offered.</Text>
    </View>
  );
}
