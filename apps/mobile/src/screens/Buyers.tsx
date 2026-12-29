import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { C, ui } from "../theme";
import { buyerFits, isBuyer, listNetwork, money, type DealRow, type Mode, type NetworkContact } from "../data";
import { buyersPublished, namedBuyers, NO_BUYER_NAMES } from "@ares/engine/src/whyNumber";
import { nicePhone } from "../format";
import { useNav } from "../nav";
import { useScreenshotMode } from "../privacy";
import { niceDate } from "../format";

const ago = (n: number | null | undefined) => (n == null ? "" : n < 0.1 ? " · under 0.1 mi away" : ` · ${n.toFixed(1)} mi away`);

/**
 * MATCHMAKER, market evidence only (Agent Re-point Spec): who bought closest and what they paid, from dated
 * county deed records. Investor mode names the buyers (public deed data); homebuyer mode shows the sales without
 * names. Wholesaler mode adds the user's own buyers whose ZIPs and price fit; texting them happens only from the
 * deal's TEXT MY BUYERS step, which the user approves. Nothing here contacts anyone.
 */
export default function Buyers({ deal, mode }: { deal: DealRow; mode: Mode }) {
  const hide = useScreenshotMode();
  const a = deal.answer;
  if (!a) return <Text style={ui.note}>Refresh the numbers to see what sold nearby.</Text>;

  const asIs = a.valuation.asIsComps ?? [];
  const fixed = a.valuation.renovatedComps ?? [];
  const footer = (
    <Text style={[ui.note, { marginTop: 10, fontSize: 12 }]}>
      From county deed records, last 12 months. Market evidence only: Acq.Desk never contacts buyers for you.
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

  const buyers = namedBuyers(a);
  return (
    <View>
      {mode === "wholesaler" && <YourBuyers deal={deal} />}
      {a.valuation.asIsMedian != null && !a.investor && (
        <Text style={ui.body}>
          Investors paid about {money(a.valuation.asIsMedian)} as-is here (middle price, {asIs.length} sales). Fixed-up houses resold for {money(a.valuation.lowArv)}–{money(a.valuation.highArv)}.
        </Text>
      )}
      {buyers.length === 0 && <Text style={[ui.note, { marginTop: 6 }]}>{buyersPublished(a) ? "No investor purchases within 1 mile in the last 12 months." : NO_BUYER_NAMES}</Text>}
      {buyers.map((b) => {
        const p = b.closestPurchase!;
        const n = b.purchasesWithinMile ?? b.purchasesNearby;
        return (
          <View key={b.name} style={[ui.divider, { gap: 2 }]}>
            <View style={ui.between}>
              <Text style={{ color: C.ink, fontSize: 16, fontWeight: "700", flex: 1 }}>{hide ? "Investor buyer" : b.name}</Text>
              <Text style={{ color: C.muted, fontSize: 12, fontWeight: "600" }}>
                {n} {n === 1 ? "buy" : "buys"} within 1 mi
              </Text>
            </View>
            <Text style={ui.note}>
              Paid {money(p.price)} for {p.address} on {niceDate(p.saleDate)}
              {ago(p.miles)}
            </Text>
          </View>
        );
      })}
      {mode === "wholesaler" ? (
        <Text style={[ui.note, { marginTop: 10, fontSize: 12 }]}>
          Investors who bought nearby, from county deed records (last 12 months). Know one? Add them to your buyer list.
        </Text>
      ) : (
        footer
      )}
    </View>
  );
}

/** Wholesaler mode: the user's own buyers whose ZIPs and price fit this deal. */
function YourBuyers({ deal }: { deal: DealRow }) {
  const nav = useNav();
  const [list, setList] = useState<NetworkContact[] | null>(null);
  useEffect(() => {
    listNetwork().then((l) => setList(l.filter(isBuyer))).catch(() => setList([]));
  }, [nav.version]);
  const fee = nav.profile.min_fee || 0;
  const price = deal.assignment_price ?? (deal.contract_price != null ? deal.contract_price + fee : deal.max_offer != null ? deal.max_offer + fee : null);
  if (list === null) return null;
  const fit = list.filter((b) => !b.do_not_contact && buyerFits(b, { zip: deal.zip, price }));
  const textable = fit.filter((b) => b.opted_in && b.phone).length;
  return (
    <View style={{ marginBottom: 10, gap: 4 }}>
      <Text style={ui.label}>Your buyers who fit{price ? ` At ${money(price)}` : ""}</Text>
      {fit.length === 0 ? (
        <Pressable onPress={() => nav.go({ tab: "buyers" })} accessibilityRole="button">
          <Text style={ui.note}>
            {list.length ? "None of your buyers buy in this ZIP at this price." : "No buyer list yet."} <Text style={{ color: C.gold, fontWeight: "700" }}>Add buyers</Text>
          </Text>
        </Pressable>
      ) : (
        fit.slice(0, 8).map((b) => (
          <View key={b.id} style={ui.between}>
            <Text style={{ color: C.ink, fontWeight: "700", flex: 1 }}>{b.name}</Text>
            <Text style={[ui.note, { color: b.opted_in ? C.green : C.muted }]}>{b.opted_in && b.phone ? nicePhone(b.phone) : "no text OK yet"}</Text>
          </View>
        ))
      )}
      {fit.length > 0 && <Text style={ui.note}>{textable} can get your deal text. Send it from the deal's next step: you check it before it goes.</Text>}
      <Text style={[ui.label, { marginTop: 8 }]}>Who bought closest</Text>
    </View>
  );
}
