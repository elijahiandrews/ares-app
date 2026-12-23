import { CARD_PROMISE, CARD_SITE, type CardPart, type ShareCard } from "@ares/engine/src/shareCard";

export type ShareResult = "shared" | "saved" | "cancelled";

// The card is a picture drawn in the browser from the deal's saved numbers. Nothing is uploaded or stored:
// it goes to the device's share sheet, or is saved as a file with the caption copied.
// Always the light look, like the command center visual, so a card looks the same whoever made it.
const W = 1080;
const H = 1350; // 4:5, the tallest shape Instagram shows whole; fine on X and in a text
const INK = "#1B1F1D";
const MUTED = "#5F666D";
const GREEN = "#366948";
const SAGE = "#C7D3BB";
const PAGE = "#F8F8FF";
const FONT = `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
const FILL: Record<CardPart["key"], string> = { offer: GREEN, repairs: SAGE, held: "#FFFFFF" };

function rounded(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** The logo: same shapes and colors as LogoMark.web.tsx (a 512 box scaled to `size`). */
function mark(g: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const k = size / 512;
  g.save();
  g.translate(x, y);
  g.scale(k, k);
  g.fillStyle = GREEN;
  g.beginPath();
  g.arc(256, 256, 256, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = "#F4F3EE";
  g.lineWidth = 37;
  g.lineJoin = "miter";
  g.beginPath();
  g.moveTo(124, 352);
  g.lineTo(256, 125);
  g.lineTo(388, 352);
  g.stroke();
  g.fillStyle = "#CACDD2";
  g.fillRect(222, 279, 68, 85);
  g.restore();
}

/** Text that breaks onto new lines at `max` wide. Returns the y under the last line. */
function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, max: number, lineHeight: number) {
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && g.measureText(next).width > max) {
      g.fillText(line, x, y);
      y += lineHeight;
      line = word;
    } else line = next;
  }
  if (line) g.fillText(line, x, y);
  return y + lineHeight;
}

export function drawCard(card: ShareCard): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  g.textBaseline = "alphabetic";

  g.fillStyle = PAGE;
  g.fillRect(0, 0, W, H);
  const pad = 56;
  g.fillStyle = "#FFFFFF";
  rounded(g, pad, pad, W - pad * 2, H - pad * 2, 56);
  g.fill();
  g.strokeStyle = "#E3E5EA";
  g.lineWidth = 2;
  g.stroke();

  const x = pad + 64;
  const right = W - pad - 64;
  const wide = right - x;

  // the name
  mark(g, x, pad + 64, 84);
  g.font = `700 46px ${FONT}`;
  g.fillStyle = INK;
  g.fillText("Acq.", x + 108, pad + 122);
  g.fillStyle = GREEN;
  g.fillText("Desk", x + 108 + g.measureText("Acq.").width, pad + 122);

  // the max offer
  g.fillStyle = MUTED;
  g.font = `600 44px ${FONT}`;
  g.fillText(card.label, x, 372);
  g.fillStyle = INK;
  let size = 190;
  do {
    g.font = `800 ${size}px ${FONT}`;
    size -= 8;
  } while (g.measureText(card.amount).width > wide && size > 80);
  g.fillText(card.amount, x - 6, 560);

  // the bar: the fixed-up value, split into its parts
  const total = card.parts.reduce((s, p) => s + p.value, 0);
  const gap = 8;
  const barY = 636;
  const barH = 44;
  let bx = x;
  const room = wide - gap * (card.parts.length - 1);
  card.parts.forEach((p) => {
    const w = Math.max(14, (p.value / total) * room);
    g.fillStyle = FILL[p.key];
    rounded(g, bx, barY, w, barH, 14);
    g.fill();
    if (p.key === "held") {
      g.strokeStyle = SAGE;
      g.lineWidth = 3;
      g.stroke();
    }
    bx += w + gap;
  });

  // the figures
  let y = 780;
  const row = (label: string, amount: string, key?: CardPart["key"]) => {
    if (key) {
      g.fillStyle = FILL[key];
      rounded(g, x, y - 28, 30, 30, 8);
      g.fill();
      if (key === "held") {
        g.strokeStyle = SAGE;
        g.lineWidth = 3;
        g.stroke();
      }
    }
    g.font = `500 40px ${FONT}`;
    g.fillStyle = MUTED;
    g.textAlign = "left";
    g.fillText(label, key ? x + 50 : x, y);
    g.font = `700 40px ${FONT}`;
    g.fillStyle = INK;
    g.textAlign = "right";
    g.fillText(amount, right, y);
    g.textAlign = "left";
    y += 74;
  };
  row("Fixed-up value", card.value);
  for (const p of card.parts) if (p.key !== "offer") row(p.label, p.amount, p.key);

  g.strokeStyle = "#E3E5EA";
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(x, y - 24);
  g.lineTo(right, y - 24);
  g.stroke();

  g.font = `500 34px ${FONT}`;
  g.fillStyle = MUTED;
  y = wrap(g, card.basis, x, y + 40, wide, 46);

  // the foot
  const foot = H - pad - 64;
  g.font = `500 32px ${FONT}`;
  g.fillStyle = MUTED;
  g.fillText(CARD_PROMISE, x, foot - 56);
  g.font = `700 40px ${FONT}`;
  g.fillStyle = GREEN;
  g.fillText(CARD_SITE, x, foot);
  return c;
}

const toBlob = (c: HTMLCanvasElement) => new Promise<Blob | null>((done) => c.toBlob(done, "image/png"));

/** Draw the card and hand it to the share sheet; where the browser can't share a picture, save it and copy the caption. */
export async function shareDealCard(card: ShareCard): Promise<ShareResult> {
  const blob = await toBlob(drawCard(card));
  if (!blob) throw new Error("This browser couldn't draw the card.");
  const file = new File([blob], "acqdesk-deal-card.png", { type: "image/png" });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], text: card.caption });
      return "shared";
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return "cancelled";
      // the share sheet failed for another reason: fall through and save the file
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  try {
    await navigator.clipboard?.writeText(card.caption);
  } catch {
    // no clipboard access: the picture is still saved
  }
  return "saved";
}
