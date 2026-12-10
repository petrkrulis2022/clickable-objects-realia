#!/usr/bin/env node
// The Chrome Web Store package: the built extension (dist/), zipped with manifest.json at the top level.
// Run through `npm run package`, which builds first. Writes release/vennmeet-<version>.zip. Uploading it is a
// person's job, in the Web Store dashboard; nothing here submits anything.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const dist = join(ROOT, "dist");
const { version } = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
const outDir = join(ROOT, "release");
mkdirSync(outDir, { recursive: true });
const zip = join(outDir, `vennmeet-${version}.zip`);
if (existsSync(zip)) rmSync(zip);
execFileSync("zip", ["-r", "-X", "-q", zip, "."], { cwd: dist });
console.log(`[package] ${zip} (${Math.round(statSync(zip).size / 1024)} KB)`);
