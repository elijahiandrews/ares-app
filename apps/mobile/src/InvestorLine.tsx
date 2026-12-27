import { Text, View } from "react-native";
import type { InvestorPrice } from "@ares/engine";
import { money } from "./data";
import { niceDate } from "./format";
import { C, ui } from "./theme";

/**
 * "What investors pay here", beside the max offer: what companies paid for the closest houses, sized to this one
 * (engine `investorPrice`), with the dated county sales behind it. Evidence only: it never changes the max offer.
 * Nothing shows when the county's sales can't say, and never to a homebuyer.
 */
export default function InvestorLine({ investor, show = 3 }: { investor: InvestorPrice | null | undefined; show?: number }) {
  if (!investor) return null;
  const n = investor.comps.length;
  return (
    <View style={{ gap: 4 }}>
      <View style={[ui.between, { gap: 12 }]}>
        <Text style={{ color: C.muted, fontSize: 14, flexShrink: 1 }}>What investors pay here</Text>
        <Text style={{ color: C.ink, fontSize: 16, fontWeight: "700" }}>about {money(investor.price)}</Text>
      </View>
      <Text style={{ color: C.muted, fontSize: 13, lineHeight: 19 }}>
        The {n} closest company purchases within a mile, last 12 months, ran from {money(investor.low)} to {money(investor.high)} at this house's size. It's what they paid, not what this owner will take.
      </Text>
      {investor.comps.slice(0, show).map((c) => (
        <Text key={c.address + c.saleDate} style={{ color: C.ink, fontSize: 12, opacity: 0.85 }}>
          {c.address} · {money(c.price)}{c.sqft ? ` · ${c.sqft.toLocaleString("en-US")} sq ft` : ""} · bought {niceDate(c.saleDate)}
        </Text>
      ))}
    </View>
  );
}
