import { createElement } from "react";
import { View } from "react-native";
import { C } from "../theme";

/**
 * HOME tab (Dec 22, 2026: the app and the homepage share acqdesk.app). The homepage is its own page, /home, so
 * search engines still read it as plain HTML; here it fills the tab in a frame, without its own nav bar (`embed`).
 * `hash` jumps to a section, such as the waitlist form.
 */
export default function HomeFrame({ hash }: { hash?: string }) {
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      {createElement("iframe", {
        key: hash ?? "top",
        src: `/home?embed=1${hash ? `#${hash}` : ""}`,
        title: "Acq.Desk homepage",
        style: { flex: 1, width: "100%", height: "100%", border: 0, display: "block" },
      })}
    </View>
  );
}
