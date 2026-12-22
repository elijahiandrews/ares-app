// Builds apps/site/command-center.js: the app's own command center drawing (AgentNetwork.tsx, unchanged)
// for the marketing site, where there is no React. Run `npm run build:site-command-center` and commit the output
// whenever AgentNetwork.tsx changes.
import AgentNetwork from "../../apps/mobile/src/screens/web/AgentNetwork.tsx";
import { effects } from "./react-shim.js";
// mountCommandCenter(el, events, stats): draws into el; returns a function that stops it.
window.mountCommandCenter = function (el, events, stats) {
  const out = AgentNetwork({ events, stats, height: "100%" });
  out.props.ref.current = el;
  return effects.pop()();
};
