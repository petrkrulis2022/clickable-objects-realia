import type { ExplainDeck } from "@vennmeet/lesson-gen";
import { drawExplainSlide } from "./slideCanvas";

// Slides for a homework link: the explanation the Slides button shows on the homework page, in the lesson and at
// home. The teacher adds their own (a PDF exported from PowerPoint, Google Slides or Canva, or pictures); the first
// slide can be a picture of the lesson plan. Everything is turned into WebP pictures here, in the browser (a PDF's
// pages are drawn with PDF.js, loaded only when a PDF is added), and sent to the relay with the set
// (PUT /studio/exercises/<id>/slides, apps/realia-relay-cf/src/exerciseSlides.ts). The relay keeps only pictures.

/** The relay's limits (exerciseSlides.ts): at most 30 slides, 1.5 MB each, 12 MB together. */
export const MAX_SLIDES = 30;
export const MAX_SLIDE_BYTES = 1_500_000;
export const MAX_SLIDES_TOTAL_BYTES = 12_000_000;
export const SLIDE_W = 1920;
export const SLIDE_H = 1080;
export const MAX_SLIDE_TITLE = 80;

export interface SlideDraft {
  title: string;
  blob: Blob;
  /** An object URL for the thumbnail (revoked when the slide is removed). */
  url: string;
}

/**
 * The size a page or picture is drawn at: as large as fits in 1920 × 1080, keeping its shape. A picture is never
 * made larger than it is (that adds nothing); a PDF page is (its size is in points, a fraction of a screen).
 */
export function fitSize(w: number, h: number, upscale: boolean): { width: number; height: number } {
  if (!(w > 0 && h > 0)) return { width: SLIDE_W, height: SLIDE_H };
  let s = Math.min(SLIDE_W / w, SLIDE_H / h);
  if (!upscale) s = Math.min(1, s);
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
}

/** A one-line title, trimmed to the relay's limit (control characters out). */
export function cleanTitle(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_SLIDE_TITLE);
}

/** What kind of file it is for slides, by its type or name. */
export function slideFileKind(file: { name: string; type: string }): "pdf" | "image" | null {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return "pdf";
  if (/^image\/(png|jpeg|webp)$/.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name)) return "image";
  return null;
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * The canvas as a picture the relay takes: WebP (or JPEG, in a browser that can't write WebP), smaller and
 * smaller until it is under 1.5 MB.
 */
export async function encodeSlide(canvas: HTMLCanvasElement): Promise<Blob> {
  for (const q of [0.84, 0.72, 0.6, 0.45]) {
    let blob = await toBlob(canvas, "image/webp", q);
    if (!blob || blob.type !== "image/webp") blob = await toBlob(canvas, "image/jpeg", q);
    if (blob && blob.size <= MAX_SLIDE_BYTES) return blob;
  }
  // A very busy picture: half the size, then once more.
  const half = document.createElement("canvas");
  half.width = Math.round(canvas.width / 2);
  half.height = Math.round(canvas.height / 2);
  half.getContext("2d")!.drawImage(canvas, 0, 0, half.width, half.height);
  const blob = (await toBlob(half, "image/webp", 0.72)) ?? (await toBlob(half, "image/jpeg", 0.72));
  if (!blob) throw new Error("encode");
  return blob;
}

export function draft(title: string, blob: Blob): SlideDraft {
  return { title: cleanTitle(title), blob, url: URL.createObjectURL(blob) };
}

/** A picture file as one slide. */
export async function imageSlide(file: File): Promise<SlideDraft> {
  const bitmap = await createImageBitmap(file);
  const { width, height } = fitSize(bitmap.width, bitmap.height, false);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return draft("", await encodeSlide(canvas));
}

/** A canvas already drawn (the lesson plan picture) as one slide. */
export async function canvasSlide(canvas: HTMLCanvasElement, title: string): Promise<SlideDraft> {
  return draft(title, await encodeSlide(canvas));
}

// PDF.js (Apache-2.0), kept in vendor/pdfjs/ and loaded only when a PDF is added: its worker is a file of this
// site, which the studio's Content-Security-Policy allows (script-src 'self').
interface PdfPage {
  getViewport(o: { scale: number }): { width: number; height: number };
  render(o: { canvas: HTMLCanvasElement; canvasContext: CanvasRenderingContext2D; viewport: unknown }): { promise: Promise<void> };
  cleanup(): void;
}
interface PdfDoc {
  numPages: number;
  getPage(n: number): Promise<PdfPage>;
}
/** getDocument's answer: the document comes as `promise`; `destroy` lets the worker go when we're done. */
interface PdfTask {
  promise: Promise<PdfDoc>;
  destroy(): Promise<void>;
}
interface PdfJs {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(o: { data: Uint8Array; useSystemFonts?: boolean }): PdfTask;
}
let pdfjs: Promise<PdfJs> | null = null;
async function loadPdfJs(): Promise<PdfJs> {
  pdfjs ??= (async () => {
    const [lib, worker] = await Promise.all([import("../vendor/pdfjs/pdf.min.mjs"), import("../vendor/pdfjs/pdf.worker.min.mjs?url")]);
    const m = lib as unknown as PdfJs;
    m.GlobalWorkerOptions.workerSrc = (worker as { default: string }).default;
    return m;
  })();
  return pdfjs;
}

/**
 * A PDF's pages as slides, at most `room` of them (the rest are left out, and counted in `skipped`). `onPage` is
 * told each page as it is drawn, for a progress line.
 */
export async function pdfSlides(file: File, room: number, onPage: (n: number, total: number) => void): Promise<{ slides: SlideDraft[]; skipped: number }> {
  const lib = await loadPdfJs();
  const task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), useSystemFonts: true });
  const slides: SlideDraft[] = [];
  try {
    const doc = await task.promise;
    const total = Math.min(doc.numPages, Math.max(0, room));
    for (let i = 1; i <= total; i++) {
      onPage(i, total);
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const { width } = fitSize(base.width, base.height, true);
      const viewport = page.getViewport({ scale: width / base.width });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      page.cleanup();
      slides.push(draft("", await encodeSlide(canvas)));
    }
    return { slides, skipped: Math.max(0, doc.numPages - total) };
  } finally {
    await task.destroy().catch(() => {});
  }
}

/** A blob as a data: URL, as the relay takes slides. */
export function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export const totalBytes = (slides: { blob: Blob }[]) => slides.reduce((n, s) => n + s.blob.size, 0);

/** The AI's explanation slides, drawn (src/slideCanvas.ts) and turned into slides, titled "kicker · title". */
export async function explainDrafts(deck: ExplainDeck): Promise<SlideDraft[]> {
  const out: SlideDraft[] = [];
  for (const slide of deck.slides) {
    const canvas = document.createElement("canvas");
    await drawExplainSlide(canvas, slide);
    out.push(await canvasSlide(canvas, `${slide.kicker} · ${slide.title}`.replace(/\*/g, "")));
  }
  return out;
}
