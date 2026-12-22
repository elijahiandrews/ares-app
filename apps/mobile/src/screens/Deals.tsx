import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useNav } from "../nav";
import { C, ui } from "../theme";
import { ago, listDeals, modeOf, money, stagesFor, stageKey, stageLabel, upside, upsideLabel, upsideShort, type DealRow, type Mode } from "../data";
import Table, { Cell } from "./web/Table";
import PipelineBoard from "./web/PipelineBoard";
import ExportButton from "./ExportButton";
import { exportDealsCsv } from "../exportCsv";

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

  return (
    <View style={{ gap: 14 }}>
      <Text accessibilityRole="header" style={ui.h1}>Deals</Text>
      <ExportButton what="deals" run={exportDealsCsv} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {filters.map((f) => {
          const n = (deals ?? []).filter((d) => (f.key === "active" ? d.stage !== "closed" && d.stage !== "dead" : f.key === "all" ? true : stageKey(d.stage, mode) === f.key)).length;
          return (
            <Pressable accessibilityRole="button" key={f.key} onPress={() => setFilter(f.key)} style={[ui.chip, filter === f.key && ui.chipOn]}>
              <Text style={ui.chipText}>
                {f.label} {n}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {error && <Text style={ui.error}>{error}</Text>}
      {deals === null && !error && <ActivityIndicator color={C.gold} />}
      {deals && shown.length === 0 && (
        <View style={ui.card}>
          <Text style={ui.body}>No deals here yet.</Text>
          <Text style={ui.note}>Analyze an address and tap START THIS DEAL. It lands here and moves through each stage to closed.</Text>
          <Pressable accessibilityRole="button" style={[ui.button, { marginTop: 8 }]} onPress={() => nav.go({ tab: "search" })}>
            <Text style={ui.buttonText}>ANALYZE AN ADDRESS</Text>
          </Pressable>
        </View>
      )}

      {nav.wide && deals && deals.length > 0 && (
        <View style={{ gap: 8 }}>
          <Text style={ui.label}>PIPELINE</Text>
          <PipelineBoard deals={deals} />
          <Text style={[ui.label, { marginTop: 10 }]}>ALL DEALS</Text>
        </View>
      )}

      {nav.wide && deals && shown.length > 0 && (
        <Table
          rows={shown}
          rowKey={(d) => d.id}
          onRow={(d) => nav.go({ tab: "deals", dealId: d.id })}
          initialSort={{ key: "updated", dir: -1 }}
          columns={[
            { key: "address", label: "Address", flex: 2, sort: (d) => d.address, render: (d) => <Cell strong>{d.address}</Cell> },
            { key: "stage", label: "Stage", flex: 1.4, sort: (d) => stages.findIndex((s) => s.key === stageKey(d.stage, mode)), render: (d) => <Cell color={stageColor(d.stage, mode)}>{stageLabel(d.stage, mode)}</Cell> },
            { key: "worth", label: "Worth fixed up", flex: 1.6, sort: (d) => d.arv_low, render: (d) => <Cell>{money(d.arv_low)}–{money(d.arv_high)}</Cell> },
            { key: "max", label: "Max offer", align: "right", sort: (d) => d.max_offer, render: (d) => <Cell>{money(d.max_offer)}</Cell> },
            { key: "price", label: "Your price", align: "right", sort: (d) => d.contract_price ?? d.offer_price, render: (d) => <Cell>{money(d.contract_price ?? d.offer_price)}</Cell> },
            { key: "upside", label: upsideLabel(mode), align: "right", sort: (d) => upside(d, mode, pct)?.amount ?? null, render: (d) => <Cell strong color={C.green}>{upsideText(d)}</Cell> },
            { key: "next", label: "Next step", flex: 2, render: (d) => <Cell color={C.gold}>{d.next_step ?? "—"}</Cell> },
            { key: "updated", label: "Updated", sort: (d) => d.updated_at, render: (d) => <Cell>{ago(d.updated_at)}</Cell> },
          ]}
        />
      )}

      <View style={{ flexDirection: "column", gap: 10, display: nav.wide ? "none" : "flex" }}>
        {shown.map((d) => {
          const u = upsideText(d);
          return (
            <Pressable accessibilityRole="button" key={d.id} onPress={() => nav.go({ tab: "deals", dealId: d.id })} style={({ pressed }) => [ui.card, pressed && { opacity: 0.85 }]}>
              <View style={ui.between}>
                <Text style={[ui.chipText, { color: stageColor(d.stage, mode) }]}>{stageLabel(d.stage, mode).toUpperCase()}</Text>
                <Text style={ui.note}>{ago(d.updated_at)}</Text>
              </View>
              <Text style={{ color: C.ink, fontSize: 18, fontWeight: "800" }}>{d.address}</Text>
              <Text style={ui.note}>
                Worth {money(d.arv_low)}–{money(d.arv_high)} · max offer {money(d.max_offer)}
                {u ? ` · ${u}` : ""}
              </Text>
              {d.next_step && <Text style={{ color: C.gold, fontSize: 13 }}>Next: {d.next_step}</Text>}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export const stageColor = (raw: string, mode: Mode = "investor") => stageColorOf(stageKey(raw, mode));
const stageColorOf = (s: string) =>
  s === "closed" ? C.hot : s === "dead" ? C.silver : ["under_contract", "marketing", "assigned", "at_title"].includes(s) ? C.gold : C.steel;
