#!/usr/bin/env node
// Build check: what the extension may touch is exactly storage, plus Google Meet. Nothing broader — students
// install it too, and Chrome shows them this list. Fails the build if the manifest asks for anything else.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const manifestPath = join(import.meta.dirname, "..", "public", "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const MEET = "https://meet.google.com/*";
const problems = [];

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
if (!same(manifest.permissions ?? [], ["storage"])) problems.push(`permissions must be exactly ["storage"], not ${JSON.stringify(manifest.permissions)}`);
if (!same(manifest.host_permissions ?? [], [MEET])) problems.push(`host_permissions must be exactly ["${MEET}"], not ${JSON.stringify(manifest.host_permissions)}`);
for (const key of ["optional_permissions", "optional_host_permissions", "externally_connectable"]) {
  if (manifest[key]) problems.push(`${key} is not allowed`);
}
for (const cs of manifest.content_scripts ?? []) {
  if (!same(cs.matches, [MEET])) problems.push(`a content script runs on ${JSON.stringify(cs.matches)}; only ${MEET} is allowed`);
}
for (const war of manifest.web_accessible_resources ?? []) {
  if (!same(war.matches, [MEET])) problems.push(`web_accessible_resources are exposed to ${JSON.stringify(war.matches)}; only ${MEET} is allowed`);
}

if (problems.length) {
  for (const p of problems) console.error(`[check-permissions] ${p}`);
  process.exit(1);
}
console.log("[check-permissions] ok — storage, and Google Meet only");
