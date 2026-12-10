// Teacher upload keys, end to end, against a running relay (local `wrangler dev` with UPLOAD_KEY set), through
// the real command (deploy/teacher-key.mjs):
//   node test/e2e-keys.mjs http://localhost:8787 <master-key>
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const [base = "http://localhost:8787", master = "e2ekey"] = process.argv.slice(2);
const script = new URL("../../../deploy/teacher-key.mjs", import.meta.url).pathname;
const demo = JSON.parse(readFileSync(new URL("../../realia-relay/packs/a2-introducing-yourself-demo.json", import.meta.url), "utf8"));
let passed = 0;
const results = [];
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    results.push(`  ok    ${name}`);
  } catch (err) {
    results.push(`  FAIL  ${name}\n        ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** The command, as you would run it; returns [exit code, output]. */
function cmd(...args) {
  try {
    return [0, execFileSync("node", [script, ...args, "--relay", base], { env: { ...process.env, VENNMEET_MASTER_KEY: master }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })];
  } catch (e) {
    return [e.status, String(e.stdout) + String(e.stderr)];
  }
}
const keyFrom = (out) => out.match(/vmk_[A-Za-z0-9]+/)?.[0];
const save = (key, id = "keys-" + Math.random().toString(36).slice(2, 8)) =>
  fetch(`${base}/packs`, { method: "POST", headers: { "content-type": "application/json", ...(key ? { "x-upload-key": key } : {}) }, body: JSON.stringify({ pack: { ...demo, id, title: "Key test" } }) }).then((r) => r.status);
const admin = (method, path, key, body) =>
  fetch(`${base}${path}`, { method, headers: { ...(key ? { "x-upload-key": key } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.status);

const a = "jana.test-" + Math.random().toString(36).slice(2, 6);
const b = "petr.test-" + Math.random().toString(36).slice(2, 6);
let keyA, keyB;

await check("the command issues a named key to each teacher, shown once", async () => {
  const [codeA, outA] = cmd("create", a);
  const [codeB, outB] = cmd("create", b);
  assert.equal(codeA, 0, outA);
  assert.equal(codeB, 0, outB);
  keyA = keyFrom(outA);
  keyB = keyFrom(outB);
  assert.ok(keyA && keyB && keyA !== keyB);
});

await check("each teacher's own key saves a lesson", async () => {
  assert.equal(await save(keyA), 200);
  assert.equal(await save(keyB), 200);
});

await check("the list shows names and dates, never a key", async () => {
  const [code, out] = cmd("list");
  assert.equal(code, 0);
  assert.ok(out.includes(a) && out.includes(b), out);
  assert.ok(!out.includes("vmk_"), "a key appeared in the list");
});

await check("a name gets one key; a second is refused until the first is revoked", async () => {
  const [code, out] = cmd("create", a);
  assert.equal(code, 1);
  assert.match(out, /409/);
});

await check("only the master key manages keys: not a teacher's key, not no key", async () => {
  assert.equal(await admin("GET", "/admin/keys", keyA), 401);
  assert.equal(await admin("POST", "/admin/keys", keyA, { name: "sneaky" }), 401);
  assert.equal(await admin("DELETE", `/admin/keys/${b}`, keyA), 401);
  assert.equal(await admin("GET", "/admin/keys"), 401);
});

await check("a name that isn't a short label is refused", async () => {
  assert.equal(await admin("POST", "/admin/keys", master, { name: "../../etc" }), 400);
  assert.equal(await admin("POST", "/admin/keys", master, { name: "" }), 400);
});

await check("revoking one teacher stops only that teacher; the other and the master key still save", async () => {
  const [code, out] = cmd("revoke", a);
  assert.equal(code, 0, out);
  assert.equal(await save(keyA), 401, "a revoked key still saves");
  assert.equal(await save(keyB), 200, "the other teacher was affected");
  assert.equal(await save(master), 200, "the master key was affected");
});

await check("no key, or a made-up one, saves nothing", async () => {
  assert.equal(await save(null), 401);
  assert.equal(await save("vmk_madeup"), 401);
});

await check("revoking a name with no key says so", async () => {
  const [code, out] = cmd("revoke", "nobody-" + Math.random().toString(36).slice(2, 6));
  assert.equal(code, 1);
  assert.match(out, /404/);
  cmd("revoke", b);
});

console.log(results.join("\n"));
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
