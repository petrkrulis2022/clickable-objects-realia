// The daily retention job, end to end, against `wrangler dev --test-scheduled` (which runs the job when
// /__scheduled is requested):
//   node test/e2e-retention.mjs http://localhost:8787 path/to/wrangler-dev.log upload-key kept|deleted
// It saves a lesson, plays it in a room so a lesson report is written, runs the job, and checks the result:
//   kept     with the default 365 days, a fresh lesson and report must survive the job;
//   deleted  with RETENTION_DAYS=0, both must be gone, whole.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import WebSocket from "ws";

const [base = "http://localhost:8787", logFile, uploadKey = "e2ekey", expect = "kept"] = process.argv.slice(2);
const wsBase = base.replace(/^http/, "ws");
const MEET = "https://meet.google.com";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const id = "retention-" + Math.random().toString(36).slice(2, 8);
const demo = JSON.parse(readFileSync(new URL("../../realia-relay/packs/a2-introducing-yourself-demo.json", import.meta.url), "utf8"));
const saved = await fetch(`${base}/packs`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-upload-key": uploadKey },
  body: JSON.stringify({ pack: { ...demo, id, title: "Retention test" }, plan: "# plan" }),
});
const savedText = await saved.text();
assert.equal(saved.status, 200, savedText);
const { link } = JSON.parse(savedText);

// Play it: create a room on this lesson, then leave so the room writes its report.
const code = await new Promise((resolve, reject) => {
  const ws = new WebSocket(`${wsBase}/room/new`, { origin: MEET });
  ws.on("open", () => ws.send(JSON.stringify({ type: "join", code: "", create: true, packId: id })));
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.type === "hosting") { ws.close(); resolve(m.code); }
  });
  ws.on("error", reject);
});
await sleep(1500);
const log = readFileSync(logFile, "utf8");
const m = log.match(new RegExp(`report ready: \\S*/r/(${code})/([A-Za-z0-9_-]+)`));
assert.ok(m, "the lesson's report was not written");
const reportUrl = `${base}/r/${m[1]}/${m[2]}`;
assert.equal((await fetch(reportUrl)).status, 200, "the report opens before the job");

const ran = await fetch(`${base}/__scheduled?cron=17+3+*+*+*`);
assert.ok(ran.ok, `the scheduled job didn't run: HTTP ${ran.status}`);
await sleep(1500);

const listed = (await (await fetch(`${base}/packs`)).json()).packs.some((p) => p.id === id);
const linkStatus = (await fetch(`${base}${link}`)).status;
const planStatus = (await fetch(`${base}${link}/plan`)).status;
const reportStatus = (await fetch(reportUrl)).status;
console.log(`after the job: lesson listed=${listed} link=${linkStatus} plan=${planStatus} report=${reportStatus}`);
if (expect === "kept") {
  assert.ok(listed, "a fresh lesson was deleted");
  assert.equal(linkStatus, 200);
  assert.equal(reportStatus, 200, "a fresh report was deleted");
} else {
  assert.ok(!listed, "the lesson is still listed");
  assert.equal(linkStatus, 404, "the lesson still opens at its link");
  assert.equal(planStatus, 404, "its plan is still there");
  assert.equal(reportStatus, 404, "the report still opens");
}
console.log(`retention (${expect}): passed`);
process.exit(0);
