#!/usr/bin/env node
// Renders the extension's icons from the one source file, icons/mark.svg, at the sizes Chrome and the Web Store
// use (16, 32, 48, 128). Swapping the logo is replacing that file; the build runs this.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const ROOT = join(import.meta.dirname, "..");
const svg = readFileSync(join(ROOT, "icons", "mark.svg"));
const out = join(ROOT, "public", "icons");
mkdirSync(out, { recursive: true });
// The toolbar sizes use the whole square. The 128 is also the Web Store icon, which wants the artwork at 96x96
// with 16 px of transparent padding on every side (developer.chrome.com/docs/webstore/images).
const PADDING = { 16: 0, 32: 0, 48: 0, 128: 16 };
for (const size of [16, 32, 48, 128]) {
  const pad = PADDING[size];
  const art = size - 2 * pad;
  await sharp(svg, { density: Math.max(72, Math.ceil((72 * art) / 128) * 4) })
    .resize(art, art)
    .extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toFile(join(out, `icon-${size}.png`));
}
console.log("[make-icons] icons/mark.svg -> public/icons/icon-{16,32,48,128}.png");
