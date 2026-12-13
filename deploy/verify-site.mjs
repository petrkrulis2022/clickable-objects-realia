// Checks a deployed copy of the site: every page loads, and every image, link, stylesheet, script and
// demo-frame address on those pages resolves. Relative paths are what usually breaks when a site moves.
//   node deploy/verify-site.mjs https://vennmeet.dev [--www]
// --www also checks that www redirects to the apex.
const base = (process.argv[2] || "").replace(/\/$/, "");
if (!base) { console.error("usage: node deploy/verify-site.mjs https://vennmeet.dev [--www]"); process.exit(2); }

const PAGES = ["/", "/install/", "/join/", "/privacy/", "/guide/", "/install", "/join", "/guide", "/studio/"];
// Screenshots the owner supplies later: absent is expected, and the pages show a marked placeholder.
const EXPECTED_MISSING = /\/img\/guide\//;
let failures = 0;
const ok = (m) => console.log(`  ok    ${m}`);
const bad = (m) => { failures += 1; console.log(`  FAIL  ${m}`); };

const seen = new Map();
async function status(url) {
  if (!seen.has(url)) {
    seen.set(url, fetch(url, { redirect: "follow" }).then((r) => r.status).catch(() => 0));
  }
  return seen.get(url);
}

function addresses(html) {
  const out = new Set();
  for (const m of html.matchAll(/\b(?:src|href|data-src)=["']([^"']+)["']/g)) out.add(m[1]);
  return [...out];
}

for (const path of PAGES) {
  const url = base + path;
  const res = await fetch(url, { redirect: "follow" }).catch(() => null);
  if (!res || res.status !== 200) { bad(`${path} -> ${res ? res.status : "no answer"}`); continue; }
  ok(`${path} -> 200${res.url.startsWith("https") ? " (https)" : ""}`);
  const html = await res.text();
  for (const a of addresses(html)) {
    if (/^(mailto:|tel:|#|javascript:|data:)/.test(a)) continue;
    let target;
    try { target = new URL(a, res.url); } catch { bad(`${path}: unreadable address ${a}`); continue; }
    if (target.origin !== new URL(base).origin) continue; // other sites are not ours to check
    const s = await status(target.href.split("#")[0]);
    if (s === 200) continue;
    if (EXPECTED_MISSING.test(target.pathname) && s === 404) { console.log(`  wait  ${path}: ${target.pathname} (screenshot not supplied yet; the page shows a placeholder)`); continue; }
    bad(`${path}: ${a} -> ${s || "no answer"}`);
  }
}

// The demo frames are chosen by buttons (data-src) and the three views by hash, so check the demo files by name too.
for (const f of ["ukazky/realia-doplnovacka.html", "ukazky/realia-predlozky.html", "ukazky/vennmeet-lekce.html", "ukazky/vennmeet-schuzka.html", "img/realia-predlozky.jpg", "img/vennmeet-cil.jpg", "img/vennmeet-cisla.jpg", "guide.css", "guide.js", "video/vennmeet-lekce.mp4", "video/vennmeet-lekce.jpg", "video/vennmeet-lekce.cs.vtt", "video/vennmeet-lekce.en.vtt", "video/vennmeet-pohovory.mp4", "video/vennmeet-pohovory.jpg", "video/vennmeet-pohovory.cs.vtt", "video/vennmeet-pohovory.en.vtt", "video/vennmeet-schuzky.mp4", "video/vennmeet-schuzky.jpg", "video/vennmeet-schuzky.cs.vtt", "video/vennmeet-schuzky.en.vtt"]) {
  const s = await status(`${base}/${f}`);
  s === 200 ? ok(`/${f}`) : bad(`/${f} -> ${s}`);
}

if (process.argv.includes("--www")) {
  const u = new URL(base);
  const www = `${u.protocol}//www.${u.host}/`;
  const r = await fetch(www, { redirect: "manual" }).catch(() => null);
  const loc = r?.headers.get("location") ?? "";
  r && [301, 302, 307, 308].includes(r.status) && new URL(loc, www).host === u.host ? ok(`www redirects to ${u.host} (${r.status})`) : bad(`www does not redirect to the apex (${r ? r.status : "no answer"} ${loc})`);
}

console.log(failures ? `\n${failures} problem(s).` : "\nSite checks passed.");
process.exit(failures ? 1 : 0);
