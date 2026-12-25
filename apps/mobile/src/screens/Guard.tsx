import { Component, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { C, ui } from "../theme";

/**
 * If anything on a screen fails while drawing, show a calm card with a retry instead of a blank or broken app.
 * Every other screen keeps working. Keyed by route, so moving to another screen always starts clean.
 */
export default class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    console.error("screen error", e);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <View style={[ui.card, { gap: 10, marginTop: 20 }]}>
        <Text style={ui.label}>This screen hit a snag</Text>
        <Text style={ui.body}>Your deals and data are safe. Tap to load it again.</Text>
        <Pressable style={ui.button} onPress={() => this.setState({ failed: false })} accessibilityRole="button">
          <Text style={[ui.buttonText, { color: C.onFill }]}>Reload this screen</Text>
        </Pressable>
      </View>
    );
  }
}
