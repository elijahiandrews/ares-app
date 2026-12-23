import { Text, View } from "react-native";
import { ui } from "../theme";

/** The Home tab is the website's homepage; phones' installed app has no website inside it. */
export default function HomeFrame(_: { hash?: string }) {
  return (
    <View style={{ padding: 24 }}>
      <Text style={ui.note}>The Acq.Desk homepage is at acqdesk.app.</Text>
    </View>
  );
}
