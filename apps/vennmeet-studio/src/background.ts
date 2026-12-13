// The Meet background: a 1920 × 1080 picture in the site's look (warm paper, navy ink, brand blue) with the lesson's
// title, the student, the date and time, and the plan's steps (no times). The middle stays empty for the teacher's
// face. Drawn on a canvas; the text is the student's to read, so it is in English.

export interface BackgroundInfo {
  title: string;
  student: string;
  /** e.g. "Monday 14 December 2026". */
  date: string;
  /** e.g. "17:00". */
  time: string;
  steps: string[];
}

export const BG_WIDTH = 1920;
export const BG_HEIGHT = 1080;

const PAPER = "#f3f1ec";
const GRID = "#e4e0d7";
const INK = "#121829";
const SOFT = "#4b5265";
const CARD = "#fbfaf7";
const LINE = "#d9d5cc";
const BLUE = "#2f62e8";
const FONT = 'Manrope, "Segoe UI", system-ui, sans-serif';

/** The words of `text` in lines no wider than `width`. */
export function wrap(measure: (s: string) => number, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next) > width) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "Monday 14 December 2026" from "2026-12-14" (the same in every browser). */
export function longDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  if (!iso || Number.isNaN(d.getTime())) return iso;
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function logo(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 100, size / 100);
  const pill = (deg: number) => {
    ctx.save();
    ctx.translate(50, 50);
    ctx.rotate((deg * Math.PI) / 180);
    ctx.translate(-50, -50);
    ctx.beginPath();
    ctx.roundRect(31, 4, 38, 92, 19);
    ctx.restore();
  };
  ctx.save();
  pill(-45);
  ctx.clip();
  pill(45);
  ctx.fillStyle = BLUE;
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 7;
  ctx.strokeStyle = INK;
  pill(45);
  ctx.stroke();
  pill(-45);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(50, 50, 13, 0, Math.PI * 2);
  ctx.fillStyle = BLUE;
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.restore();
}

/** Lines of text at a size that fits `maxLines`; smaller sizes are tried down to `min`. */
function fit(ctx: CanvasRenderingContext2D, text: string, width: number, weight: number, size: number, min: number, maxLines: number): { lines: string[]; size: number } {
  for (let s = size; ; s -= 4) {
    ctx.font = `${weight} ${s}px ${FONT}`;
    const lines = wrap((t) => ctx.measureText(t).width, text, width);
    if (lines.length <= maxLines || s <= min) return { lines: lines.slice(0, maxLines), size: s };
  }
}

export async function drawBackground(canvas: HTMLCanvasElement, info: BackgroundInfo): Promise<void> {
  canvas.width = BG_WIDTH;
  canvas.height = BG_HEIGHT;
  // The site's font, if the browser has it (a few hundred ms at most).
  try {
    await Promise.race([Promise.all([document.fonts.load(`800 80px Manrope`), document.fonts.load(`600 36px Manrope`)]), new Promise((r) => setTimeout(r, 1500))]);
  } catch {
    // the fallback font will do
  }
  const ctx = canvas.getContext("2d")!;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, BG_WIDTH, BG_HEIGHT);
  ctx.strokeStyle = GRID;
  ctx.lineWidth = 1;
  for (let x = 60; x < BG_WIDTH; x += 60) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, BG_HEIGHT);
    ctx.stroke();
  }
  for (let y = 60; y < BG_HEIGHT; y += 60) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(BG_WIDTH, y + 0.5);
    ctx.stroke();
  }

  // Left: the brand, the title, the student, the date and time.
  const left = 96;
  const leftWidth = 620;
  logo(ctx, left, 90, 76);
  ctx.fillStyle = INK;
  ctx.font = `800 40px ${FONT}`;
  ctx.fillText("VennMeet", left + 96, 142);

  let y = 300;
  const title = fit(ctx, info.title || "Today's lesson", leftWidth, 800, 80, 48, 4);
  ctx.font = `800 ${title.size}px ${FONT}`;
  ctx.fillStyle = INK;
  for (const line of title.lines) {
    ctx.fillText(line, left, y);
    y += Math.round(title.size * 1.12);
  }
  y += 36;
  if (info.student.trim()) {
    const student = fit(ctx, info.student.trim(), leftWidth, 700, 52, 36, 2);
    ctx.font = `700 ${student.size}px ${FONT}`;
    ctx.fillStyle = BLUE;
    for (const line of student.lines) {
      ctx.fillText(line, left, y);
      y += Math.round(student.size * 1.2);
    }
    y += 8;
  }
  // The date, then the time, each on its own line.
  for (const part of [info.date, info.time].filter((s) => s.trim())) {
    const w = fit(ctx, part.trim(), leftWidth, 600, 38, 28, 2);
    ctx.font = `600 ${w.size}px ${FONT}`;
    ctx.fillStyle = SOFT;
    for (const line of w.lines) {
      ctx.fillText(line, left, y);
      y += Math.round(w.size * 1.25);
    }
  }

  // Right: the plan, numbered, in a card.
  const cardX = 1236;
  const cardY = 90;
  const cardW = 590;
  const cardH = 900;
  ctx.fillStyle = CARD;
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(cardX, cardY, cardW, cardH, 28);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.font = `800 44px ${FONT}`;
  ctx.fillText("Today's lesson", cardX + 48, cardY + 92);

  const steps = info.steps.filter((s) => s.trim()).slice(0, 12);
  const textX = cardX + 48 + 64;
  const textW = cardW - 48 - 64 - 40;
  const top = cardY + 150;
  const room = cardH - 150 - 40;
  // The largest size at which every step fits the card.
  let size = 36;
  let layout: string[][] = [];
  for (; size >= 22; size -= 2) {
    ctx.font = `600 ${size}px ${FONT}`;
    layout = steps.map((s) => wrap((t) => ctx.measureText(t).width, s, textW));
    const height = layout.reduce((h, lines) => h + lines.length * size * 1.22 + size * 0.75, 0);
    if (height <= room) break;
  }
  let sy = top;
  layout.forEach((lines, i) => {
    const r = Math.round(size * 0.72);
    ctx.beginPath();
    ctx.arc(cardX + 48 + r, sy + size * 0.38 - r * 0.15, r, 0, Math.PI * 2);
    ctx.fillStyle = BLUE;
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = `800 ${Math.round(size * 0.78)}px ${FONT}`;
    ctx.textAlign = "center";
    ctx.fillText(String(i + 1), cardX + 48 + r, sy + size * 0.38 - r * 0.15 + size * 0.27);
    ctx.textAlign = "left";
    ctx.fillStyle = INK;
    ctx.font = `600 ${size}px ${FONT}`;
    for (const line of lines) {
      ctx.fillText(line, textX, sy + size * 0.65);
      sy += size * 1.22;
    }
    sy += size * 0.75;
  });
}

export function canvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no picture"))), "image/png"));
}
