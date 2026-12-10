#!/usr/bin/env node
// Upload keys for pilot teachers: one per teacher, each revocable on its own. Your master key stays yours.
//
//   node deploy/teacher-key.mjs create <name>     issue a key to <name>; it is shown once, here, to paste in
//                                                  with them during the setup call (never sent)
//   node deploy/teacher-key.mjs list              names and dates of the keys issued (never the keys)
//   node deploy/teacher-key.mjs revoke <name>     revoke <name>'s key; nobody else is affected
//
// <name> is a short label for the teacher: letters, digits, dot, dash, underscore (e.g. jana.novakova).
// To give a teacher a new key, revoke theirs and create another.
//
// The master key is read from $VENNMEET_MASTER_KEY, or from ~/.config/vennmeet/relay-upload-key (where it was
// saved when the relay was deployed). Another relay: --relay https://...
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const relayAt = args.indexOf("--relay");
const relay = (relayAt >= 0 ? args.splice(relayAt, 2)[1] : "https://relay.vennmeet.dev").replace(/\/$/, "");
const [command, name] = args;

function masterKey() {
  if (process.env.VENNMEET_MASTER_KEY) return process.env.VENNMEET_MASTER_KEY.trim();
  try {
    return readFileSync(join(homedir(), ".config", "vennmeet", "relay-upload-key"), "utf8").trim();
  } catch {
    console.error("No master key: set VENNMEET_MASTER_KEY, or keep it in ~/.config/vennmeet/relay-upload-key.");
    process.exit(2);
  }
}

async function call(method, path, body) {
  const res = await fetch(`${relay}${path}`, {
    method,
    headers: { "x-upload-key": masterKey(), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`${res.status}: ${data.error ?? "the relay refused"}`);
    process.exit(1);
  }
  return data;
}

if (command === "create" && name) {
  const { key } = await call("POST", "/admin/keys", { name });
  console.log(`A key for ${name}. It is shown only now. Don't send it: paste it in with them on the setup call.\n\n  ${key}\n`);
  console.log("In their VennMeet popup: Advanced → Upload key → Save.");
} else if (command === "list") {
  const { keys } = await call("GET", "/admin/keys");
  if (!keys.length) console.log("No teacher keys issued.");
  for (const k of keys) console.log(`  ${k.name.padEnd(32)} issued ${k.created.slice(0, 10)}`);
} else if (command === "revoke" && name) {
  const { revoked } = await call("DELETE", `/admin/keys/${encodeURIComponent(name)}`);
  console.log(`Revoked ${name}'s key${revoked > 1 ? `s (${revoked})` : ""}. Their saved lessons stay; they can't save new ones.`);
} else {
  console.error("usage: node deploy/teacher-key.mjs create <name> | list | revoke <name>   [--relay URL]");
  process.exit(2);
}
