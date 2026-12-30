import { ActivityIndicator, Pressable, Text, View, useWindowDimensions } from "react-native";
import { analystVerdict, unseenRead } from "@ares/engine";
import type { LiveAnswer } from "../../api";
import { money } from "../../data";
import { cityLine, niceDate } from "../../format";
import { useNav } from "../../nav";
import { C, ui } from "../../theme";
import { Pulse } from "../../motion";
import { useScreenshotMode } from "../../privacy";
import { buyersPublished, namedBuyers, NO_BUYER_NAMES } from "@ares/engine/src/whyNumber";
import InvestorLine from "../../InvestorLine";
import WhyNumber from "../../WhyNumber";
import Table, { Cell } from "./Table";

type Sale = LiveAnswer["valuation"]["renovatedComps"][number];
type Row = Sale & { kind: "Renovated" | "As-is" };

/**
 * WEB, wide: the answer to one address, to the redesign's mockup. The address as the headline with Analyst's verdict,
 * three tiles (what it's worth, what to offer as the hero, who bought closest), then the county sales and the buyers
 * behind them as tables. Same numbers as the phone's three cards; nothing is computed here but the verdict pill.
 */
export default function AnalyzeAnswer({ result, level, pulledAt, onStart, starting, existing, note, onAnother }: { result: LiveAnswer; level: "light" | "medium" | "heavy"; pulledAt: Date | null; onStart: () => void; starting: boolean; existing: boolean; note?: string | null; onAnother: () => void }) {
  const nav = useNav();
  const hide = useScreenshotMode();
  const v = result.valuation;
  // the same rule as the deal and Leads: nothing left as a full gut but something with medium repairs is worth seeing, not a pass
  const unseen = unseenRead({ arvLow: v.lowArv, rehab: result.offer.rehab, level, sqft: result.subject.sqft, yearBuilt: result.subject.yearBuilt }, nav.profile);
  const verdict = analystVerdict({ comps: v.renovatedComps.length, maxOffer: result.offer.maxOffer, spread: v.spread, ifMedium: unseen?.medium }).verdict;
  const buyers = namedBuyers(result);
  const named = buyersPublished(result);
  const asIs = (v.asIsComps ?? []).map((c) => c.price).sort((a, b) => a - b);
  const rows: Row[] = [...v.renovatedComps.map((c) => ({ ...c, kind: "Renovated" as const })), ...(v.asIsComps ?? []).map((c) => ({ ...c, kind: "As-is" as const }))];
  // phones get the same answer at the phone mockup's sizes, with the two tables as short lists
  const small = useWindowDimensions().width < 600;
  const R = small ? 24 : 28;
  const P = small ? 20 : 28;
  const tile = [ui.card, { flexGrow: 1, flexShrink: 1, flexBasis: 300, minWidth: 0, borderRadius: R, padding: P, gap: small ? 6 : 10 }];
  const step = { color: C.gold, fontSize: 13, fontWeight: "700" as const };
  const h2 = { color: C.ink, fontSize: 20, fontWeight: "700" as const };
  return (
    <View style={{ gap: small ? 14 : 24 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: small ? 8 : 20 }}>
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: small ? "100%" : 520, minWidth: 0, gap: small ? 6 : 12 }}>
          <Text style={{ color: C.gold, fontSize: 13, fontWeight: "600" }}>Analyze · Property found</Text>
          <Text accessibilityRole="header" style={small ? { color: C.ink, fontSize: 30, lineHeight: 34, fontWeight: "800", letterSpacing: -1 } : { color: C.ink, fontSize: 56, lineHeight: 58, fontWeight: "800", letterSpacing: -2 }}>{result.subject.address}</Text>
          <Text style={{ color: C.muted, fontSize: small ? 15 : 18, lineHeight: small ? 21 : 26 }}>
            {cityLine(result.subject.zip)} · {result.subject.sqft.toLocaleString("en-US")} sq ft{result.subject.yearBuilt ? ` · built ${result.subject.yearBuilt}` : ""}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Pulse color={C.green} />
          <Text style={{ color: C.muted, fontSize: 13, fontWeight: "600" }}>
            {result.countyAsOf
              ? `Saved county data · ${new Date(result.countyAsOf).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`
              : result.salesThrough ? `County sales through ${niceDate(result.salesThrough)}, the newest published`
              : `Live · county records${pulledAt ? ` · ${pulledAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : ""}`}
          </Text>
          <View accessibilityLabel={`Analyst's verdict: ${verdict}`} style={[{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1 }, verdict === "GO" ? { backgroundColor: C.fill, borderColor: C.gold } : { borderColor: verdict === "PASS" ? C.red : C.steel }]}>
            <Text style={{ color: verdict === "GO" ? C.onFill : verdict === "PASS" ? C.red : C.ink, fontSize: 12, fontWeight: "800", letterSpacing: 0.6 }}>{verdict}</Text>
          </View>
        </View>
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: small ? 14 : 16, alignItems: "stretch" }}>
        <View style={tile}>
          <Text style={step}>1 · What it's really worth</Text>
          <Text style={{ color: C.muted, fontSize: 14 }}>Fixed up</Text>
          <Text style={{ color: C.ink, fontSize: 44, lineHeight: 48, fontWeight: "800", letterSpacing: -1.6 }}>{money(v.lowArv)}</Text>
          <Text style={{ color: C.muted, fontSize: 14, lineHeight: 21 }}>
            Range {money(v.lowArv)} to {money(v.highArv)} from the {v.renovatedComps.length} closest renovated county sales, last 12 months.
            {v.confidence === "thin" ? " Few or disagreeing sales: walk it before offering." : ""}
          </Text>
          {v.asIsMedian != null && !result.investor && <Text style={{ color: C.muted, fontSize: 14 }}>As-is about {money(v.asIsMedian)}.</Text>}
        </View>

        <View style={[{ flexGrow: 1.3, flexShrink: 1, flexBasis: 340, minWidth: 0, backgroundColor: C.hero, borderColor: C.heroLine, borderWidth: 1, borderRadius: R, padding: P, gap: small ? 6 : 10 }, { boxShadow: `inset ${small ? 4 : 5}px 0 0 ${C.gold}` } as object]}>
          <Text style={step}>2 · What to offer</Text>
          <Text style={{ color: C.muted, fontSize: 14 }}>Your max offer</Text>
          <Text style={small ? { color: C.ink, fontSize: 44, lineHeight: 46, fontWeight: "800", letterSpacing: -1.8 } : { color: C.ink, fontSize: 64, lineHeight: 66, fontWeight: "800", letterSpacing: -2.6 }}>Up to {money(result.offer.maxOffer)}</Text>
          <Text style={{ color: C.muted, fontSize: 14, lineHeight: 21 }}>{result.offer.math}</Text>
          <Text style={{ color: C.muted, fontSize: 14, lineHeight: 21 }}>Repairs: {result.offer.rehabMath ?? money(result.offer.rehab)}. Priced as a full gut until you walk it or add photos.</Text>
          {!!result.investor && (
            <View style={{ borderTopColor: C.heroLine, borderTopWidth: 1, paddingTop: 10, marginTop: 4 }}>
              <InvestorLine investor={result.investor} />
            </View>
          )}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 8 }}>
            <Pressable style={({ pressed }) => [ui.button, { paddingHorizontal: 24 }, small && { flexGrow: 1 }, pressed && { opacity: 0.85 }]} onPress={onStart} disabled={starting} accessibilityRole="button">
              {starting ? <ActivityIndicator color={C.onFill} /> : <Text style={ui.buttonText}>{existing ? "Open this deal" : "Start this deal"}</Text>}
            </Pressable>
            <Pressable style={[ui.ghost, { paddingVertical: 14, paddingHorizontal: 24, backgroundColor: "transparent", borderColor: C.heroLine }]} onPress={onAnother} accessibilityRole="button">
              <Text style={ui.ghostText}>Analyze another</Text>
            </Pressable>
          </View>
          {!!note && <Text accessibilityLiveRegion="polite" style={{ color: C.muted, fontSize: 14, lineHeight: 21 }}>{note}</Text>}
        </View>

        <View style={tile}>
          <Text style={step}>3 · Who bought closest</Text>
          <Text style={{ color: C.muted, fontSize: 14 }}>Investors who bought within a mile this year</Text>
          <Text style={{ color: C.ink, fontSize: named ? 44 : 28, lineHeight: named ? 48 : 34, fontWeight: "800", letterSpacing: named ? -1.6 : -0.8 }}>{named ? buyers.length : "Not published here"}</Text>
          {asIs.length >= 2 && <Text style={{ color: C.muted, fontSize: 14, lineHeight: 21 }}>As-is houses here sold for {money(asIs[0])} to {money(asIs[asIs.length - 1])} ({asIs.length} sales).</Text>}
          <Text style={{ color: C.muted, fontSize: 14, lineHeight: 21 }}>Market evidence only. Nobody is contacted.</Text>
        </View>
      </View>

      <View style={[ui.card, { borderRadius: R, padding: P }]}>
        <WhyNumber answer={result} />
      </View>

      {rows.length > 0 && (
        <View style={[ui.card, { borderRadius: R, padding: P, gap: small ? 10 : 14 }]}>
          <View style={[ui.between, { flexWrap: "wrap", gap: 8 }]}>
            <Text accessibilityRole="header" style={h2}>What neighbors paid</Text>
            <Text style={{ color: C.muted, fontSize: 13 }}>County sales. Sales reach county records a few weeks after closing.</Text>
          </View>
          {small ? (
            <View>
              {rows.slice(0, 8).map((r) => (
                <View key={r.address + r.saleDate + r.kind} style={{ flexDirection: "row", alignItems: "center", gap: 12, borderTopColor: C.line, borderTopWidth: 1, paddingVertical: 12 }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: C.ink, fontSize: 15, fontWeight: "600" }}>{r.address}</Text>
                    <Text style={{ color: C.muted, fontSize: 13 }}>{niceDate(r.saleDate)} · {r.kind.toLowerCase()}{r.miles != null ? ` · ${r.miles < 0.1 ? "under 0.1" : r.miles.toFixed(1)} mi` : ""}</Text>
                  </View>
                  <Text style={{ color: C.ink, fontSize: 16, fontWeight: "700" }}>{money(r.price)}</Text>
                </View>
              ))}
            </View>
          ) : (
          <Table
            bare
            rows={rows}
            rowKey={(r) => r.address + r.saleDate + r.kind}
            columns={[
              { key: "address", label: "Address", flex: 2, render: (r) => <Cell strong>{r.address}</Cell> },
              { key: "sold", label: "Sold", flex: 1.1, render: (r) => <Cell>{niceDate(r.saleDate)}</Cell> },
              { key: "price", label: "Price", align: "right", render: (r) => <Cell strong>{money(r.price)}</Cell> },
              { key: "sqft", label: "Sq ft", align: "right", render: (r) => <Cell>{r.sqft ? r.sqft.toLocaleString("en-US") : "—"}</Cell> },
              { key: "psf", label: "Per sq ft", align: "right", render: (r) => <Cell>{r.sqft ? `$${Math.round(r.price / r.sqft)}` : "—"}</Cell> },
              { key: "miles", label: "Distance", align: "right", render: (r) => <Cell>{r.miles != null ? `${r.miles < 0.1 ? "under 0.1" : r.miles.toFixed(1)} mi` : "—"}</Cell> },
              {
                key: "kind", label: "Condition", align: "right",
                render: (r) => (
                  <View style={{ alignSelf: "flex-end", paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1, borderColor: r.kind === "Renovated" ? C.gold : C.line, backgroundColor: r.kind === "Renovated" ? "transparent" : C.sunk }}>
                    <Text style={{ color: r.kind === "Renovated" ? C.gold : C.ink, fontSize: 11, fontWeight: "700", letterSpacing: 0.6 }}>{r.kind.toUpperCase()}</Text>
                  </View>
                ),
              },
            ]}
          />
          )}
        </View>
      )}

      <View style={[ui.card, { borderRadius: R, padding: P, gap: small ? 10 : 14 }]}>
        <Text accessibilityRole="header" style={h2}>Who bought closest</Text>
        {buyers.length === 0 ? (
          <Text style={ui.note}>{named ? "No investor purchases within 1 mile in the last 12 months." : NO_BUYER_NAMES}</Text>
        ) : (
          small ? (
            <View>
              {buyers.slice(0, 8).map((b) => (
                <View key={b.name} style={{ flexDirection: "row", alignItems: "center", gap: 12, borderTopColor: C.line, borderTopWidth: 1, paddingVertical: 12 }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: C.ink, fontSize: 15, fontWeight: "600" }}>{hide ? "Investor buyer" : b.name}</Text>
                    <Text style={{ color: C.muted, fontSize: 13 }}>{b.purchasesWithinMile ?? b.purchasesNearby} within a mile · closest {niceDate(b.closestPurchase!.saleDate)}</Text>
                  </View>
                  <Text style={{ color: C.ink, fontSize: 16, fontWeight: "700" }}>{money(b.closestPurchase!.price)}</Text>
                </View>
              ))}
            </View>
          ) : (
          <Table
            bare
            rows={buyers}
            rowKey={(b) => b.name}
            columns={[
              { key: "name", label: "Buyer on the deed", flex: 2, render: (b) => <Cell strong>{hide ? "Investor buyer" : b.name}</Cell> },
              { key: "n", label: "Bought within a mile", align: "right", render: (b) => <Cell>{b.purchasesWithinMile ?? b.purchasesNearby}</Cell> },
              { key: "paid", label: "Closest purchase", flex: 1.6, align: "right", render: (b) => <Cell>{money(b.closestPurchase!.price)} · {b.closestPurchase!.address}</Cell> },
              { key: "last", label: "Bought", align: "right", render: (b) => <Cell>{niceDate(b.closestPurchase!.saleDate)}</Cell> },
            ]}
          />
          )
        )}
        <Text style={{ color: C.muted, fontSize: 13 }}>From county deed records, last 12 months. Market evidence only: AcqDesk never contacts buyers for you.</Text>
      </View>
    </View>
  );
}
