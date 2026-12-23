import { createElement as h, useState } from "react";

const CSS = `
@media (prefers-reduced-motion: no-preference) {
  .acq-mark .bg { animation: acq-mark-bg 1.7s ease both }
  .acq-mark .roof { animation: acq-mark-roof 1.1s .15s cubic-bezier(.6,0,.2,1) both }
  .acq-mark .door { animation: acq-mark-door 1.3s ease both }
}
@keyframes acq-mark-bg { 0%, 78% { fill: #000 } 100% { fill: #366948 } }
@keyframes acq-mark-roof { from { stroke-dashoffset: 1 } to { stroke-dashoffset: 0 } }
@keyframes acq-mark-door { 0%, 70% { opacity: 0; transform: scaleY(0) } 100% { opacity: 1; transform: none } }`;

/**
 * The logo in the top bar (Elijah, Dec 22): the mark alone, not a link. The chevron draws itself on a black circle,
 * then the circle turns back to green: once when the page opens, and again each time the pointer comes onto it.
 * Same shapes and colors as assets/logo.png and the site's topbar.js. Still under reduced motion.
 */
export default function LogoMark({ size = 34 }: { size?: number }) {
  const [run, setRun] = useState(0); // a new key restarts the drawing
  return h(
    "span",
    { onMouseEnter: () => setRun((n) => n + 1), style: { display: "block", width: size, height: size, flex: "none" } },
    h("style", null, CSS),
    h(
      "svg",
      { key: run, className: "acq-mark", viewBox: "0 0 512 512", width: size, height: size, role: "img", "aria-label": "Acq.Desk", style: { display: "block" } },
      h("circle", { className: "bg", cx: 256, cy: 256, r: 256, fill: "#366948" }),
      h("path", { className: "roof", d: "M124 352 256 125 388 352", pathLength: 1, fill: "none", stroke: "#F4F3EE", strokeWidth: 37, strokeLinejoin: "miter", strokeDasharray: 1 }),
      h("rect", { className: "door", x: 222, y: 279, width: 68, height: 85, fill: "#CACDD2", style: { transformBox: "fill-box", transformOrigin: "50% 100%" } }),
    ),
  );
}
