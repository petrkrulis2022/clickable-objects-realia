// Sets up VennMeet's paid plan in Paddle, once per environment, and safely again (it finds what already exists):
//   - the product "VennMeet for teachers"
//   - two prices with a 14-day trial: €12 a month and €99 a year, VAT included
//   - the notification destination that sends subscription and payment events to the relay
//   - the default payment link: the pricing page, where Paddle sends customers to pay or change their card
//     (live: only once Paddle has approved vennmeet.dev; until then the script says so, run it again later)
//
//   node deploy/paddle-setup.mjs [--env sandbox|live] [--relay https://relay.vennmeet.dev] [--site https://vennmeet.dev]
//
// Reads the Paddle API key from ~/.config/vennmeet/paddle-<env>-api-key (save it there yourself; never paste it
// into a chat or a file in the repo). Writes the destination's secret to ~/.config/vennmeet/paddle-<env>-webhook-secret
// (chmod 600) for the relay. Prints only ids, never a key or a secret.
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const env = arg("env", "sandbox");
if (env !== "sandbox" && env !== "live") throw new Error("--env is sandbox or live");
const relay = arg("relay", "https://relay.vennmeet.dev").replace(/\/$/, "");
const site = arg("site", "https://vennmeet.dev").replace(/\/$/, "");
// PADDLE_API_BASE is only for testing this script against a local stand-in for Paddle.
const api = process.env.PADDLE_API_BASE || (env === "live" ? "https://api.paddle.com" : "https://sandbox-api.paddle.com");
const dir = join(homedir(), ".config", "vennmeet");
const keyFile = join(dir, `paddle-${env}-api-key`);
const secretFile = join(dir, `paddle-${env}-webhook-secret`);
if (!existsSync(keyFile)) {
  console.error(`No API key at ${keyFile}. Save it there first (see deploy/README.md, "Paid plans").`);
  process.exit(2);
}
const apiKey = readFileSync(keyFile, "utf8").trim();

async function call(method, path, body) {
  const res = await fetch(`${api}${path}`, {
    method,
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", "paddle-version": "1" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Paddle's error says what's wrong (a field, a permission); it never contains the key.
    throw new Error(`${method} ${path}: ${res.status} ${json?.error?.code ?? ""} ${json?.error?.detail ?? ""}`.trim());
  }
  return json.data;
}

const APP = "vennmeet";
const EVENTS = [
  "subscription.created", "subscription.activated", "subscription.trialing", "subscription.updated",
  "subscription.past_due", "subscription.paused", "subscription.resumed", "subscription.canceled",
  "transaction.completed",
];

// 1. The product.
const products = await call("GET", "/products?status=active&per_page=200");
let product = products.find((p) => p.custom_data?.app === APP);
if (!product) {
  product = await call("POST", "/products", {
    name: "VennMeet for teachers",
    description: "VennMeet inside Google Meet: lessons with a shared layer, your plan under the webcam, meetings and interview practice. Students and guests join free.",
    tax_category: "standard",
    custom_data: { app: APP },
  });
  console.log(`created product      ${product.id}`);
} else console.log(`product              ${product.id}`);

// 2. The two prices, each with a 14-day trial.
const prices = await call("GET", `/prices?product_id=${product.id}&status=active&per_page=200`);
const wanted = [
  { plan: "monthly", name: "Monthly", description: "VennMeet for teachers, monthly", amount: "1200", interval: "month" },
  { plan: "yearly", name: "Yearly", description: "VennMeet for teachers, yearly", amount: "9900", interval: "year" },
];
const ids = {};
for (const w of wanted) {
  // Matched by plan AND amount: after a price change the old price stays for the people already on it, and the
  // new amount gets a price of its own.
  let price = prices.find((p) => p.custom_data?.plan === w.plan && p.unit_price?.amount === w.amount);
  for (const old of prices.filter((p) => p.custom_data?.plan === w.plan && p.unit_price?.amount !== w.amount)) {
    console.log(`older ${w.plan} price ${old.id} (${old.unit_price?.amount} cents) is still active: subscribers on it keep it; archive it in Paddle once nobody is`);
  }
  if (!price) {
    price = await call("POST", "/prices", {
      product_id: product.id,
      name: w.name,
      description: w.description,
      unit_price: { amount: w.amount, currency_code: "EUR" },
      billing_cycle: { interval: w.interval, frequency: 1 },
      trial_period: { interval: "day", frequency: 14 },
      tax_mode: "internal", // the price includes VAT, as the pricing page says
      quantity: { minimum: 1, maximum: 1 },
      custom_data: { app: APP, plan: w.plan },
    });
    console.log(`created price ${w.plan.padEnd(7)} ${price.id}`);
  } else console.log(`price ${w.plan.padEnd(7)}        ${price.id}`);
  ids[w.plan] = price.id;
}

// 3. Where Paddle sends its notifications: the relay, which checks each one against the destination's secret.
const destination = `${relay}/billing/paddle`;
const settings = await call("GET", "/notification-settings");
let setting = settings.find((s) => s.destination === destination);
if (!setting) {
  setting = await call("POST", "/notification-settings", {
    description: "VennMeet relay: keys for paid plans",
    destination,
    type: "url",
    subscribed_events: EVENTS,
    api_version: 1,
    include_sensitive_fields: false,
  });
  console.log(`created destination  ${setting.id}  → ${destination}`);
} else console.log(`destination          ${setting.id}  → ${destination}`);
if (setting.endpoint_secret_key) {
  writeFileSync(secretFile, setting.endpoint_secret_key, { mode: 0o600 });
  chmodSync(secretFile, 0o600);
  console.log(`saved its secret to  ${secretFile} (not shown)`);
}

// 4. The default payment link. Paddle won't open a checkout without one, and its emails send customers there to pay
//    an open invoice or change their card (?_ptxn=...): the pricing page, whose Paddle.js opens that checkout.
const payLink = `${site}/pricing/`;
let payLinkSet = false;
try {
  const current = await call("GET", "/settings/checkout-url").catch(() => null);
  if (current?.default_url === payLink) payLinkSet = true;
  else {
    await call("PATCH", "/settings/checkout-url", { default_url: payLink });
    payLinkSet = true;
  }
  console.log(`default payment link ${payLink}`);
} catch (e) {
  console.log(`default payment link NOT SET: ${e.message}`);
  console.log(env === "live"
    ? "  (live needs vennmeet.dev approved first: My account > Settings > Website approval. Run this script again after.)"
    : "  (set it by hand: Checkout > Checkout configuration > Default payment link, or give the API key checkout settings access)");
}

console.log(`
Next:
  1. Put these into site/billing.js (ACCOUNTS.${env}), with your client-side token (${env === "live" ? "live_" : "test_"}…):
       monthly: "${ids.monthly}"
       yearly:  "${ids.yearly}"
  2. Give the relay the destination's secret (read from the file, never shown):
       apps/realia-relay-cf/node_modules/.bin/wrangler secret put PADDLE_WEBHOOK_SECRET -c apps/realia-relay-cf/wrangler.toml < ${secretFile}`);
if (!payLinkSet) console.log("  3. The default payment link is still missing (above): checkouts won't open until it is set.");
