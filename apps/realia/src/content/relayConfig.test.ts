import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RELAY, parseRelay, resolveRelay } from "./relayConfig";

test("the default is the production relay, over https and wss", () => {
  assert.equal(DEFAULT_RELAY, "https://relay.vennmeet.dev");
  assert.deepEqual(resolveRelay(undefined), { http: "https://relay.vennmeet.dev", ws: "wss://relay.vennmeet.dev" });
});

test("an https or wss address is used as typed, with the path and slash dropped", () => {
  assert.deepEqual(parseRelay("https://relay.example.com/"), { http: "https://relay.example.com", ws: "wss://relay.example.com" });
  assert.deepEqual(parseRelay("wss://relay.example.com:8443/x?y=1"), { http: "https://relay.example.com:8443", ws: "wss://relay.example.com:8443" });
  assert.deepEqual(parseRelay("  relay.example.com  "), { http: "https://relay.example.com", ws: "wss://relay.example.com" });
});

test("plain http and ws are only allowed to localhost, where Chrome permits them on an https page", () => {
  assert.deepEqual(parseRelay("http://localhost:8787"), { http: "http://localhost:8787", ws: "ws://localhost:8787" });
  assert.deepEqual(parseRelay("ws://127.0.0.1:8787"), { http: "http://127.0.0.1:8787", ws: "ws://127.0.0.1:8787" });
  assert.equal(parseRelay("http://relay.example.com"), null);
  assert.equal(parseRelay("ws://192.168.1.20:8787"), null);
});

test("something that isn't an address falls back to the default instead of breaking the connection", () => {
  for (const bad of ["", "   ", "ftp://relay.example.com", "javascript:alert(1)", "not a url at all", null, undefined, 42]) {
    assert.deepEqual(resolveRelay(bad), resolveRelay(undefined), String(bad));
  }
});
