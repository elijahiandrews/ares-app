import { Text, View } from "react-native";
import { ui } from "../theme";
import type { SiteTab } from "../nav";

/** Home, Pricing and Learn are pages of the website; phones' installed app has no website inside it. */
export default function SiteFrame(_: { tab: SiteTab; path?: string; hash?: string }) {
  return (
    <View style={{ padding: 24 }}>
      <Text style={ui.note}>This page is at acqdesk.app.</Text>
    </View>
  );
}
