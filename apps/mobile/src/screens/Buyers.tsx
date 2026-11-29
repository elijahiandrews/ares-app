import { Text, View } from "react-native";
import { C, ui } from "../theme";
import { money, type DealRow, type Mode } from "../data";
import { niceDate } from "../format";

const ago = (n: number | null | undefined) => (n == null ? "" : n < 0.1 ? " · under 0.1 mi away" : ` · ${n.toFixed(1)} mi away`);

/**
 * MATCHMAKER, market evidence only (Agent Re-point Spec): who bought closest and what they paid, from dated
 * county deed records. Investor mode names the buyers (public deed data); homebuyer mode shows the sales without
 * names. Nothing here contacts anyone: there are no buyer blasts.
 */
export default function Buyers({ deal, mode }: { deal: DealRow; mode: Mode }) {
  const a = deal.answer;
  if (!a) return <Text style={ui.note}>Refresh the numbers to see what sold nearby.</Text>;

  const asIs = a.valuation.asIsComps ?? [];
  const fixed = a.valuation.renovatedComps ?? [];
  const footer = (
    <Text style={[ui.note, { marginTop: 10, fontSize: 12 }]}>
      From county deed records, last 12 months. Market evidence only: Acq. Desk AI never contacts buyers for you.
    </Text>
  );

  if (mode === "homebuyer") {
    const sales = [...fixed.map((s) => ({ ...s, kind: "fixed up" })), ...asIs.map((s) => ({ ...s, kind: "as-is" }))]
      .sort((x, y) => (y.saleDate ?? "").localeCompare(x.saleDate ?? ""))
      .slice(0, 8);
    if (!sales.length) return <Text style={ui.body}>No recorded sales near this home in the last 12 months.</Text>;
    return (
      <View>
        {a.valuation.asIsMedian != null && <Text style={ui.body}>Homes needing work sold for about {money(a.valuation.asIsMedian)} (middle price, {asIs.length} sales).</Text>}
        {sales.map((s) => (
          <View key={s.address + s.saleDate} style={[ui.divider, { gap: 2 }]}>
            <View style={ui.between}>
              <Text style={{ color: C.ink, fontWeight: "700", flex: 1 }}>{s.address}</Text>
              <Text style={{ color: C.ink, fontWeight: "800" }}>{money(s.price)}</Text>
            </View>
            <Text style={ui.note}>
              Sold {niceDate(s.saleDate)} · {s.kind}
              {s.sqft ? ` · ${s.sqft.toLocaleString("en-US")} sq ft` : ""}
              {ago(s.miles)}
            </Text>
          </View>
        ))}
        {footer}
      </View>
    );
  }

  const buyers = (a.buyers ?? []).filter((b) => b.closestPurchase);
  return (
    <View>
      {a.valuation.asIsMedian != null && (
        <Text style={ui.body}>
          Investors paid about {money(a.valuation.asIsMedian)} as-is here (middle price, {asIs.length} sales). Fixed-up houses resold for {money(a.valuation.lowArv)}–{money(a.valuation.highArv)}.
        </Text>
      )}
      {buyers.length === 0 && <Text style={[ui.note, { marginTop: 6 }]}>No investor purchases within 1 mile in the last 12 months.</Text>}
      {buyers.map((b) => {
        const p = b.closestPurchase!;
        const n = b.purchasesWithinMile ?? b.purchasesNearby;
        return (
          <View key={b.name} style={[ui.divider, { gap: 2 }]}>
            <View style={ui.between}>
              <Text style={{ color: C.ink, fontSize: 16, fontWeight: "700", flex: 1 }}>{b.name}</Text>
              <Text style={ui.agent}>
                {n} BUY{n === 1 ? "" : "S"} WITHIN 1 MI
              </Text>
            </View>
            <Text style={ui.note}>
              Paid {money(p.price)} for {p.address} on {niceDate(p.saleDate)}
              {ago(p.miles)}
            </Text>
          </View>
        );
      })}
      {footer}
    </View>
  );
}
