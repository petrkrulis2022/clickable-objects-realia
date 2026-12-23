// Draws an explanation slide (lesson-gen's ExplainSlide) as a 1920 × 1080 picture in the site's look: warm paper,
// navy ink, brand blue; *starred* words in blue. Every layout shrinks its text until it fits. Text only, drawn on
// a canvas: nothing from the AI is ever put on the page as HTML.
import { richRuns, type ExplainSlide } from "@vennmeet/lesson-gen";

export const SLIDE_W = 1920;
export const SLIDE_H = 1080;
const PAPER = "#f6f4ef";
const INK = "#121829";
const SOFT = "#4b5265";
const MUTED = "#8a90a0";
const BLUE = "#2f62e8";
const RED = "#b23b3b";
const GREEN = "#1f8a4c";
const LINE = "#e2ddd2";
const FONT = 'Manrope, "Segoe UI", system-ui, sans-serif';
const X0 = 110;
const RIGHT = SLIDE_W - 110;
const BOTTOM = SLIDE_H - 90;

type Ctx = CanvasRenderingContext2D;
interface Seg { text: string; hi: boolean }
const font = (ctx: Ctx, weight: number, size: number) => (ctx.font = `${weight} ${size}px ${FONT}`);

/** Rich text in lines no wider than `width`: words keep their highlight; a highlighted word is bold. */
export function richLines(measure: (text: string, hi: boolean) => number, text: string, width: number): Seg[][] {
  const words: Seg[] = [];
  for (const run of richRuns(text)) {
    for (const piece of run.text.split(/(\s+)/)) if (piece) words.push({ text: piece, hi: run.hi });
  }
  const lines: Seg[][] = [[]];
  let w = 0;
  for (const word of words) {
    const isSpace = /^\s+$/.test(word.text);
    const ww = measure(isSpace ? " " : word.text, word.hi);
    if (!isSpace && w + ww > width && lines[lines.length - 1].length) {
      lines.push([]);
      w = 0;
    }
    if (isSpace && !lines[lines.length - 1].length) continue;
    lines[lines.length - 1].push(isSpace ? { text: " ", hi: word.hi } : word);
    w += ww;
  }
  return lines.map((l) => (l.length && l[l.length - 1].text === " " ? l.slice(0, -1) : l));
}

