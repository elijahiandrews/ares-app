import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { sameCalendarMonth } from "@ares/engine";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { ago, listDeals, modeOf, money, offerShown, stagesFor, stageKey, stageLabel, upside, upsideLabel, upsideShort, type DealRow, type Mode } from "../data";
import Table, { Cell } from "./web/Table";
import PipelineBoard from "./web/PipelineBoard";
import ExportButton from "./ExportButton";
import { exportDealsCsv } from "../exportCsv";
import { nextStepText } from "@ares/engine/src/nextStep";

/** Every deal, filtered by stage. Tap one to work it. */
export default function Deals() {
  const nav = useNav();
  const mode = modeOf(nav.profile);
  const pct = nav.profile.buyer_percent_of_arv;
  /** Investor: projected profit. Wholesaler: assignment fee. Homebuyer: under or over fair value. */
  const upsideText = (d: DealRow) => upsideShort(d, mode, pct);
  const stages = stagesFor(mode);
  const [deals, setDeals] = useState<DealRow[] | null>(null);
  const [filter, setFilter] = useState<string>("active");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listDeals()
      .then(setDeals)
      .catch((e) => setError(e.message));
  }, [nav.version]);

  const shown = (deals ?? []).filter((d) =>
    filter === "active" ? d.stage !== "closed" && d.stage !== "dead" : filter === "all" ? true : stageKey(d.stage, mode) === filter,
  );
  const filters = [{ key: "active", label: "Active" }, ...stages.map((s) => ({ key: s.key, label: s.label })), { key: "dead", label: "Dead" }, { key: "all", label: "All" }];

  const inMotion = (deals ?? []).filter((d) => d.stage !== "closed" && d.stage !== "dead").length;
  const underContract = (deals ?? []).filter((d) => ["under_contract", "marketing", "assigned", "at_title"].includes(d.stage)).length;
  const closedMonth = (deals ?? []).filter((d) => d.stage === "closed" && sameCalendarMonth(d.closed_at ?? d.updated_at, new Date())).length;

  const chips = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
      {filters.map((f) => {
        const n = (deals ?? []).filter((d) => (f.key === "active" ? d.stage !== "closed" && d.stage !== "dead" : f.key === "all" ? true : stageKey(d.stage, mode) === f.key)).length;
        return (
          <Pressable accessibilityRole="button" key={f.key} onPress={() => setFilter(f.key)} style={[ui.chip, filter === f.key && ui.chipOn]}>
            <Text style={[ui.chipText, filter === f.key && ui.chipOnText]}>
              {f.label} {n.toLocaleString("en-US")}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
  const [rows, setRows] = useState(8);
  const [phoneRows, setPhoneRows] = useState(30); // a pipeline can hold thousands: phones draw it a page at a time
  const home = nav.app.mode === "homebuyer"; // the homebuyer version calls these homes (engine appMode.ts)

  return (
    <View style={{ gap: 14 }}>
      {nav.wide && deals ? (
        // the pipeline in one sentence, from the desk's own deals (redesign, Dec 22)
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: 20, marginBottom: 6 }}>
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 520, minWidth: 0, gap: 10 }}>
            <Text style={{ color: C.gold, fontSize: 13, fontWeight: "600" }}>{home ? "My homes" : "Deals"}</Text>
            <Text accessibilityRole="header" style={{ color: C.ink, fontSize: 56, lineHeight: 58, fontWeight: "800", letterSpacing: -2 }}>
              {home ? (inMotion === 0 ? "No homes yet." : `You're weighing up ${inMotion.toLocaleString("en-US")} ${inMotion === 1 ? "home" : "homes"}.`) : inMotion === 0 ? "No deals in motion yet." : `${inMotion.toLocaleString("en-US")} ${inMotion === 1 ? "deal" : "deals"} in motion.`}
            </Text>
            <Text style={{ color: C.muted, fontSize: 18, lineHeight: 26 }}>
              {home ? `${underContract} accepted ${underContract === 1 ? "offer" : "offers"}.` : `${underContract} under contract. ${closedMonth} closed this month.`}
            </Text>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
            {nav.app.tools.csv && <ExportButton what="deals" run={exportDealsCsv} />}
            <Pressable accessibilityRole="button" style={ui.button} onPress={() => nav.go({ tab: "search" })}>
              <Text style={ui.buttonText}>{home ? "Check a home" : "Analyze an address"}</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <>
          <Text accessibilityRole="header" style={ui.h1}>{home ? "My homes" : "Deals"}</Text>
          {nav.app.tools.csv && <ExportButton what="deals" run={exportDealsCsv} />}
        </>
      )}
      {!nav.wide && chips}

      {error && <Text style={ui.error}>{error}</Text>}
      {deals === null && !error && <ActivityIndicator color={C.gold} />}
      {deals && shown.length === 0 && (
        <View style={ui.card}>
          <Text style={ui.body}>{home ? "No homes here yet." : "No deals here yet."}</Text>
          <Text style={ui.note}>{home ? "Check a home and tap Save this home. It lands here and moves through each step to closed." : "Every house you analyze lands here, and so does every lead Scout finds that fits your buy box."}</Text>
          <Pressable accessibilityRole="button" style={[ui.button, { marginTop: 8 }]} onPress={() => nav.go({ tab: "search" })}>
            <Text style={ui.buttonText}>{home ? "Check a home" : "Analyze an address"}</Text>
          </Pressable>
        </View>
      )}

      {nav.wide && deals && deals.length > 0 && (
        <View style={{ gap: 24 }}>
          <PipelineBoard deals={deals} />
          {chips}
        </View>
      )}

      {nav.wide && deals && shown.length > 0 && (
        <Table
          rows={shown}
          limit={rows}
          rowKey={(d) => d.id}
          onRow={(d) => nav.go({ tab: "deals", dealId: d.id })}
          initialSort={{ key: "updated", dir: -1 }}
          columns={[
            { key: "address", label: "Address", flex: 2, sort: (d) => d.address, render: (d) => <Cell strong>{d.address}</Cell> },
            { key: "stage", label: "Stage", flex: 1.4, sort: (d) => stages.findIndex((s) => s.key === stageKey(d.stage, mode)), render: (d) => (
              <View style={{ alignSelf: "flex-start", paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, backgroundColor: C.sunk, borderWidth: 1, borderColor: C.line }}>
                <Text style={{ color: d.stage === "dead" ? C.red : C.ink, fontSize: 11, fontWeight: "700", letterSpacing: 0.6 }}>{stageLabel(d.stage, mode).toUpperCase()}</Text>
              </View>
            ) },
            { key: "worth", label: "Worth fixed up", flex: 1.6, sort: (d) => d.arv_low, render: (d) => <Cell>{money(d.arv_low)}–{money(d.arv_high)}</Cell> },
            { key: "max", label: home ? "Offer up to" : "Max offer", align: "right", sort: (d) => d.max_offer, render: (d) => <Cell strong>{offerShown(d, nav.profile)}</Cell> },
            { key: "price", label: "Your price", align: "right", sort: (d) => d.contract_price ?? d.offer_price, render: (d) => <Cell>{money(d.contract_price ?? d.offer_price)}</Cell> },
            { key: "next", label: "Next step", flex: 2, render: (d) => <Cell>{stages.find((x) => x.key === stageKey(d.stage, mode))?.next ?? nextStepText(d.next_step) ?? "—"}</Cell> },
            { key: "updated", label: "Updated", sort: (d) => d.updated_at, render: (d) => <Cell>{ago(d.updated_at)}</Cell> },
          ]}
        />
      )}
      {nav.wide && deals && shown.length > rows && (
        <Pressable accessibilityRole="button" onPress={() => setRows(rows + 20)} style={[ui.ghost, { alignSelf: "center", paddingHorizontal: 28 }]}>
          <Text style={ui.ghostText}>Show {Math.min(20, shown.length - rows)} more</Text>
        </Pressable>
      )}

      <View style={{ flexDirection: "column", gap: 10, display: nav.wide ? "none" : "flex" }}>
        {(nav.wide ? [] : shown.slice(0, phoneRows)).map((d) => {
          const u = upsideText(d);
          return (
            <Pressable accessibilityRole="button" key={d.id} onPress={() => nav.go({ tab: "deals", dealId: d.id })} style={({ pressed }) => [ui.card, pressed && { opacity: 0.85 }]}>
              <View style={ui.between}>
                <Text style={[ui.chipText, { color: stageColor(d.stage, mode) }]}>{stageLabel(d.stage, mode)}</Text>
                <Text style={ui.note}>{ago(d.updated_at)}</Text>
              </View>
              <Text style={{ color: C.ink, fontSize: 18, fontWeight: "800" }}>{d.address}</Text>
              <Text style={ui.note}>
                Worth {money(d.arv_low)}–{money(d.arv_high)} · {home ? "offer up to" : "max offer"} {offerShown(d, nav.profile).toLowerCase()}
                {u ? ` · ${u}` : ""}
              </Text>
              {nextStepText(d.next_step) && <Text style={{ color: C.gold, fontSize: 13 }}>Next: {nextStepText(d.next_step)}</Text>}
            </Pressable>
          );
        })}
        {!nav.wide && shown.length > phoneRows && (
          <Pressable accessibilityRole="button" onPress={() => setPhoneRows(phoneRows + 30)} style={ui.ghost}>
            <Text style={ui.ghostText}>Show {Math.min(30, shown.length - phoneRows)} more</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

export const stageColor = (raw: string, mode: Mode = "investor") => stageColorOf(stageKey(raw, mode));
const stageColorOf = (s: string) =>
  s === "closed" ? C.hot : s === "dead" ? C.silver : ["under_contract", "marketing", "assigned", "at_title"].includes(s) ? C.gold : C.steel;
