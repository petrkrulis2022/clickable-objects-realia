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
for (const size of [16, 32, 48, 128]) {
  await sharp(svg, { density: Math.max(72, Math.ceil((72 * size) / 128) * 4) })
    .resize(size, size)
    .png()
    .toFile(join(out, `icon-${size}.png`));
}
console.log("[make-icons] icons/mark.svg -> public/icons/icon-{16,32,48,128}.png");