/** Draws rich text from (x, y) (y = the first line's baseline). Returns the y after the last line. */
function rich(ctx: Ctx, text: string, x: number, y: number, width: number, size: number, weight: number, color: string, opts: { hiColor?: string; dry?: boolean } = {}): number {
  const measure = (t: string, hi: boolean) => (font(ctx, hi ? 800 : weight, size), ctx.measureText(t).width);
  const lines = richLines(measure, text, width);
  const lh = Math.round(size * 1.32);
  for (const line of lines) {
    let cx = x;
    for (const seg of line) {
      font(ctx, seg.hi ? 800 : weight, size);
      if (!opts.dry) {
        ctx.fillStyle = seg.hi ? (opts.hiColor ?? BLUE) : color;
        ctx.fillText(seg.text, cx, y);
      }
      cx += ctx.measureText(seg.text).width;
    }
    y += lh;
  }
  return y;
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** The kicker and the title; returns where the body starts. */
function head(ctx: Ctx, slide: ExplainSlide): number {
  ctx.textBaseline = "alphabetic";
  font(ctx, 800, 30);
  ctx.fillStyle = BLUE;
  ctx.fillText(slide.kicker.replace(/\*/g, "").toUpperCase(), X0, 130);
  let size = 78;
  font(ctx, 800, size);
  while (ctx.measureText(slide.title.replace(/\*/g, "")).width > RIGHT - X0 && size > 52) font(ctx, 800, (size -= 4));
  return rich(ctx, slide.title, X0, 130 + size + 8, RIGHT - X0, size, 800, INK) + 24;
}

/** A layout drawn at scale `s` (1 = full size); `dry` measures only. Returns the bottom of what it drew. */
type Body = (ctx: Ctx, top: number, s: number, dry: boolean) => number;

function ruleBody(slide: Extract<ExplainSlide, { layout: "rule" }>): Body {
  return (ctx, top, s, dry) => {
    let y = top + 40 * s;
    if (slide.lead) y = rich(ctx, slide.lead, X0, y, RIGHT - X0, Math.round(38 * s), 500, SOFT, { dry }) + 14 * s;
    const size = Math.round(44 * s);
    slide.points.forEach((p, i) => {
      if (!dry) {
        font(ctx, 800, size);
        ctx.fillStyle = BLUE;
        ctx.fillText(`${i + 1}.`, X0, y);
      }
      y = rich(ctx, p, X0 + size * 1.5, y, RIGHT - X0 - size * 1.5, size, 500, INK, { dry }) + 18 * s;
    });
    return y;
  };
}

function compareBody(slide: Extract<ExplainSlide, { layout: "compare" }>): Body {
  return (ctx, top, s, dry) => {
    const n = slide.cards.length;
    const gap = 36;
    const w = (RIGHT - X0 - gap * (n - 1)) / n;
    const pad = 34;
    const y0 = top + 20 * s;
    const inner = (c: (typeof slide.cards)[number], draw: boolean, x: number) => {
      let y = y0 + pad + 48 * s;
      if (draw) {
        // The heading shrinks to fit its card.
        let hs = Math.round(50 * s);
        font(ctx, 800, hs);
        while (ctx.measureText(c.heading.replace(/\*/g, "")).width > w - pad * 2 && hs > 26) font(ctx, 800, (hs -= 2));
        ctx.fillStyle = INK;
        ctx.fillText(c.heading.replace(/\*/g, ""), x + pad, y);
      }
      y += 14 * s;
      if (c.sub) y = rich(ctx, c.sub, x + pad, y + 30 * s, w - pad * 2, Math.round(30 * s), 700, SOFT, { dry: !draw }) - 4 * s;
      y += 20 * s;
      for (const line of c.lines) y = rich(ctx, line, x + pad, y + 38 * s, w - pad * 2, Math.round(38 * s), 500, INK, { dry: !draw }) - 4 * s + 12 * s;
      return y + pad - 30 * s;
    };
    const h = Math.max(...slide.cards.map((c) => inner(c, false, 0))) - y0;
    slide.cards.forEach((c, i) => {
      const x = X0 + i * (w + gap);
      if (!dry) {
        ctx.fillStyle = "#ffffff";
        roundRect(ctx, x, y0, w, h, 26);
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = INK;
        ctx.stroke();
        inner(c, true, x);
      }
    });
    let y = y0 + h + 30 * s;
    if (slide.note) y = rich(ctx, slide.note, X0, y + 34 * s, RIGHT - X0, Math.round(34 * s), 500, SOFT, { dry });
    return y;
  };
}

function tableBody(slide: Extract<ExplainSlide, { layout: "table" }>): Body {
  return (ctx, top, s, dry) => {
    const size = Math.round(36 * s);
    const cols = slide.head.length;
    // Column widths from the longest text in each, within the slide.
    const widths = slide.head.map((h, c) => {
      font(ctx, 600, size);
      return Math.max(ctx.measureText(h).width, ...slide.rows.map((r) => ctx.measureText((r[c] ?? "").replace(/\*/g, "")).width)) + 40;
    });
    const total = widths.reduce((a, b) => a + b, 0);
    const scale = Math.min(1, (RIGHT - X0) / total);
    const cw = widths.map((w) => (scale < 1 ? w * scale : w + (RIGHT - X0 - total) / cols));
    let y = top + 40 * s;
    if (!dry) {
      font(ctx, 800, Math.round(24 * s));
      ctx.fillStyle = MUTED;
      let x = X0;
      slide.head.forEach((h, c) => {
        ctx.fillText(h.replace(/\*/g, "").toUpperCase(), x + 10, y);
        x += cw[c];
      });
    }
    y += 18 * s;
    for (const row of slide.rows) {
      let x = X0;
      let rowBottom = y;
      row.forEach((cell, c) => {
        const end = rich(ctx, cell, x + 10, y + size + 8 * s, cw[c] - 24, size, c === 0 ? 800 : 500, c === 0 ? BLUE : INK, { dry, hiColor: c === 0 ? INK : BLUE });
        rowBottom = Math.max(rowBottom, end);
        x += cw[c];
      });
      y = rowBottom + 4 * s;
      if (!dry) {
        ctx.strokeStyle = LINE;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(X0, y);
        ctx.lineTo(RIGHT, y);
        ctx.stroke();
      }
      y += 6 * s;
    }
    if (slide.note) y = rich(ctx, slide.note, X0, y + 44 * s, RIGHT - X0, Math.round(32 * s), 500, SOFT, { dry });
    return y;
  };
}

function mistakesBody(slide: Extract<ExplainSlide, { layout: "mistakes" }>): Body {
  return (ctx, top, s, dry) => {
    const size = Math.round(42 * s);
    let y = top + 50 * s;
    for (const p of slide.pairs) {
      const wrong = p.wrong.replace(/\*/g, "");
      font(ctx, 500, size);
      const ww = ctx.measureText(wrong).width;
      const arrow = "  →  ";
      const aw = ctx.measureText(arrow).width;
      if (!dry) {
        ctx.fillStyle = RED;
        ctx.fillText(wrong, X0, y);
        ctx.strokeStyle = RED;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(X0, y - size * 0.32);
        ctx.lineTo(X0 + ww, y - size * 0.32);
        ctx.stroke();
        ctx.fillStyle = INK;
        ctx.fillText(arrow, X0 + ww, y);
      }
      const startRight = X0 + ww + aw;
      const fits = startRight < RIGHT - 300;
      y = rich(ctx, p.right, fits ? startRight : X0 + 60, fits ? y : y + size * 1.3, RIGHT - (fits ? startRight : X0 + 60), size, 800, GREEN, { dry, hiColor: GREEN });
      if (p.why) y = rich(ctx, p.why, X0 + 60, y + 2 * s, RIGHT - X0 - 60, Math.round(30 * s), 500, SOFT, { dry }) ;
      y += 22 * s;
    }
    return y;
  };
}

function body(slide: ExplainSlide): Body {
  switch (slide.layout) {
    case "rule":
      return ruleBody(slide);
    case "compare":
      return compareBody(slide);
    case "table":
      return tableBody(slide);
    case "mistakes":
      return mistakesBody(slide);
  }
}

/** Draws one slide on the canvas (1920 × 1080), shrinking its body until it fits above the footer. */
export async function drawExplainSlide(canvas: HTMLCanvasElement, slide: ExplainSlide, footer = "VennMeet"): Promise<void> {
  canvas.width = SLIDE_W;
  canvas.height = SLIDE_H;
  try {
    await Promise.race([Promise.all([document.fonts.load(`800 80px Manrope`), document.fonts.load(`500 40px Manrope`)]), new Promise((r) => setTimeout(r, 1500))]);
  } catch {
    // the fallback font will do
  }
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, SLIDE_W, SLIDE_H);
  const top = head(ctx, slide);
  const draw = body(slide);
  let s = 1;
  while (s > 0.55 && draw(ctx, top, s, true) > BOTTOM) s -= 0.05;
  draw(ctx, top, s, false);
  font(ctx, 600, 24);
  ctx.fillStyle = MUTED;
  ctx.fillText(footer, X0, SLIDE_H - 44);
}
