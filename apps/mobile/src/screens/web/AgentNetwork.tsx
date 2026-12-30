import { useEffect, useRef } from "react";
import { View } from "react-native";
import { AGENT, agentKey } from "../../agentIdentity";

/**
 * The agent network, live. Same look as the marketing film (hex agents around the core,
 * data flowing along the wires, system log, telemetry, daily cycle), but every agent that lights up,
 * every log line and every number comes from the user's real deals.
 * Web only (canvas). Logical size 1920x1080, scaled to fit.
 */

export interface NetEvent {
  id: string;
  agent: string | null;
  kind: string;
  body: string | null;
  created_at: string;
  address: string | null;
}

export interface NetStats {
  zips: string[];
  leads: number;
  buyers: number;
  activeDeals: number;
  underContract: number;
  asIs: number | null;
  fixedUp: number | null;
}

const W = 1920, H = 1080;
// light palette: off-white paper, dollar green for flow and activity, metallic silver for structure, dark red accents
const GOLD = "#366948", HOT = "#24503A", DIM = "rgba(138,144,151,0.55)", FAINT = "rgba(138,144,151,0.18)", INK = "#1B1F1D", BG = "#F8F8FF", RED = "#8B1A1F", GREEN = "#2F7D4E";
const SOFT = (a: number) => `rgba(27,31,29,${a})`; // secondary text
const BRIGHT = "#0E3A24"; // strongest emphasis
const cl = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const ease = (v: number) => {
  v = cl(v);
  return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2;
};
const ramp = (t: number, a: number, b: number) => cl((t - a) / (b - a));
const frac = (v: number) => v - Math.floor(v);
const rnd = (s: number) => {
  const x = Math.sin(s * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

type NodeDef = { x: number; y: number; l: string; k: "src" | "ag" | "core" | "out"; i?: number };
const N: Record<string, NodeDef> = {
  sales: { x: 580, y: 230, l: "COUNTY SALES", k: "src" },
  parcel: { x: 580, y: 390, l: "PARCEL + TAX", k: "src" },
  blight: { x: 580, y: 560, l: "BLIGHT · VACANT", k: "src" },
  landbank: { x: 580, y: 720, l: "LAND BANK", k: "src" },
  scout: { x: 720, y: 340, l: "SCOUT", k: "ag", i: 0 },
  pricer: { x: 870, y: 215, l: "ANALYST", k: "ag", i: 1 },
  offer: { x: 1050, y: 215, l: "OFFER", k: "ag", i: 2 },
  matchmaker: { x: 1200, y: 340, l: "MATCHMAKER", k: "ag", i: 3 },
  envoy: { x: 1236, y: 640, l: "ENVOY", k: "ag", i: 4 },
  logger: { x: 1050, y: 815, l: "LOGGER", k: "ag", i: 5 },
  auditor: { x: 870, y: 815, l: "AUDITOR", k: "ag", i: 6 },
  closer: { x: 684, y: 640, l: "CLOSER", k: "ag", i: 7 },
  core: { x: 960, y: 480, l: "ACQ.DESK CORE", k: "core" },
  buyers: { x: 1340, y: 230, l: "NEARBY SALES", k: "out" },
  texts: { x: 1340, y: 420, l: "TEXT · EMAIL", k: "out" },
  phone: { x: 1340, y: 600, l: "YOUR PHONE", k: "out" },
  title: { x: 1340, y: 815, l: "TITLE · DOCS", k: "out" },
};
const AG = ["scout", "pricer", "offer", "matchmaker", "envoy", "logger", "auditor", "closer"];

function route(a: string, b: string): [number, number][] {
  const A = N[a], B = N[b], dx = B.x - A.x, dy = B.y - A.y, sx = Math.sign(dx) || 1, sy = Math.sign(dy) || 1;
  if (Math.abs(dx) >= Math.abs(dy)) {
    const h = (Math.abs(dx) - Math.abs(dy)) / 2;
    return [[A.x, A.y], [A.x + sx * h, A.y], [A.x + sx * (h + Math.abs(dy)), B.y], [B.x, B.y]];
  }
  const v = (Math.abs(dy) - Math.abs(dx)) / 2;
  return [[A.x, A.y], [A.x, A.y + sy * v], [B.x, A.y + sy * (v + Math.abs(dx))], [B.x, B.y]];
}
type Edge = { a: string; b: string; p: [number, number][]; seg: number[]; L: number; i: number };
const EDGES: Edge[] = [
  ["sales", "scout"], ["parcel", "scout"], ["blight", "scout"], ["landbank", "scout"], ["sales", "pricer"],
  ["scout", "pricer"], ["pricer", "offer"], ["offer", "matchmaker"], ["matchmaker", "envoy"], ["envoy", "logger"], ["logger", "auditor"], ["auditor", "closer"],
  ["matchmaker", "buyers"], ["envoy", "texts"], ["envoy", "phone"], ["phone", "logger"], ["texts", "logger"], ["closer", "title"],
  ...AG.map((a) => [a, "core"]),
].map(([a, b], i) => {
  const p = route(a, b);
  let L = 0;
  const seg: number[] = [];
  for (let j = 1; j < p.length; j++) {
    const d = Math.hypot(p[j][0] - p[j - 1][0], p[j][1] - p[j - 1][1]);
    seg.push(d);
    L += d;
  }
  return { a, b, p, seg, L, i };
});
// which wires carry data when each agent works
const FLOWS: Record<string, [string, string][]> = {
  scout: [["sales", "scout"], ["parcel", "scout"], ["blight", "scout"], ["landbank", "scout"]],
  pricer: [["scout", "pricer"], ["sales", "pricer"]],
  offer: [["pricer", "offer"]],
  matchmaker: [["offer", "matchmaker"], ["matchmaker", "buyers"]],
  envoy: [["matchmaker", "envoy"], ["envoy", "texts"], ["envoy", "phone"]],
  logger: [["envoy", "logger"], ["phone", "logger"], ["texts", "logger"]],
  auditor: [["logger", "auditor"]],
  closer: [["auditor", "closer"], ["closer", "title"]],
};

function along(e: Edge, f: number): [number, number] {
  f = cl(f);
  let d = f * e.L;
  for (let j = 0; j < e.seg.length; j++) {
    if (d <= e.seg[j] || j === e.seg.length - 1) {
      const q = e.seg[j] ? d / e.seg[j] : 0;
      const [a, b] = [e.p[j], e.p[j + 1]];
      return [a[0] + (b[0] - a[0]) * cl(q), a[1] + (b[1] - a[1]) * cl(q)];
    }
    d -= e.seg[j];
  }
  return e.p[e.p.length - 1];
}

const agentOf = (e: NetEvent) => (e.agent && AG.includes(e.agent) ? e.agent : "logger");
const hhmm = (d: Date) => d.toTimeString().slice(0, 5);
const money = (n: number | null) => (n == null ? "—" : n >= 1000 ? `$${Math.round(n / 1000)}K` : `$${n}`);
function wrap(s: string, n: number, max: number): string[] {
  const words = s.toUpperCase().split(/\s+/);
  const out: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > n) {
      out.push(cur.trim());
      cur = w;
      if (out.length === max) break;
    } else cur = (cur + " " + w).trim();
  }
  if (out.length < max && cur) out.push(cur);
  return out.slice(0, max);
}

