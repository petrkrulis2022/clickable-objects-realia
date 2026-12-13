import type { Material } from "@vennmeet/lesson-gen";

// Reading the teacher's files into memory. A PDF becomes base64 (it is sent whole, inside the AI request); a .txt
// file becomes text. Nothing is written anywhere: the result lives in the page's memory only.

export const MAX_PDFS = 5;
export const MAX_PDF_BYTES = 15 * 1024 * 1024;
export const MAX_TEXT_FILE_BYTES = 2 * 1024 * 1024;

export function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

/** Bytes a base64 string stands for. */
export const base64Bytes = (data: string) => Math.floor((data.length * 3) / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);

export type AddResult = { ok: true; material: Material } | { ok: false; problem: "type" | "size" | "pdfLimit"; name: string };

/** One file as a material, checked against the limits given what is already there. */
export async function readMaterial(file: File, have: Material[]): Promise<AddResult> {
  const name = file.name || "file";
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(name);
  const isText = file.type === "text/plain" || /\.txt$/i.test(name);
  if (!isPdf && !isText) return { ok: false, problem: "type", name };
  if (isText) {
    if (file.size > MAX_TEXT_FILE_BYTES) return { ok: false, problem: "size", name };
    return { ok: true, material: { kind: "text", name, text: await file.text() } };
  }
  const pdfs = have.filter((m) => m.kind === "pdf");
  const used = pdfs.reduce((sum, m) => sum + (m.kind === "pdf" ? base64Bytes(m.data) : 0), 0);
  if (file.size > MAX_PDF_BYTES) return { ok: false, problem: "size", name };
  if (pdfs.length >= MAX_PDFS || used + file.size > MAX_PDF_BYTES) return { ok: false, problem: "pdfLimit", name };
  return { ok: true, material: { kind: "pdf", name, data: toBase64(new Uint8Array(await file.arrayBuffer())) } };
}

/** "1.2 MB", "340 kB". */
export function sizeText(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} kB`;
}

/** A link as typed: https://… (or a bare host), or null if it isn't one. */
export function parseLink(text: string): string | null {
  let t = text.trim();
  if (!t) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) t = `https://${t}`;
  try {
    const u = new URL(t);
    return (u.protocol === "https:" || u.protocol === "http:") && u.hostname.includes(".") ? u.href : null;
  } catch {
    return null;
  }
}
