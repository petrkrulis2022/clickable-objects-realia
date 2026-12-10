// Checks a deployed relay from the outside, the way a teacher's extension and a stranger would reach it.
//   node deploy/verify-relay.mjs https://relay.vennmeet.dev
// Needs: node 18+, and `pnpm install` done in the repo (it uses the ws package installed for the relay).
import { createRequire } from "node:module";
const WebSocket = createRequire(import.meta.url)("../apps/realia-relay-cf/node_modules/ws");

const base = (process.argv[2] || "").replace(/\/$/, "");
if (!base) { console.error("usage: node deploy/verify-relay.mjs https://relay.vennmeet.dev"); process.exit(2); }
const wsBase = base.replace(/^http/, "ws");
let failures = 0;
const ok = (m) => console.log(`  ok    ${m}`);
const bad = (m) => { failures += 1; console.log(`  FAIL  ${m}`); };
const warn = (m) => console.log(`  WARN  ${m}`);

function open(origin) {
  return new Promise((resolve) => {
    const room = "CHK" + Math.random().toString(36).slice(2, 5).toUpperCase();
    const ws = new WebSocket(`${wsBase}/room/${room}`, { origin });
    const done = (r) => { try { ws.terminate(); } catch {} resolve(r); };
    const t = setTimeout(() => done({ result: "timeout" }), 8000);
    ws.on("unexpected-response", (_q, res) => { clearTimeout(t); done({ result: `refused (HTTP ${res.statusCode})` }); });
    ws.on("error", (e) => { clearTimeout(t); done({ result: `error: ${e.message}` }); });
    ws.on("open", () => ws.send(JSON.stringify({ type: "join", code: room })));
    ws.on("message", (raw) => { const m = JSON.parse(raw.toString()); if (m.type === "state") { clearTimeout(t); done({ result: "joined", role: m.yourRole }); } });
  });
}

// 1. A valid certificate and a live process.
const health = await fetch(`${base}/health`).then((r) => r.text().then((t) => `${r.status} ${t}`)).catch((e) => `no answer: ${e.cause?.code ?? e.message}`);
health === "200 ok" ? ok(`${base}/health answers over ${base.startsWith("https") ? "https with a valid certificate" : "http"}`) : bad(`/health: ${health}`);

// 2. Meet's own page can open a room.
const meet = await open("https://meet.google.com");
meet.result === "joined" ? ok(`a socket from https://meet.google.com joins a room (${wsBase}, role: ${meet.role})`) : bad(`a socket from Meet: ${meet.result}`);

// 3. Any other web page cannot.
const other = await open("https://example.com");
other.result.startsWith("refused") ? ok(`a socket from another website is ${other.result}`) : bad(`a socket from another website was not refused: ${other.result}`);

// 4. Saving lessons is not open to the internet.
const save = await fetch(`${base}/packs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pack: { id: "verify" } }) }).then((r) => r.status).catch(() => 0);
if (save === 401) ok("saving a lesson without the upload key is refused (401)");
else if (save === 503) warn("saving lessons is switched off: no upload key is set yet (npx wrangler secret put UPLOAD_KEY)");
else bad(`saving a lesson without a key answered ${save}: anyone could write lessons to this relay`);

// 5. VennMeet shared layers: proposed from one call page, joined from another with the code.
function shared(path, origin, first) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${wsBase}${path}`, { origin });
    const done = (r) => resolve({ ...r, ws });
    const t = setTimeout(() => done({ result: "timeout" }), 8000);
    ws.on("unexpected-response", (_q, res) => { clearTimeout(t); done({ result: `refused (HTTP ${res.statusCode})` }); });
    ws.on("error", (e) => { clearTimeout(t); done({ result: `error: ${e.message}` }); });
    ws.on("close", (code) => { clearTimeout(t); done({ result: `closed (${code})` }); });
    ws.on("open", () => ws.send(JSON.stringify(first)));
    ws.on("message", (raw) => { const m = JSON.parse(raw.toString()); if (m.type === "room") { clearTimeout(t); done({ result: "room", room: m.room }); } });
  });
}
const proposed = await shared("/shared/new", "https://meet.google.com", { type: "propose", name: "Check A" });
if (proposed.result !== "room") bad(`proposing a shared layer from Meet: ${proposed.result}`);
else {
  const joined = await shared(`/shared/${proposed.room.code}`, "https://teams.microsoft.com", { type: "join", code: proposed.room.code, name: "Check B" });
  joined.result === "room" && joined.room.present.length === 2
    ? ok(`a shared layer proposed from Meet (code ${proposed.room.code}) is joined from Teams`)
    : bad(`joining the shared layer from Teams: ${joined.result}`);
  joined.ws.terminate();
}
proposed.ws.terminate();

// 6. ...and not from any other web page.
const sharedOther = await shared("/shared/new", "https://example.com", { type: "propose", name: "x" });
sharedOther.result.startsWith("refused") ? ok(`a shared layer from another website is ${sharedOther.result}`) : bad(`a shared layer from another website was not refused: ${sharedOther.result}`);
sharedOther.ws.terminate();

console.log(failures ? `\n${failures} problem(s).` : "\nRelay checks passed.");
process.exit(failures ? 1 : 0);