export default function AgentNetwork({ events, stats, height }: { events: NetEvent[]; stats: NetStats; height: number }) {
  const host = useRef<unknown>(null);
  const data = useRef({ events, stats });
  data.current = { events, stats };
  // the event currently on screen, and when it started
  const show = useRef<{ ev: NetEvent | null; at: number; idx: number; seen: string | null }>({ ev: null, at: 0, idx: 0, seen: null });

  useEffect(() => {
    // fonts from the film
    if (!document.getElementById("ares-fonts")) {
      const l = document.createElement("link");
      l.id = "ares-fonts";
      l.rel = "stylesheet";
      l.href = "https://fonts.googleapis.com/css2?family=Rajdhani:wght@500;600;700&family=Share+Tech+Mono&display=swap";
      document.head.appendChild(l);
    }
    const root = host.current as HTMLElement;
    const C = document.createElement("canvas");
    C.style.width = "100%";
    C.style.height = "100%";
    C.style.display = "block";
    root.appendChild(C);
    const X = C.getContext("2d")!;

    // static layers
    const hexPath = (g: CanvasRenderingContext2D, cx: number, cy: number, r: number, rot = Math.PI / 6) => {
      g.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = rot + (k * Math.PI) / 3;
        g[k ? "lineTo" : "moveTo"](cx + r * Math.cos(a), cy + r * Math.sin(a));
      }
      g.closePath();
    };
    const hexL = document.createElement("canvas");
    hexL.width = W * 2; // wide enough to fill a stretched box
    hexL.height = H;
    {
      const g = hexL.getContext("2d")!;
      const r = 26, hw = Math.sqrt(3) * r;
      g.strokeStyle = "rgba(138,144,151,0.11)"; // light lattice so the panel reads ghost white
      g.lineWidth = 1;
      for (let row = -1; row < H / (r * 1.5) + 1; row++)
        for (let col = -1; col < (W * 2) / hw + 1; col++) {
          hexPath(g, col * hw + (row % 2 ? hw / 2 : 0), row * r * 1.5, r);
          g.stroke();
        }
    }

    const txt = (s: string, x: number, y: number, o: { f?: string; w?: number; sz?: number; c?: string; al?: CanvasTextAlign; ls?: number; a?: number } = {}) => {
      const { f = "Rajdhani", w = 600, sz = 18, c = INK, al = "left", ls = 0, a = 1 } = o;
      X.save();
      X.globalAlpha *= a;
      X.font = `${w} ${sz}px ${f === "STM" ? "'Share Tech Mono', monospace" : "Rajdhani, sans-serif"}`;
      X.fillStyle = c;
      X.textAlign = al;
      X.textBaseline = "middle";
      (X as unknown as { letterSpacing: string }).letterSpacing = ls + "px";
      X.fillText(s, x, y);
      X.restore();
    };
    /** A brushed-metal gradient, light and dark bands like machined aluminum. */
    const silver = (x0: number, y0: number, x1: number, y1: number) => {
      const g = X.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, "#F4F5F7");
      g.addColorStop(0.22, "#A9AFB6");
      g.addColorStop(0.45, "#E7E9EC");
      g.addColorStop(0.7, "#8C939B");
      g.addColorStop(1, "#D9DCE0");
      return g;
    };
    const frame = (x: number, y: number, w: number, h: number, o: { cut?: number; fill?: string; stroke?: string } = {}) => {
      const { cut = 14, fill = "rgba(255,255,255,0.88)", stroke = DIM } = o;
      X.save();
      X.beginPath();
      X.moveTo(x + cut, y);
      X.lineTo(x + w, y);
      X.lineTo(x + w, y + h - cut);
      X.lineTo(x + w - cut, y + h);
      X.lineTo(x, y + h);
      X.lineTo(x, y + cut);
      X.closePath();
      X.fillStyle = fill;
      X.fill();
      // brushed-silver edge on standard panels; highlighted panels keep their own color
      X.strokeStyle = stroke === DIM ? silver(x, y, x + w, y + h) : stroke;
      X.lineWidth = stroke === DIM ? 1.5 : 1;
      X.stroke();
      X.strokeStyle = GOLD;
      X.lineWidth = 2;
      X.beginPath();
      X.moveTo(x, y + cut + 18);
      X.lineTo(x, y + cut);
      X.lineTo(x + cut, y);
      X.lineTo(x + cut + 40, y);
      X.stroke();
      X.beginPath();
      X.moveTo(x + w - 50, y + h);
      X.lineTo(x + w - cut, y + h);
      X.lineTo(x + w, y + h - cut);
      X.lineTo(x + w, y + h - cut - 18);
      X.stroke();
      X.restore();
    };
    const glow = (fn: () => void, blur: number, col: string) => {
      X.save();
      X.shadowBlur = blur;
      X.shadowColor = col;
      fn();
      X.restore();
    };
    const polyPart = (e: Edge, f0: number, f1: number) => {
      X.beginPath();
      const n = 24;
      for (let k = 0; k <= n; k++) {
        const [px, py] = along(e, f0 + ((f1 - f0) * k) / n);
        X[k ? "lineTo" : "moveTo"](px, py);
      }
    };
    const packet = (e: Edge, f: number, hot: boolean, small = false) => {
      const [x, y] = along(e, f);
      const back = small ? 0.05 : 0.08;
      const [x2, y2] = along(e, Math.max(0, f - back));
      X.save();
      const g = X.createLinearGradient(x2, y2, x, y);
      g.addColorStop(0, "rgba(54,105,72,0)");
      g.addColorStop(1, hot ? HOT : GOLD);
      X.strokeStyle = g;
      X.lineWidth = hot ? 3 : 2;
      X.beginPath();
      for (let k = 0; k <= 8; k++) {
        const [px, py] = along(e, Math.max(0, f - back) + (back * k) / 8);
        X[k ? "lineTo" : "moveTo"](px, py);
      }
      X.stroke();
      X.shadowBlur = hot ? 22 : 10;
      X.shadowColor = HOT;
      X.fillStyle = hot ? BRIGHT : HOT;
      X.beginPath();
      X.arc(x, y, hot ? 3.6 : 2.4, 0, 7);
      X.fill();
      X.restore();
    };

    const t0 = performance.now();
    let raf = 0;
    let last = 0;
    const SHOW = 6.5; // seconds each event stays on screen

    const render = (now: number) => {
      raf = requestAnimationFrame(render);
      if (now - last < 33) return; // ~30 fps
      last = now;
      // keep the backing store sharp at any size
      const rect = C.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const bw = Math.round(rect.width * dpr), bh = Math.round(rect.height * dpr);
      if (C.width !== bw || C.height !== bh) {
        C.width = bw;
        C.height = bh;
      }
      // fill the box: on a wide box the scene stretches sideways (VW > 1920), the network stays centered
      const s = Math.min(bw / W, bh / H);
      const VW = Math.min(W * 2, Math.max(W, bw / s));
      const dx = (VW - W) / 2;
      const ox = (bw - VW * s) / 2, oy = (bh - H * s) / 2;
      const t = (now - t0) / 1000;
      const { events: evs, stats: st } = data.current;

      // which event is on screen: a brand-new one jumps the queue; otherwise replay recent real activity
      const sh = show.current;
      const newest = evs[0];
      if (newest && sh.seen && newest.id !== sh.seen) {
        sh.ev = newest;
        sh.at = t;
        sh.idx = 0;
        sh.seen = newest.id;
      } else if (!sh.ev || t - sh.at > SHOW) {
        if (!sh.seen && newest) sh.seen = newest.id;
        const recent = evs.slice(0, 8);
        sh.ev = recent.length ? recent[(sh.idx = (sh.idx + (sh.ev ? 1 : 0)) % recent.length)] : null;
        sh.at = t;
      }
      const cur = sh.ev;
      const act = cur ? agentOf(cur) : null;
      const pt = cur ? t - sh.at : 0; // time into this event
      const kick = Math.exp(-frac(t * 2) * 7);

      X.setTransform(1, 0, 0, 1, 0, 0);
      X.fillStyle = BG;
      X.fillRect(0, 0, bw, bh);
      X.setTransform(s, 0, 0, s, ox, oy);
      const on = ease(ramp(t, 0, 1.2));

      // floor light, hex lattice, light shafts
      const rg = X.createRadialGradient(960 + dx, 480, 40, 960 + dx, 480, 900 + dx);
      rg.addColorStop(0, `rgba(54,105,72,${0.08 * on})`);
      rg.addColorStop(1, "rgba(0,0,0,0)");
      X.fillStyle = rg;
      X.fillRect(0, 0, VW, H);
      X.globalAlpha = on;
      X.drawImage(hexL, Math.sin(t * 0.1) * 6, 0);
      X.globalAlpha = 1;
      X.save();
      X.globalAlpha = 0.03 * on;
      X.fillStyle = "#8A9097";
      for (let k = 0; k < 5; k++) {
        const sx = ((t * 14 + k * 420) % (VW + 380)) - 300;
        X.beginPath();
        X.moveTo(sx, 0);
        X.lineTo(sx + 60, 0);
        X.lineTo(sx - 480, H);
        X.lineTo(sx - 540, H);
        X.closePath();
        X.fill();
      }
      X.restore();

      // the network itself sits in the middle of the box
      X.save();
      X.translate(dx, 0);

      // wires
      const flows = act ? FLOWS[act] ?? [] : [];
      EDGES.forEach((e, i) => {
        const rev = ease(ramp(t, 0.2 + i * 0.04, 1.0 + i * 0.04));
        if (rev <= 0) return;
        const hot = flows.some(([a, b]) => a === e.a && b === e.b);
        const spoke = e.b === "core";
        X.save();
        X.lineWidth = hot ? 2.2 : 1.2;
        X.strokeStyle = hot ? GOLD : spoke ? "rgba(138,144,151,0.35)" : DIM;
        if (spoke) X.setLineDash([4, 7]);
        polyPart(e, 0, rev);
        if (hot) glow(() => X.stroke(), 14, GOLD);
        else X.stroke();
        X.restore();
        if (rev < 1) return;
        if (!spoke) {
          if (hot) for (let k = 0; k < 2; k++) packet(e, frac(t * 2 + k / 2), true);
          else {
            const f = frac((t + (i % 4) * 0.5) / 2) * 2;
            if (f < 1) packet(e, f, false);
          }
        } else if (act === e.a) for (let k = 0; k < 2; k++) packet(e, frac(t * 2 + k / 2), true, true);
      });

      // nodes
      const todayCount: Record<string, number> = {};
      const today = new Date().toDateString();
      for (const e of evs) if (new Date(e.created_at).toDateString() === today) todayCount[agentOf(e)] = (todayCount[agentOf(e)] ?? 0) + 1;
      Object.entries(N).forEach(([id, n], idx) => {
        const sc = ease(ramp(t, n.k === "core" ? 0 : 0.3 + idx * 0.05, (n.k === "core" ? 0 : 0.3 + idx * 0.05) + 0.8));
        if (sc <= 0) return;
        if (n.k === "core") {
          X.save();
          X.translate(n.x, n.y);
          X.scale(sc, sc);
          for (let r = 0; r < 3; r++) {
            X.save();
            X.rotate((r % 2 ? -1 : 1) * t * (0.25 + r * 0.12));
            X.strokeStyle = r === 0 ? GOLD : DIM;
            X.lineWidth = r === 0 ? 2 : 1;
            X.setLineDash(r === 0 ? [30, 14, 4, 14] : [2, 10]);
            X.beginPath();
            X.arc(0, 0, 70 + r * 16, 0, Math.PI * 2);
            X.stroke();
            X.restore();
          }
          X.save();
          X.rotate(-t * 0.15);
          for (let k = 0; k < 60; k++) {
            const a = (k / 60) * Math.PI * 2, l = k % 5 ? 5 : 12;
            X.strokeStyle = k % 5 ? DIM : GOLD;
            X.lineWidth = 1;
            X.beginPath();
            X.moveTo(Math.cos(a) * 120, Math.sin(a) * 120);
            X.lineTo(Math.cos(a) * (120 - l), Math.sin(a) * (120 - l));
            X.stroke();
          }
          X.restore();

          // --- core detail: machined rim, agent ring, radar sweep, spokes ---
          // brushed-silver outer rim
          X.save();
          X.lineWidth = 5;
          X.strokeStyle = silver(-134, -134, 134, 134);
          X.beginPath();
          X.arc(0, 0, 134, 0, Math.PI * 2);
          X.stroke();
          X.lineWidth = 1;
          X.strokeStyle = "rgba(27,31,29,0.25)";
          X.beginPath();
          X.arc(0, 0, 130.5, 0, Math.PI * 2);
          X.stroke();
          X.restore();
          // one lit segment per agent: green when that agent worked today
          AG.forEach((ag, j) => {
            const a0 = -Math.PI / 2 + (j / AG.length) * Math.PI * 2 + 0.06;
            const a1 = a0 + (Math.PI * 2) / AG.length - 0.12;
            const on = (todayCount[ag] ?? 0) > 0 || act === ag;
            const draw = () => {
              X.strokeStyle = on ? (act === ag ? HOT : GREEN) : "rgba(138,144,151,0.28)";
              X.lineWidth = 6;
              X.lineCap = "butt";
              X.beginPath();
              X.arc(0, 0, 104, a0, a1);
              X.stroke();
            };
            if (on) glow(draw, 10 + 6 * Math.sin(t * 2 + j), "rgba(47,125,78,0.7)");
            else draw();
          });
          // radar sweep
          X.save();
          X.rotate(t * 0.9);
          for (let k = 0; k < 14; k++) {
            X.strokeStyle = `rgba(47,125,78,${0.16 * (1 - k / 14)})`;
            X.lineWidth = 2;
            X.beginPath();
            X.arc(0, 0, 86, -k * 0.035, -(k + 1) * 0.035, true);
            X.stroke();
          }
          X.strokeStyle = "rgba(47,125,78,0.55)";
          X.lineWidth = 1;
          X.beginPath();
          X.moveTo(62, 0);
          X.lineTo(96, 0);
          X.stroke();
          X.restore();
          // six spokes joining the inner and outer hex, like a reactor housing
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
            X.strokeStyle = k % 2 ? DIM : GOLD;
            X.lineWidth = 1.5;
            X.beginPath();
            X.moveTo(Math.cos(a) * 58, Math.sin(a) * 58);
            X.lineTo(Math.cos(a) * 66, Math.sin(a) * 66);
            X.stroke();
          }
          // compass marks
          ["N", "E", "S", "W"].forEach((m, j) => {
            const a = -Math.PI / 2 + (j * Math.PI) / 2;
            txt(m, Math.cos(a) * 146, Math.sin(a) * 146, { f: "STM", sz: 11, c: SOFT(0.5), al: "center" });
          });

          glow(() => {
            hexPath(X, 0, 0, 58, 0);
            X.fillStyle = "#FFFFFF";
            X.fill();
            X.strokeStyle = GOLD;
            X.lineWidth = 2.5;
            X.stroke();
          }, 22 + 12 * kick * (act ? 1 : 0.3), GOLD);
          hexPath(X, 0, 0, 44, 0);
          X.strokeStyle = DIM;
          X.lineWidth = 1;
          X.stroke();
          X.save();
          X.rotate(Math.PI);
          glow(() => {
            X.beginPath();
            X.moveTo(0, -24);
            X.lineTo(21, 12);
            X.lineTo(-21, 12);
            X.closePath();
            const cg = X.createLinearGradient(0, -24, 0, 12);
            cg.addColorStop(0, "rgba(47,125,78,0.05)");
            cg.addColorStop(1, `rgba(47,125,78,${0.18 + 0.12 * Math.sin(t * 2.4)})`);
            X.fillStyle = cg;
            X.fill();
            X.strokeStyle = HOT;
            X.lineWidth = 2;
            X.stroke();
            X.beginPath();
            X.arc(0, 0, 3, 0, Math.PI * 2);
            X.fillStyle = HOT;
            X.fill();
          }, 18, HOT);
          X.restore();
          X.restore();
          return;
        }
        if (n.k === "ag") {
          const isAct = act === id;
          const busy = (todayCount[id] ?? 0) > 0;
          X.save();
          X.translate(n.x, n.y);
          X.scale(sc, sc);
          const R = 44;
          if (isAct) {
            X.save();
            X.rotate(t * 1.2);
            X.strokeStyle = HOT;
            X.lineWidth = 1.5;
            X.setLineDash([10, 8]);
            X.beginPath();
            X.arc(0, 0, R + 18, 0, 7);
            X.stroke();
            X.restore();
            const ping = frac(t * 2);
            X.strokeStyle = `rgba(54,105,72,${1 - ping})`;
            X.lineWidth = 1.5;
            hexPath(X, 0, 0, R + ping * 46);
            X.stroke();
          }
          const body = () => {
            hexPath(X, 0, 0, R);
            X.fillStyle = isAct ? "#E3F0E8" : "#FFFFFF";
            X.fill();
            X.strokeStyle = isAct ? HOT : busy ? GOLD : DIM;
            X.lineWidth = isAct ? 2.5 : 1.5;
            X.stroke();
          };
          if (isAct) glow(body, 30, GOLD);
          else body();
          hexPath(X, 0, 0, R - 9);
          X.strokeStyle = isAct ? "rgba(54,105,72,0.45)" : "rgba(138,144,151,0.35)";
          X.lineWidth = 1;
          X.stroke();
          {
            // each agent's own mark in place of its number (Elijah, Dec 22: "use an icon for each agent")
            X.save();
            X.translate(-17, -27);
            X.scale(34 / 24, 34 / 24);
            X.strokeStyle = isAct ? BRIGHT : GOLD;
            X.lineWidth = 1.9;
            X.lineCap = "round";
            X.lineJoin = "round";
            for (const p of AGENT[agentKey(id)].mark) {
              if (typeof p === "string") X.stroke(new Path2D(p));
              else {
                X.beginPath();
                X.arc(p[0], p[1], p[2], 0, 7);
                if (p[3]) {
                  X.fillStyle = X.strokeStyle;
                  X.fill();
                } else X.stroke();
              }
            }
            X.restore();
          }
          txt(isAct ? "ACTIVE" : busy ? "ONLINE" : "STANDBY", 0, 17, { f: "STM", sz: 12, c: isAct ? HOT : SOFT(0.55), al: "center", ls: 1 });
          X.restore();
          const above = n.y < 480;
          const ly = above ? n.y - 74 : n.y + 74;
          txt(n.l, n.x, ly, { sz: isAct ? 24 : 21, w: 700, c: isAct ? HOT : INK, al: "center", ls: 4, a: sc });
          const c = todayCount[id] ?? 0;
          if (c) txt(`${c} TODAY`, n.x, ly + (above ? -22 : 22), { f: "STM", sz: 15, c: RED, al: "center", ls: 1, a: sc });
          return;
        }
        // ports
        const left = n.k === "src";
        const isHot = flows.some((f) => f.includes(id));
        const w = 168, h = 42, bx = left ? n.x - w : n.x;
        X.save();
        X.globalAlpha = sc;
        frame(bx, n.y - h / 2, w, h, { cut: 10, fill: isHot ? "#E3F0E8" : "#FFFFFF", stroke: isHot ? GOLD : DIM });
        txt(n.l, bx + (left ? w - 12 : 12), n.y, { sz: 16, w: 700, c: isHot ? HOT : INK, al: left ? "right" : "left", ls: 2 });
        X.fillStyle = isHot ? HOT : GOLD;
        X.fillRect(left ? n.x - 4 : n.x, n.y - 4, 8, 8);
        X.restore();
        txt(left ? "SOURCE" : "OUTPUT", bx + (left ? w : 0), n.y - h / 2 - 11, { f: "STM", sz: 12, c: RED, al: left ? "right" : "left", ls: 2, a: sc });
      });

      // ZIP spread, compact, between the core and Auditor/Logger (it swapped places with the event card, Elijah Dec 5)
      {
        const w = 400, h = 128, x = 960 - w / 2, y = 636;
        X.save();
        X.globalAlpha = on;
        frame(x, y, w, h, { cut: 10 });
        txt(`${st.zips[0] ?? ""} SPREAD`.trim(), x + 20, y + 24, { sz: 18, w: 700, c: GOLD, ls: 4 });
        txt("COUNTY SALES", x + w - 20, y + 25, { f: "STM", sz: 11, c: SOFT(0.5), al: "right", ls: 1 });
        X.fillStyle = DIM;
        X.fillRect(x + 20, y + 40, w - 40, 1);
        const grow = ease(ramp(t, 1, 3));
        const topV = Math.max(st.fixedUp ?? 0, st.asIs ?? 0, 1);
        ([["AS-IS", st.asIs, SOFT(0.72)], ["FIXED UP", st.fixedUp, HOT]] as [string, number | null, string][]).forEach(([l, v, c], j) => {
          const by = y + 64 + j * 36;
          txt(l, x + 20, by, { f: "STM", sz: 13, c: SOFT(0.66), ls: 1 });
          X.fillStyle = FAINT;
          X.fillRect(x + 110, by - 5, w - 240, 10);
          X.fillStyle = c;
          X.fillRect(x + 110, by - 5, (((w - 240) * (v ?? 0)) / topV) * grow, 10);
          txt(money(v == null ? null : Math.round(v * grow)), x + w - 20, by + 1, { sz: 22, w: 700, c, al: "right" });
        });
        X.restore();
      }

      X.restore(); // end of the centered network

      // top bar: a brushed-silver plate with black lettering
      X.save();
      X.globalAlpha = on;
      const plate = X.createLinearGradient(0, 0, 0, 64);
      plate.addColorStop(0, "#FBFBFC");
      plate.addColorStop(0.35, "#DADDE1");
      plate.addColorStop(0.6, "#EEF0F2");
      plate.addColorStop(1, "#BCC1C7");
      X.fillStyle = plate;
      X.fillRect(0, 0, VW, 64);
      // fine horizontal brush strokes
      for (let yy = 1; yy < 64; yy += 2) {
        X.fillStyle = `rgba(${yy % 4 ? "255,255,255" : "27,31,29"},${yy % 4 ? 0.18 : 0.035})`;
        X.fillRect(0, yy, VW, 1);
      }
      // a soft diagonal sheen that drifts slowly across the plate
      const sx = ((t * 60) % (VW + 600)) - 300;
      const sheen = X.createLinearGradient(sx - 220, 0, sx + 220, 64);
      sheen.addColorStop(0, "rgba(255,255,255,0)");
      sheen.addColorStop(0.5, "rgba(255,255,255,0.35)");
      sheen.addColorStop(1, "rgba(255,255,255,0)");
      X.fillStyle = sheen;
      X.fillRect(0, 0, VW, 64);
      X.fillStyle = "rgba(255,255,255,0.95)";
      X.fillRect(0, 0, VW, 1);
      X.fillStyle = "rgba(27,31,29,0.45)";
      X.fillRect(0, 63, VW, 1);
      X.fillStyle = "rgba(255,255,255,0.7)";
      X.fillRect(0, 64, VW, 1);
      X.fillStyle = GOLD;
      X.beginPath();
      X.moveTo(38, 19);
      X.lineTo(62, 19);
      X.lineTo(50, 41);
      X.closePath();
      X.fill();
      // place the tagline right after the name, whatever its rendered width
      X.save();
      X.font = "700 34px Rajdhani, sans-serif";
      (X as unknown as { letterSpacing: string }).letterSpacing = "5px";
      const nameW = X.measureText("ACQ.DESK").width;
      X.restore();
      txt("ACQ.DESK", 76, 33, { sz: 34, w: 700, c: INK, ls: 5 });
      // The tagline and the location share one line: never let them touch. Long ZIP lists
      // shorten to "ZIP 48202 +2", then the "DEAL DESK //" prefix goes, then the tagline.
      const measure = (s: string, sz: number, ls: number) => {
        X.save();
        X.font = `700 ${sz}px Rajdhani, sans-serif`;
        (X as unknown as { letterSpacing: string }).letterSpacing = `${ls}px`;
        const w = X.measureText(s).width;
        X.restore();
        return w;
      };
      const tagX = 76 + nameW + 22, tag = "AGENTIC REAL ESTATE SOFTWARE";
      const tagEnd = tagX + measure(tag, 21, 4);
      const zipsAll = st.zips.length ? "ZIP " + st.zips.slice(0, 3).join(" · ") : "SET YOUR ZIPS";
      const zipsShort = st.zips.length ? "ZIP " + st.zips[0] + (st.zips.length > 1 ? ` +${st.zips.length - 1}` : "") : "SET YOUR ZIPS";
      const locRight = VW - 360, gap = 44;
      const locs = [`DEAL DESK  //  ${zipsAll}`, `DEAL DESK  //  ${zipsShort}`, zipsShort];
      const loc = locs.find((l) => locRight - measure(l, 22, 4) >= tagEnd + gap);
      if (loc) txt(tag, tagX, 34, { sz: 21, w: 700, c: INK, ls: 4 });
      txt(loc ?? locs[1], locRight, 34, { sz: 22, w: 700, c: INK, al: "right", ls: 4 });
      const blink = Math.floor(t * 2) % 2;
      X.fillStyle = blink ? GREEN : "rgba(47,125,78,0.3)";
      X.beginPath();
      X.arc(VW - 318, 33, 6, 0, 7);
      X.fill();
      txt("LIVE", VW - 302, 34, { f: "STM", sz: 20, c: INK, ls: 2 });
      txt(new Date().toTimeString().slice(0, 8), VW - 36, 34, { f: "STM", sz: 30, c: INK, al: "right", ls: 2 });
      X.restore();

      // system log (real events)
      {
        const x = 40, y = 100, w = 360, h = 780;
        X.save();
        X.globalAlpha = on;
        frame(x, y, w, h);
        txt("SYSTEM LOG", x + 22, y + 30, { sz: 20, w: 700, c: GOLD, ls: 4 });
        txt("LIVE", x + w - 22, y + 30, { f: "STM", sz: 14, c: HOT, al: "right", ls: 2 });
        X.fillStyle = DIM;
        X.fillRect(x + 22, y + 48, w - 44, 1);
        const rows = evs.slice(0, 10);
        if (!rows.length) {
          ["CORE ONLINE", "LINK  COUNTY SALES", "LINK  PARCEL FILE · TAX", "LINK  BLIGHT · VACANT · LAND BANK", "READY  8 / 8 AGENTS"].forEach((l, j) =>
            txt(l, x + 22, y + 80 + j * 38, { f: "STM", sz: 15, c: j === 4 ? HOT : SOFT(0.78) }),
          );
        }
        // each row: time and the agent's full name, then up to two lines of what it did, with a hairline between rows
        rows.slice(0, 10).forEach((e, j) => {
          const ty = y + 78 + j * 68;
          const fresh = cur?.id === e.id;
          if (fresh) {
            X.fillStyle = "rgba(47,125,78,0.07)";
            X.fillRect(x + 12, ty - 14, w - 24, 62);
            X.fillStyle = GREEN;
            X.fillRect(x + 12, ty - 14, 2, 62);
          }
          txt(hhmm(new Date(e.created_at)), x + 22, ty, { f: "STM", sz: 14, c: SOFT(0.5) });
          txt(N[agentOf(e)].l, x + 82, ty, { sz: 15, w: 700, c: GOLD, ls: 2 });
          wrap((e.body ?? "").toUpperCase(), 30, 2).forEach((ln, k) => txt(ln, x + 82, ty + 20 + k * 18, { f: "STM", sz: 13, c: fresh ? BRIGHT : SOFT(0.78) }));
          if (j < Math.min(rows.length, 10) - 1) {
            X.fillStyle = FAINT;
            X.fillRect(x + 22, ty + 54, w - 44, 1);
          }
        });
        if (Math.floor(t * 2) % 2) {
          X.fillStyle = HOT;
          X.fillRect(x + 22, y + h - 30, 9, 14);
        }
        X.restore();
      }

      // telemetry, spread, agent load (real numbers)
      {
        const x = VW - 400, y = 100, w = 360;
        X.save();
        X.globalAlpha = on;
        frame(x, y, w, 330);
        txt("TELEMETRY", x + 22, y + 30, { sz: 20, w: 700, c: GOLD, ls: 4 });
        X.fillStyle = DIM;
        X.fillRect(x + 22, y + 48, w - 44, 1);
        const rows: [string, number, number, string?][] = [
          ["LEADS FOUND", st.leads, Math.max(st.leads, 1)],
          ["CONTACTS", st.buyers, Math.max(st.buyers, 1)],
          ["DEALS IN PIPELINE", st.activeDeals, Math.max(st.activeDeals, 1)],
          ["AGENTS ONLINE", 8, 8, "8 / 8"],
        ];
        rows.forEach(([l, v, max, label], j) => {
          const ty = y + 84 + j * 60;
          const val = Math.round(v * ease(ramp(t, 0.5, 2.5)));
          txt(l, x + 22, ty, { f: "STM", sz: 15, c: SOFT(0.66), ls: 1 });
          txt(label ?? String(val), x + w - 22, ty + 2, { sz: 36, w: 700, c: INK, al: "right" });
          X.fillStyle = FAINT;
          X.fillRect(x + 22, ty + 18, w - 150, 3);
          X.fillStyle = GOLD;
          X.fillRect(x + 22, ty + 18, ((w - 150) * val) / max || 0, 3);
        });
        // the agents' latest action, typed out (it swapped places with the ZIP spread, Elijah Dec 5)
        const y2 = y + 350;
        {
          const cx = x, cy = y2, cw = w, ch = 210;
          const a = cur && act ? ease(ramp(pt, 0, 0.45)) * (1 - ramp(pt, SHOW - 0.4, SHOW)) : 0;
          frame(cx, cy, cw, ch, { fill: "rgba(255,255,255,0.97)", stroke: a > 0 ? GOLD : DIM });
          if (cur && act && a > 0) {
            X.save();
            X.globalAlpha = a * on;
            txt(`${N[act].l} // ${cur.kind.toUpperCase()}`, cx + 22, cy + 30, { sz: 20, w: 700, c: HOT, ls: 3 });
            X.fillStyle = GOLD;
            X.fillRect(cx + 22, cy + 48, cw - 44, 1);
            const lines = [...wrap(cur.body ?? "", 30, 4), `${cur.address ?? ""} · ${hhmm(new Date(cur.created_at))}`];
            lines.forEach((ln, j) => {
              const ta = ramp(pt, 0.4 + j * 0.45, 0.4 + j * 0.45 + 0.35);
              if (ta <= 0) return;
              txt(ln.slice(0, Math.ceil(ln.length * ta)) + (ta < 1 ? "█" : ""), cx + 22, cy + 72 + j * 24, { f: "STM", sz: 15, c: j === lines.length - 1 ? HOT : INK });
            });
            X.fillStyle = DIM;
            X.fillRect(cx + 22, cy + ch - 14, cw - 44, 3);
            X.fillStyle = HOT;
            X.fillRect(cx + 22, cy + ch - 14, (cw - 44) * ramp(pt, 0, SHOW), 3);
            X.restore();
          } else {
            txt("AGENT FEED", cx + 22, cy + 30, { sz: 20, w: 700, c: GOLD, ls: 4 });
            X.fillStyle = DIM;
            X.fillRect(cx + 22, cy + 48, cw - 44, 1);
            txt("WAITING FOR THE NEXT ACTION", cx + 22, cy + 84, { f: "STM", sz: 14, c: SOFT(0.55), ls: 1 });
          }
        }
        const y3 = y2 + 230;
        frame(x, y3, w, 200);
        txt("AGENT LOAD · 7 DAYS", x + 22, y3 + 30, { sz: 20, w: 700, c: GOLD, ls: 3 });
        X.fillStyle = DIM;
        X.fillRect(x + 22, y3 + 48, w - 44, 1);
        const week = Date.now() - 7 * 864e5;
        const load: Record<string, number> = {};
        for (const e of evs) if (new Date(e.created_at).getTime() > week) load[agentOf(e)] = (load[agentOf(e)] ?? 0) + 1;
        const maxLoad = Math.max(1, ...Object.values(load));
        AG.forEach((id, j) => {
          const bx = x + 24 + j * 40, base = y3 + 168;
          const isAct = act === id;
          const lv = cl((load[id] ?? 0) / maxLoad * 0.85 + (isAct ? 0.15 * kick : 0.03 * kick * rnd(j + Math.floor(t * 2))), 0.04, 1);
          const hh = 100 * lv * on;
          for (let k = 0; k < 10; k++) {
            const sy = base - k * 10;
            X.fillStyle = k * 10 < hh ? (isAct ? (k > 7 ? BRIGHT : HOT) : "rgba(54,105,72,0.45)") : FAINT;
            X.fillRect(bx, sy - 7, 26, 7);
          }
          txt(N[id].l.slice(0, 3), bx + 13, base + 16, { f: "STM", sz: 12, c: isAct ? HOT : SOFT(0.62), al: "center" });
        });
        X.restore();
      }

      // daily cycle (real time of day, today's agent runs)
      {
        const y = H - 112, x0 = 440, x1 = VW - 440;
        X.save();
        X.globalAlpha = on;
        txt("DAILY CYCLE", x0, y - 30, { sz: 17, w: 700, c: GOLD, ls: 4 });
        if (new Date().getHours() >= 8) txt("06:00", x0, y + 60, { f: "STM", sz: 13, c: SOFT(0.55) });
        const nowHr = new Date().getHours() + new Date().getMinutes() / 60;
        if (nowHr < 20.5) txt("22:00", x1, y + 60, { f: "STM", sz: 13, c: SOFT(0.55), al: "right" });
        X.fillStyle = DIM;
        X.fillRect(x0, y + 28, x1 - x0, 1);
        const tx = (hr: number) => x0 + ((x1 - x0) * (cl(hr, 6, 22) - 6)) / 16;
        for (let hr = 6; hr <= 22; hr++) {
          X.fillStyle = DIM;
          X.fillRect(tx(hr), y + 22, 1, hr % 3 ? 6 : 12);
        }
        evs
          .filter((e) => new Date(e.created_at).toDateString() === today)
          .slice(0, 40)
          .forEach((e) => {
            const d = new Date(e.created_at);
            const px = tx(d.getHours() + d.getMinutes() / 60);
            X.fillStyle = cur?.id === e.id ? BRIGHT : HOT;
            X.save();
            X.translate(px, y + 28);
            X.rotate(Math.PI / 4);
            X.fillRect(-4, -4, 8, 8);
            X.restore();
          });
        const d = new Date();
        const cx = tx(d.getHours() + d.getMinutes() / 60);
        glow(() => {
          X.fillStyle = HOT;
          X.fillRect(cx - 1, y + 12, 2, 32);
        }, 12, HOT);
        X.fillStyle = HOT;
        X.beginPath();
        X.moveTo(cx - 6, y + 10);
        X.lineTo(cx + 6, y + 10);
        X.lineTo(cx, y + 18);
        X.closePath();
        X.fill();
        txt("NOW", cx, y + 60, { f: "STM", sz: 13, c: HOT, al: "center", ls: 2 });
        X.restore();
      }

      // flash when a brand-new event lands
      if (cur && pt < 0.25 && cur.id === evs[0]?.id) {
        X.fillStyle = `rgba(54,105,72,${0.10 * (1 - pt / 0.25)})`;
        X.fillRect(0, 0, VW, H);
      }
      // scanlines + vignette
      X.save();
      X.globalAlpha = 0.012;
      X.fillStyle = "#000";
      for (let yy = 0; yy < H; yy += 3) X.fillRect(0, yy, VW, 1);
      X.restore();
      const vg = X.createRadialGradient(VW / 2, H / 2, H * 0.35, VW / 2, H / 2, Math.max(H, VW / 2));
      vg.addColorStop(0, "rgba(0,0,0,0)");
      vg.addColorStop(1, "rgba(138,144,151,0.07)"); // faint edge only: ghost white stays the background
      X.fillStyle = vg;
      X.fillRect(0, 0, VW, H);

      X.save();
      // HUD corner brackets that breathe slowly
      const pulse = 0.65 + 0.35 * Math.sin(t * 1.6);
      // top brackets sit just under the silver plate
      const L = 46, o = 14, top = 78;
      glow(() => {
        X.strokeStyle = `rgba(47,125,78,${pulse})`;
        X.lineWidth = 3;
        for (const [cx, cy, sx, sy] of [[o, top, 1, 1], [VW - o, top, -1, 1], [o, H - o, 1, -1], [VW - o, H - o, -1, -1]] as const) {
          X.beginPath();
          X.moveTo(cx, cy + sy * L);
          X.lineTo(cx, cy);
          X.lineTo(cx + sx * L, cy);
          X.stroke();
        }
      }, 14, "rgba(47,125,78,0.8)");
      X.restore();
    };
    raf = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(raf);
      C.remove();
    };
  }, []);

  return <View ref={host as never} style={{ width: "100%", height, backgroundColor: BG, borderColor: "#9AA1A9", borderWidth: 1, borderRadius: 8, overflow: "hidden", boxShadow: "0 18px 40px -18px rgba(36,80,58,0.45), 0 2px 0 rgba(255,255,255,0.8) inset" }} />;
}
