import { useEffect, useState } from "react";
import AgentTag from "../AgentTag";
import { Text, View } from "react-native";
import { money } from "../data";
import { marketRead, type MarketRead } from "../market";
import { C, ui } from "../theme";

/**
 * THE MARKET (Hestia, the market loop): what active cash buyers have been paying for houses like this one, and the
 * finished flips nearest to it, both from county deeds. Lines of evidence beside the max offer: they never change
 * it, and the user still approves it. Hidden until the `hestia` function answers.
 */
export default function MarketPanel({ dealId, zip }: { dealId: string; zip: string | null }) {
  const [read, setRead] = useState<MarketRead | null>(null);
  useEffect(() => {
    let live = true;
    setRead(null);
    if (zip) marketRead(dealId).then((r) => live && setRead(r));
    return () => {
      live = false;
    };
  }, [dealId, zip]);
  if (!read || (!read.bid && !read.twins.length)) return null;
  const { bid, twins } = read;
  return (
    <View style={ui.card}>
      <View style={ui.between}>
        <Text style={ui.label}>The market</Text>
        <AgentTag agent="matchmaker" />
      </View>
      {bid && (
        <View style={{ gap: 4 }}>
          <Text style={ui.note}>STANDING BID</Text>
          <Text style={ui.big}>{bid.status === "bid" && bid.low != null && bid.high != null ? `${money(bid.low)} – ${money(bid.high)}` : "Unknown"}</Text>
          <Text style={ui.body}>{bid.line}</Text>
          <Text style={ui.note}>{read.note}</Text>
        </View>
      )}
      <View style={[ui.divider, { gap: 4 }]}>
        <Text style={ui.note}>FINISHED FLIPS NEARBY</Text>
        {twins.length ? (
          <>
            {twins.map((t) => (
              <Text key={t.address + t.resoldDate} style={{ color: C.ink, fontSize: 13 }}>
                {t.address}: {t.line}
              </Text>
            ))}
            <Text style={ui.note}>{read.twinsNote}</Text>
          </>
        ) : (
          <Text style={ui.body}>None within a mile in the last 24 months, or this market's sales aren't loaded yet.</Text>
        )}
      </View>
    </View>
  );
}
