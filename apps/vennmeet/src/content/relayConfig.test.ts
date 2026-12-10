import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RELAY, parseRelay, resolveRelay, sharedLayerUrl } from "./relayConfig";

test("the production relay is the default", () => {
  assert.equal(DEFAULT_RELAY, "https://relay.vennmeet.dev");
  assert.equal(resolveRelay(undefined), "wss://relay.vennmeet.dev");
  assert.equal(resolveRelay(""), "wss://relay.vennmeet.dev");
});

test("a secure address works anywhere; a bare host is taken as https", () => {
  assert.equal(parseRelay("https://staging.example.org"), "wss://staging.example.org");
  assert.equal(parseRelay("wss://staging.example.org:8443/"), "wss://staging.example.org:8443");
  assert.equal(parseRelay("relay.example.org"), "wss://relay.example.org");
});

test("plain ws/http only for this computer, which is all a call page allows", () => {
  assert.equal(parseRelay("ws://localhost:8788"), "ws://localhost:8788");
  assert.equal(parseRelay("http://127.0.0.1:8787"), "ws://127.0.0.1:8787");
  assert.equal(parseRelay("http://relay.example.org"), null);
  assert.equal(resolveRelay("ws://192.168.1.5:8788"), "wss://relay.vennmeet.dev", "an unusable override falls back to the default");
});

test("anything that isn't a web address is refused", () => {
  for (const bad of ["ftp://x.org", "javascript:alert(1)", "not a url at all", 42, null]) {
    assert.equal(parseRelay(bad), null, String(bad));
  }
});

test("propose asks for a new room; join and rejoin name the code", () => {
  assert.equal(sharedLayerUrl("wss://relay.vennmeet.dev", { type: "propose" }), "wss://relay.vennmeet.dev/shared/new");
  assert.equal(sharedLayerUrl("ws://localhost:8788", { type: "join", code: "ABC234" }), "ws://localhost:8788/shared/ABC234");
});
