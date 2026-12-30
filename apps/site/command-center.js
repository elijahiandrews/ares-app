(() => {
  // tools/site-command-center/react-shim.js
  var effects = [];
  var useRef = (v) => ({ current: v });
  var useEffect = (fn) => {
    effects.push(fn);
  };
  var h = (type, props) => ({ type, props });
  var View = "div";

  // apps/mobile/src/agentIdentity.ts
  var AGENT = {
    scout: {
      name: "Scout",
      tagline: "Always looking.",
      idle: "I read the county records for your ZIPs every day.",
      color: { light: "#08713F", dark: "#39FF88" },
      feather: "eye",
      mark: [[7, 15.5, 4], [17, 15.5, 4], "M5.5 11.8V6.8a1.8 1.8 0 0 1 3.6 0v4.7M18.5 11.8V6.8a1.8 1.8 0 0 0-3.6 0v4.7M9.1 9h5.8M11 15.5h2", [7, 15.5, 1, 1], [17, 15.5, 1, 1]]
    },
    pricer: {
      name: "Analyst",
      tagline: "Shows the math.",
      idle: "I value each house from dated county sales.",
      color: { light: "#006880", dark: "#2DE2FF" },
      feather: "bar-chart-2",
      mark: ["M3.5 3.5v17h17", "M7 16.5l3.5-4.5 3.2 2.6 5-6.8", [18.7, 7.8, 1.7, 1], [10.5, 12, 1.3, 1]]
    },
    offer: {
      name: "Offer",
      tagline: "Holds the line.",
      idle: "I work out your max offer. Nothing goes out until you say yes.",
      color: { light: "#6B6200", dark: "#E4FF3C" },
      feather: "tag",
      mark: ["M3.5 12.3V5.2a1.7 1.7 0 0 1 1.7-1.7h7.1l8 8a1.7 1.7 0 0 1 0 2.4l-6.4 6.4a1.7 1.7 0 0 1-2.4 0l-8-8z", [8, 8, 1.7, 1], "M11 13.5l3 3M13.5 11l3 3"]
    },
    matchmaker: {
      name: "Matchmaker",
      tagline: "Knows who is buying.",
      idle: "I show who bought nearby. I never contact them.",
      color: { light: "#6330C9", dark: "#B08CFF" },
      feather: "users",
      mark: [[8, 7.5, 3.2], [16, 7.5, 3.2], "M2.5 20.5c0-3.6 2.4-5.8 5.5-5.8 1.6 0 3 .6 4 1.7 1-1.1 2.4-1.7 4-1.7 3.1 0 5.5 2.2 5.5 5.8z", "M12 16.4v4.1"]
    },
    envoy: {
      name: "Envoy",
      tagline: "Drafts. Never sends.",
      idle: "I draft your replies. You send them.",
      color: { light: "#00695F", dark: "#4DFFE0" },
      feather: "send",
      mark: ["M21 3L2.8 10.3l6.9 2.9 2.9 6.9L21 3z", "M9.7 13.2L15 8.5", "M4 18.5l2.5-2.5M7.5 21l1.5-1.5"]
    },
    logger: {
      name: "Logger",
      tagline: "Writes it all down.",
      idle: "I write your morning brief.",
      color: { light: "#4A6500", dark: "#B4FF5C" },
      feather: "book-open",
      mark: ["M6 3.5h10.5A1.5 1.5 0 0 1 18 5v14a1.5 1.5 0 0 1-1.5 1.5H6z", "M6 3.5v17M9.5 8h5M9.5 11.5h5M9.5 15h3", "M3.5 7h3.5M3.5 12h3.5M3.5 17h3.5"]
    },
    auditor: {
      name: "Auditor",
      tagline: "Catches what slipped.",
      idle: "I check your deals for anything that slipped.",
      color: { light: "#A8246B", dark: "#FF7AC8" },
      feather: "search",
      mark: [[10.5, 10.5, 6.8], "M15.5 15.5L21 21", "M7.3 10.7l2.3 2.3 4-4.5"]
    },
    closer: {
      name: "Closer",
      tagline: "Checklists, never contracts.",
      idle: "I build your closing checklist once an offer is accepted.",
      color: { light: "#3A4FB0", dark: "#8FA8FF" },
      feather: "key",
      mark: [[8, 16, 4.5], [8, 16, 1.3, 1], "M11.3 12.7L20.5 3.5M16.5 7.5l3 3M13.8 10.2l2.5 2.5"]
    }
  };
  var agentKey = (a) => a && a in AGENT ? a : "logger";

  // apps/mobile/src/screens/web/AgentNetwork.tsx
  var W = 1920;
  var H = 1080;
  var GOLD = "#366948";
  var HOT = "#24503A";
  var DIM = "rgba(138,144,151,0.55)";
  var FAINT = "rgba(138,144,151,0.18)";
  var INK = "#1B1F1D";
  var BG = "#F8F8FF";
  var RED = "#8B1A1F";
  var GREEN = "#2F7D4E";
  var SOFT = (a) => `rgba(27,31,29,${a})`;
  var BRIGHT = "#0E3A24";
  var cl = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  var ease = (v) => {
    v = cl(v);
    return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2;
  };
  var ramp = (t, a, b) => cl((t - a) / (b - a));
  var frac = (v) => v - Math.floor(v);
  var rnd = (s) => {
    const x = Math.sin(s * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  var N = {
    sales: { x: 580, y: 230, l: "COUNTY SALES", k: "src" },
    parcel: { x: 580, y: 390, l: "PARCEL + TAX", k: "src" },
    blight: { x: 580, y: 560, l: "BLIGHT \xB7 VACANT", k: "src" },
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
    texts: { x: 1340, y: 420, l: "TEXT \xB7 EMAIL", k: "out" },
    phone: { x: 1340, y: 600, l: "YOUR PHONE", k: "out" },
    title: { x: 1340, y: 815, l: "TITLE \xB7 DOCS", k: "out" }
  };
  var AG = ["scout", "pricer", "offer", "matchmaker", "envoy", "logger", "auditor", "closer"];
  function route(a, b) {
    const A = N[a], B = N[b], dx = B.x - A.x, dy = B.y - A.y, sx = Math.sign(dx) || 1, sy = Math.sign(dy) || 1;
    if (Math.abs(dx) >= Math.abs(dy)) {
      const h2 = (Math.abs(dx) - Math.abs(dy)) / 2;
      return [[A.x, A.y], [A.x + sx * h2, A.y], [A.x + sx * (h2 + Math.abs(dy)), B.y], [B.x, B.y]];
    }
    const v = (Math.abs(dy) - Math.abs(dx)) / 2;
    return [[A.x, A.y], [A.x, A.y + sy * v], [B.x, A.y + sy * (v + Math.abs(dx))], [B.x, B.y]];
  }
  var EDGES = [
    ["sales", "scout"],
    ["parcel", "scout"],
    ["blight", "scout"],
    ["landbank", "scout"],
    ["sales", "pricer"],
    ["scout", "pricer"],
    ["pricer", "offer"],
    ["offer", "matchmaker"],
    ["matchmaker", "envoy"],
    ["envoy", "logger"],
    ["logger", "auditor"],
    ["auditor", "closer"],
    ["matchmaker", "buyers"],
    ["envoy", "texts"],
    ["envoy", "phone"],
    ["phone", "logger"],
    ["texts", "logger"],
    ["closer", "title"],
    ...AG.map((a) => [a, "core"])
  ].map(([a, b], i) => {
    const p = route(a, b);
    let L = 0;
    const seg = [];
    for (let j = 1; j < p.length; j++) {
      const d = Math.hypot(p[j][0] - p[j - 1][0], p[j][1] - p[j - 1][1]);
      seg.push(d);
      L += d;
    }
    return { a, b, p, seg, L, i };
  });
  var FLOWS = {
    scout: [["sales", "scout"], ["parcel", "scout"], ["blight", "scout"], ["landbank", "scout"]],
    pricer: [["scout", "pricer"], ["sales", "pricer"]],
    offer: [["pricer", "offer"]],
    matchmaker: [["offer", "matchmaker"], ["matchmaker", "buyers"]],
    envoy: [["matchmaker", "envoy"], ["envoy", "texts"], ["envoy", "phone"]],
    logger: [["envoy", "logger"], ["phone", "logger"], ["texts", "logger"]],
    auditor: [["logger", "auditor"]],
    closer: [["auditor", "closer"], ["closer", "title"]]
  };
  function along(e, f) {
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
  var agentOf = (e) => e.agent && AG.includes(e.agent) ? e.agent : "logger";
  var hhmm = (d) => d.toTimeString().slice(0, 5);
  var money = (n) => n == null ? "\u2014" : n >= 1e3 ? `$${Math.round(n / 1e3)}K` : `$${n}`;
  function wrap(s, n, max) {
    const words = s.toUpperCase().split(/\s+/);
    const out = [];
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
  function AgentNetwork({ events, stats, height }) {
    const host = useRef(null);
    const data = useRef({ events, stats });
    data.current = { events, stats };
    const show = useRef({ ev: null, at: 0, idx: 0, seen: null });
    useEffect(() => {
      if (!document.getElementById("ares-fonts")) {
        const l = document.createElement("link");
        l.id = "ares-fonts";
        l.rel = "stylesheet";
        l.href = "https://fonts.googleapis.com/css2?family=Rajdhani:wght@500;600;700&family=Share+Tech+Mono&display=swap";
        document.head.appendChild(l);
      }
      const root = host.current;
      const C = document.createElement("canvas");
      C.style.width = "100%";
      C.style.height = "100%";
      C.style.display = "block";
      root.appendChild(C);
      const X = C.getContext("2d");
      const hexPath = (g, cx, cy, r, rot = Math.PI / 6) => {
        g.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = rot + k * Math.PI / 3;
          g[k ? "lineTo" : "moveTo"](cx + r * Math.cos(a), cy + r * Math.sin(a));
        }
        g.closePath();
      };
      const hexL = document.createElement("canvas");
      hexL.width = W * 2;
      hexL.height = H;
      {
        const g = hexL.getContext("2d");
        const r = 26, hw = Math.sqrt(3) * r;
        g.strokeStyle = "rgba(138,144,151,0.11)";
        g.lineWidth = 1;
        for (let row = -1; row < H / (r * 1.5) + 1; row++)
          for (let col = -1; col < W * 2 / hw + 1; col++) {
            hexPath(g, col * hw + (row % 2 ? hw / 2 : 0), row * r * 1.5, r);
            g.stroke();
          }
      }
      const txt = (s, x, y, o = {}) => {
        const { f = "Rajdhani", w = 600, sz = 18, c = INK, al = "left", ls = 0, a = 1 } = o;
        X.save();
        X.globalAlpha *= a;
        X.font = `${w} ${sz}px ${f === "STM" ? "'Share Tech Mono', monospace" : "Rajdhani, sans-serif"}`;
        X.fillStyle = c;
        X.textAlign = al;
        X.textBaseline = "middle";
        X.letterSpacing = ls + "px";
        X.fillText(s, x, y);
        X.restore();
      };
      const silver = (x0, y0, x1, y1) => {
        const g = X.createLinearGradient(x0, y0, x1, y1);
        g.addColorStop(0, "#F4F5F7");
        g.addColorStop(0.22, "#A9AFB6");
        g.addColorStop(0.45, "#E7E9EC");
        g.addColorStop(0.7, "#8C939B");
        g.addColorStop(1, "#D9DCE0");
        return g;
      };
      const frame = (x, y, w, h2, o = {}) => {
        const { cut = 14, fill = "rgba(255,255,255,0.88)", stroke = DIM } = o;
        X.save();
        X.beginPath();
        X.moveTo(x + cut, y);
        X.lineTo(x + w, y);
        X.lineTo(x + w, y + h2 - cut);
        X.lineTo(x + w - cut, y + h2);
        X.lineTo(x, y + h2);
        X.lineTo(x, y + cut);
        X.closePath();
        X.fillStyle = fill;
        X.fill();
        X.strokeStyle = stroke === DIM ? silver(x, y, x + w, y + h2) : stroke;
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
        X.moveTo(x + w - 50, y + h2);
        X.lineTo(x + w - cut, y + h2);
        X.lineTo(x + w, y + h2 - cut);
        X.lineTo(x + w, y + h2 - cut - 18);
        X.stroke();
        X.restore();
      };
      const glow = (fn, blur, col) => {
        X.save();
        X.shadowBlur = blur;
        X.shadowColor = col;
        fn();
        X.restore();
      };
      const polyPart = (e, f0, f1) => {
        X.beginPath();
        const n = 24;
        for (let k = 0; k <= n; k++) {
          const [px, py] = along(e, f0 + (f1 - f0) * k / n);
          X[k ? "lineTo" : "moveTo"](px, py);
        }
      };
      const packet = (e, f, hot, small = false) => {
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
          const [px, py] = along(e, Math.max(0, f - back) + back * k / 8);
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
      const SHOW = 6.5;
      const render = (now) => {
        var _a, _b, _c, _d, _e, _f, _g, _h, _i;
        raf = requestAnimationFrame(render);
        if (now - last < 33) return;
        last = now;
        const rect = C.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const bw = Math.round(rect.width * dpr), bh = Math.round(rect.height * dpr);
        if (C.width !== bw || C.height !== bh) {
          C.width = bw;
          C.height = bh;
        }
        const s = Math.min(bw / W, bh / H);
        const VW = Math.min(W * 2, Math.max(W, bw / s));
        const dx = (VW - W) / 2;
        const ox = (bw - VW * s) / 2, oy = (bh - H * s) / 2;
        const t = (now - t0) / 1e3;
        const { events: evs, stats: st } = data.current;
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
          sh.ev = recent.length ? recent[sh.idx = (sh.idx + (sh.ev ? 1 : 0)) % recent.length] : null;
          sh.at = t;
        }
        const cur = sh.ev;
        const act = cur ? agentOf(cur) : null;
        const pt = cur ? t - sh.at : 0;
        const kick = Math.exp(-frac(t * 2) * 7);
        X.setTransform(1, 0, 0, 1, 0, 0);
        X.fillStyle = BG;
        X.fillRect(0, 0, bw, bh);
        X.setTransform(s, 0, 0, s, ox, oy);
        const on = ease(ramp(t, 0, 1.2));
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
          const sx2 = (t * 14 + k * 420) % (VW + 380) - 300;
          X.beginPath();
          X.moveTo(sx2, 0);
          X.lineTo(sx2 + 60, 0);
          X.lineTo(sx2 - 480, H);
          X.lineTo(sx2 - 540, H);
          X.closePath();
          X.fill();
        }
        X.restore();
        X.save();
        X.translate(dx, 0);
        const flows = act ? (_a = FLOWS[act]) != null ? _a : [] : [];
        EDGES.forEach((e, i) => {
          const rev = ease(ramp(t, 0.2 + i * 0.04, 1 + i * 0.04));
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
              const f = frac((t + i % 4 * 0.5) / 2) * 2;
              if (f < 1) packet(e, f, false);
            }
          } else if (act === e.a) for (let k = 0; k < 2; k++) packet(e, frac(t * 2 + k / 2), true, true);
        });
        const todayCount = {};
        const today = (/* @__PURE__ */ new Date()).toDateString();
        for (const e of evs) if (new Date(e.created_at).toDateString() === today) todayCount[agentOf(e)] = ((_b = todayCount[agentOf(e)]) != null ? _b : 0) + 1;
        Object.entries(N).forEach(([id, n], idx) => {
          var _a2, _b2;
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
              const a = k / 60 * Math.PI * 2, l = k % 5 ? 5 : 12;
              X.strokeStyle = k % 5 ? DIM : GOLD;
              X.lineWidth = 1;
              X.beginPath();
              X.moveTo(Math.cos(a) * 120, Math.sin(a) * 120);
              X.lineTo(Math.cos(a) * (120 - l), Math.sin(a) * (120 - l));
              X.stroke();
            }
            X.restore();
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
            AG.forEach((ag, j) => {
              var _a3;
              const a0 = -Math.PI / 2 + j / AG.length * Math.PI * 2 + 0.06;
              const a1 = a0 + Math.PI * 2 / AG.length - 0.12;
              const on2 = ((_a3 = todayCount[ag]) != null ? _a3 : 0) > 0 || act === ag;
              const draw = () => {
                X.strokeStyle = on2 ? act === ag ? HOT : GREEN : "rgba(138,144,151,0.28)";
                X.lineWidth = 6;
                X.lineCap = "butt";
                X.beginPath();
                X.arc(0, 0, 104, a0, a1);
                X.stroke();
              };
              if (on2) glow(draw, 10 + 6 * Math.sin(t * 2 + j), "rgba(47,125,78,0.7)");
              else draw();
            });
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
            for (let k = 0; k < 6; k++) {
              const a = k / 6 * Math.PI * 2 + Math.PI / 6;
              X.strokeStyle = k % 2 ? DIM : GOLD;
              X.lineWidth = 1.5;
              X.beginPath();
              X.moveTo(Math.cos(a) * 58, Math.sin(a) * 58);
              X.lineTo(Math.cos(a) * 66, Math.sin(a) * 66);
              X.stroke();
            }
            ["N", "E", "S", "W"].forEach((m, j) => {
              const a = -Math.PI / 2 + j * Math.PI / 2;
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
            const busy = ((_a2 = todayCount[id]) != null ? _a2 : 0) > 0;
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
            const c = (_b2 = todayCount[id]) != null ? _b2 : 0;
            if (c) txt(`${c} TODAY`, n.x, ly + (above ? -22 : 22), { f: "STM", sz: 15, c: RED, al: "center", ls: 1, a: sc });
            return;
          }
          const left = n.k === "src";
          const isHot = flows.some((f) => f.includes(id));
          const w = 168, h2 = 42, bx = left ? n.x - w : n.x;
          X.save();
          X.globalAlpha = sc;
          frame(bx, n.y - h2 / 2, w, h2, { cut: 10, fill: isHot ? "#E3F0E8" : "#FFFFFF", stroke: isHot ? GOLD : DIM });
          txt(n.l, bx + (left ? w - 12 : 12), n.y, { sz: 16, w: 700, c: isHot ? HOT : INK, al: left ? "right" : "left", ls: 2 });
          X.fillStyle = isHot ? HOT : GOLD;
          X.fillRect(left ? n.x - 4 : n.x, n.y - 4, 8, 8);
          X.restore();
          txt(left ? "SOURCE" : "OUTPUT", bx + (left ? w : 0), n.y - h2 / 2 - 11, { f: "STM", sz: 12, c: RED, al: left ? "right" : "left", ls: 2, a: sc });
        });
        {
          const w = 400, h2 = 128, x = 960 - w / 2, y = 636;
          X.save();
          X.globalAlpha = on;
          frame(x, y, w, h2, { cut: 10 });
          txt(`${(_c = st.zips[0]) != null ? _c : ""} SPREAD`.trim(), x + 20, y + 24, { sz: 18, w: 700, c: GOLD, ls: 4 });
          txt("COUNTY SALES", x + w - 20, y + 25, { f: "STM", sz: 11, c: SOFT(0.5), al: "right", ls: 1 });
          X.fillStyle = DIM;
          X.fillRect(x + 20, y + 40, w - 40, 1);
          const grow = ease(ramp(t, 1, 3));
          const topV = Math.max((_d = st.fixedUp) != null ? _d : 0, (_e = st.asIs) != null ? _e : 0, 1);
          [["AS-IS", st.asIs, SOFT(0.72)], ["FIXED UP", st.fixedUp, HOT]].forEach(([l, v, c], j) => {
            const by = y + 64 + j * 36;
            txt(l, x + 20, by, { f: "STM", sz: 13, c: SOFT(0.66), ls: 1 });
            X.fillStyle = FAINT;
            X.fillRect(x + 110, by - 5, w - 240, 10);
            X.fillStyle = c;
            X.fillRect(x + 110, by - 5, (w - 240) * (v != null ? v : 0) / topV * grow, 10);
            txt(money(v == null ? null : Math.round(v * grow)), x + w - 20, by + 1, { sz: 22, w: 700, c, al: "right" });
          });
          X.restore();
        }
        X.restore();
        X.save();
        X.globalAlpha = on;
        const plate = X.createLinearGradient(0, 0, 0, 64);
        plate.addColorStop(0, "#FBFBFC");
        plate.addColorStop(0.35, "#DADDE1");
        plate.addColorStop(0.6, "#EEF0F2");
        plate.addColorStop(1, "#BCC1C7");
        X.fillStyle = plate;
        X.fillRect(0, 0, VW, 64);
        for (let yy = 1; yy < 64; yy += 2) {
          X.fillStyle = `rgba(${yy % 4 ? "255,255,255" : "27,31,29"},${yy % 4 ? 0.18 : 0.035})`;
          X.fillRect(0, yy, VW, 1);
        }
        const sx = t * 60 % (VW + 600) - 300;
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
        X.save();
        X.font = "700 34px Rajdhani, sans-serif";
        X.letterSpacing = "5px";
        const nameW = X.measureText("ACQ.DESK").width;
        X.restore();
        txt("ACQ.DESK", 76, 33, { sz: 34, w: 700, c: INK, ls: 5 });
        const measure = (s2, sz, ls) => {
          X.save();
          X.font = `700 ${sz}px Rajdhani, sans-serif`;
          X.letterSpacing = `${ls}px`;
          const w = X.measureText(s2).width;
          X.restore();
          return w;
        };
        const tagX = 76 + nameW + 22, tag = "AGENTIC REAL ESTATE SOFTWARE";
        const tagEnd = tagX + measure(tag, 21, 4);
        const zipsAll = st.zips.length ? "ZIP " + st.zips.slice(0, 3).join(" \xB7 ") : "SET YOUR ZIPS";
        const zipsShort = st.zips.length ? "ZIP " + st.zips[0] + (st.zips.length > 1 ? ` +${st.zips.length - 1}` : "") : "SET YOUR ZIPS";
        const locRight = VW - 360, gap = 44;
        const locs = [`DEAL DESK  //  ${zipsAll}`, `DEAL DESK  //  ${zipsShort}`, zipsShort];
        const loc = locs.find((l) => locRight - measure(l, 22, 4) >= tagEnd + gap);
        if (loc) txt(tag, tagX, 34, { sz: 21, w: 700, c: INK, ls: 4 });
        txt(loc != null ? loc : locs[1], locRight, 34, { sz: 22, w: 700, c: INK, al: "right", ls: 4 });
        const blink = Math.floor(t * 2) % 2;
        X.fillStyle = blink ? GREEN : "rgba(47,125,78,0.3)";
        X.beginPath();
        X.arc(VW - 318, 33, 6, 0, 7);
        X.fill();
        txt("LIVE", VW - 302, 34, { f: "STM", sz: 20, c: INK, ls: 2 });
        txt((/* @__PURE__ */ new Date()).toTimeString().slice(0, 8), VW - 36, 34, { f: "STM", sz: 30, c: INK, al: "right", ls: 2 });
        X.restore();
        {
          const x = 40, y = 100, w = 360, h2 = 780;
          X.save();
          X.globalAlpha = on;
          frame(x, y, w, h2);
          txt("SYSTEM LOG", x + 22, y + 30, { sz: 20, w: 700, c: GOLD, ls: 4 });
          txt("LIVE", x + w - 22, y + 30, { f: "STM", sz: 14, c: HOT, al: "right", ls: 2 });
          X.fillStyle = DIM;
          X.fillRect(x + 22, y + 48, w - 44, 1);
          const rows = evs.slice(0, 10);
          if (!rows.length) {
            ["CORE ONLINE", "LINK  COUNTY SALES", "LINK  PARCEL FILE \xB7 TAX", "LINK  BLIGHT \xB7 VACANT \xB7 LAND BANK", "READY  8 / 8 AGENTS"].forEach(
              (l, j) => txt(l, x + 22, y + 80 + j * 38, { f: "STM", sz: 15, c: j === 4 ? HOT : SOFT(0.78) })
            );
          }
          rows.slice(0, 10).forEach((e, j) => {
            var _a2;
            const ty = y + 78 + j * 68;
            const fresh = (cur == null ? void 0 : cur.id) === e.id;
            if (fresh) {
              X.fillStyle = "rgba(47,125,78,0.07)";
              X.fillRect(x + 12, ty - 14, w - 24, 62);
              X.fillStyle = GREEN;
              X.fillRect(x + 12, ty - 14, 2, 62);
            }
            txt(hhmm(new Date(e.created_at)), x + 22, ty, { f: "STM", sz: 14, c: SOFT(0.5) });
            txt(N[agentOf(e)].l, x + 82, ty, { sz: 15, w: 700, c: GOLD, ls: 2 });
            wrap(((_a2 = e.body) != null ? _a2 : "").toUpperCase(), 30, 2).forEach((ln, k) => txt(ln, x + 82, ty + 20 + k * 18, { f: "STM", sz: 13, c: fresh ? BRIGHT : SOFT(0.78) }));
            if (j < Math.min(rows.length, 10) - 1) {
              X.fillStyle = FAINT;
              X.fillRect(x + 22, ty + 54, w - 44, 1);
            }
          });
          if (Math.floor(t * 2) % 2) {
            X.fillStyle = HOT;
            X.fillRect(x + 22, y + h2 - 30, 9, 14);
          }
          X.restore();
        }
        {
          const x = VW - 400, y = 100, w = 360;
          X.save();
          X.globalAlpha = on;
          frame(x, y, w, 330);
          txt("TELEMETRY", x + 22, y + 30, { sz: 20, w: 700, c: GOLD, ls: 4 });
          X.fillStyle = DIM;
          X.fillRect(x + 22, y + 48, w - 44, 1);
          const rows = [
            ["LEADS FOUND", st.leads, Math.max(st.leads, 1)],
            ["CONTACTS", st.buyers, Math.max(st.buyers, 1)],
            ["DEALS IN PIPELINE", st.activeDeals, Math.max(st.activeDeals, 1)],
            ["AGENTS ONLINE", 8, 8, "8 / 8"]
          ];
          rows.forEach(([l, v, max, label], j) => {
            const ty = y + 84 + j * 60;
            const val = Math.round(v * ease(ramp(t, 0.5, 2.5)));
            txt(l, x + 22, ty, { f: "STM", sz: 15, c: SOFT(0.66), ls: 1 });
            txt(label != null ? label : String(val), x + w - 22, ty + 2, { sz: 36, w: 700, c: INK, al: "right" });
            X.fillStyle = FAINT;
            X.fillRect(x + 22, ty + 18, w - 150, 3);
            X.fillStyle = GOLD;
            X.fillRect(x + 22, ty + 18, (w - 150) * val / max || 0, 3);
          });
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
              const lines = [...wrap((_f = cur.body) != null ? _f : "", 30, 4), `${(_g = cur.address) != null ? _g : ""} \xB7 ${hhmm(new Date(cur.created_at))}`];
              lines.forEach((ln, j) => {
                const ta = ramp(pt, 0.4 + j * 0.45, 0.4 + j * 0.45 + 0.35);
                if (ta <= 0) return;
                txt(ln.slice(0, Math.ceil(ln.length * ta)) + (ta < 1 ? "\u2588" : ""), cx + 22, cy + 72 + j * 24, { f: "STM", sz: 15, c: j === lines.length - 1 ? HOT : INK });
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
          txt("AGENT LOAD \xB7 7 DAYS", x + 22, y3 + 30, { sz: 20, w: 700, c: GOLD, ls: 3 });
          X.fillStyle = DIM;
          X.fillRect(x + 22, y3 + 48, w - 44, 1);
          const week = Date.now() - 7 * 864e5;
          const load = {};
          for (const e of evs) if (new Date(e.created_at).getTime() > week) load[agentOf(e)] = ((_h = load[agentOf(e)]) != null ? _h : 0) + 1;
          const maxLoad = Math.max(1, ...Object.values(load));
          AG.forEach((id, j) => {
            var _a2;
            const bx = x + 24 + j * 40, base = y3 + 168;
            const isAct = act === id;
            const lv = cl(((_a2 = load[id]) != null ? _a2 : 0) / maxLoad * 0.85 + (isAct ? 0.15 * kick : 0.03 * kick * rnd(j + Math.floor(t * 2))), 0.04, 1);
            const hh = 100 * lv * on;
            for (let k = 0; k < 10; k++) {
              const sy = base - k * 10;
              X.fillStyle = k * 10 < hh ? isAct ? k > 7 ? BRIGHT : HOT : "rgba(54,105,72,0.45)" : FAINT;
              X.fillRect(bx, sy - 7, 26, 7);
            }
            txt(N[id].l.slice(0, 3), bx + 13, base + 16, { f: "STM", sz: 12, c: isAct ? HOT : SOFT(0.62), al: "center" });
          });
          X.restore();
        }
        {
          const y = H - 112, x0 = 440, x1 = VW - 440;
          X.save();
          X.globalAlpha = on;
          txt("DAILY CYCLE", x0, y - 30, { sz: 17, w: 700, c: GOLD, ls: 4 });
          if ((/* @__PURE__ */ new Date()).getHours() >= 8) txt("06:00", x0, y + 60, { f: "STM", sz: 13, c: SOFT(0.55) });
          const nowHr = (/* @__PURE__ */ new Date()).getHours() + (/* @__PURE__ */ new Date()).getMinutes() / 60;
          if (nowHr < 20.5) txt("22:00", x1, y + 60, { f: "STM", sz: 13, c: SOFT(0.55), al: "right" });
          X.fillStyle = DIM;
          X.fillRect(x0, y + 28, x1 - x0, 1);
          const tx = (hr) => x0 + (x1 - x0) * (cl(hr, 6, 22) - 6) / 16;
          for (let hr = 6; hr <= 22; hr++) {
            X.fillStyle = DIM;
            X.fillRect(tx(hr), y + 22, 1, hr % 3 ? 6 : 12);
          }
          evs.filter((e) => new Date(e.created_at).toDateString() === today).slice(0, 40).forEach((e) => {
            const d2 = new Date(e.created_at);
            const px = tx(d2.getHours() + d2.getMinutes() / 60);
            X.fillStyle = (cur == null ? void 0 : cur.id) === e.id ? BRIGHT : HOT;
            X.save();
            X.translate(px, y + 28);
            X.rotate(Math.PI / 4);
            X.fillRect(-4, -4, 8, 8);
            X.restore();
          });
          const d = /* @__PURE__ */ new Date();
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
        if (cur && pt < 0.25 && cur.id === ((_i = evs[0]) == null ? void 0 : _i.id)) {
          X.fillStyle = `rgba(54,105,72,${0.1 * (1 - pt / 0.25)})`;
          X.fillRect(0, 0, VW, H);
        }
        X.save();
        X.globalAlpha = 0.012;
        X.fillStyle = "#000";
        for (let yy = 0; yy < H; yy += 3) X.fillRect(0, yy, VW, 1);
        X.restore();
        const vg = X.createRadialGradient(VW / 2, H / 2, H * 0.35, VW / 2, H / 2, Math.max(H, VW / 2));
        vg.addColorStop(0, "rgba(0,0,0,0)");
        vg.addColorStop(1, "rgba(138,144,151,0.07)");
        X.fillStyle = vg;
        X.fillRect(0, 0, VW, H);
        X.save();
        const pulse = 0.65 + 0.35 * Math.sin(t * 1.6);
        const L = 46, o = 14, top = 78;
        glow(() => {
          X.strokeStyle = `rgba(47,125,78,${pulse})`;
          X.lineWidth = 3;
          for (const [cx, cy, sx2, sy] of [[o, top, 1, 1], [VW - o, top, -1, 1], [o, H - o, 1, -1], [VW - o, H - o, -1, -1]]) {
            X.beginPath();
            X.moveTo(cx, cy + sy * L);
            X.lineTo(cx, cy);
            X.lineTo(cx + sx2 * L, cy);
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
    return /* @__PURE__ */ h(View, { ref: host, style: { width: "100%", height, backgroundColor: BG, borderColor: "#9AA1A9", borderWidth: 1, borderRadius: 8, overflow: "hidden", boxShadow: "0 18px 40px -18px rgba(36,80,58,0.45), 0 2px 0 rgba(255,255,255,0.8) inset" } });
  }

  // tools/site-command-center/entry.js
  window.mountCommandCenter = function(el, events, stats) {
    const out = AgentNetwork({ events, stats, height: "100%" });
    out.props.ref.current = el;
    return effects.pop()();
  };
})();
