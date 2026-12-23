# Putting VennMeet online: all on Cloudflare

Everything runs on one Cloudflare account, as two Workers deployed with wrangler from this repository:

| Address | What it is | On Cloudflare | Config |
|---|---|---|---|
| **https://vennmeet.dev** (www redirects here) | the website and the install guides | a Worker serving `site/` as static assets | `deploy/site/wrangler.toml` |
| **https://relay.vennmeet.dev** | the relay both extensions connect to: Realia lesson rooms and VennMeet shared layers | a Worker, one Durable Object per lesson room and per shared layer, R2 for saved lessons, audio and reports | `apps/realia-relay-cf/wrangler.toml` |

Do the relay first: a teacher who installs the extension and cannot connect has nothing.

**Deployed 2026-12-10** to the Cloudflare account that holds the vennmeet.dev zone, next to (and separate from) the
Touchstone Workers: Workers `vennmeet-site` and `vennmeet-relay`, R2 bucket `vennmeet-relay-data`. R2 is enabled, the
upload key is set (a copy is in `~/.config/vennmeet/relay-upload-key` on the machine that deployed it), and both
live checks pass. To update, run the deploy command of the part you changed; the steps below are also how to
rebuild it from scratch.

All commands run from the repository root unless a `cd` says otherwise. `npm run …` works everywhere; `pnpm …`
does the same where pnpm is installed.

## 0. Once, before the first deploy

1. **The domain.** vennmeet.dev must be a zone on this Cloudflare account, status *Active* (its nameservers point to
   Cloudflare).
2. **Clear the three names.** In the zone's DNS records, delete any A, AAAA or CNAME record for `vennmeet.dev`,
   `www` or `relay` (a registrar's parking page, an old host). Deploying creates these records itself and refuses a
   name that already has one. Leave MX and TXT records alone: they are email.
3. **Install and log in.**
   ```bash
   corepack pnpm install            # or: pnpm install
   cd apps/realia-relay-cf
   npx wrangler login               # opens the browser once
   npx wrangler whoami              # shows the account it will deploy to
   ```
   Wrangler is pinned to 3.114 because this machine has Node 20; wrangler 4 needs Node 22.12 or newer.
4. **The storage bucket.**
   ```bash
   npx wrangler r2 bucket create vennmeet-relay-data
   ```
   If Cloudflare asks you to enable R2 first (it may ask for a payment method), do it in the dashboard under R2.
   The free allowance still applies.

## 1. The relay: relay.vennmeet.dev

```bash
npm run deploy:relay                    # builds the lesson code, typechecks, deploys
cd apps/realia-relay-cf
openssl rand -base64 24                 # make an upload key; keep it, it is how you save lessons
npx wrangler secret put UPLOAD_KEY      # paste it when asked
```

The deploy creates `relay.vennmeet.dev` with its certificate, the room objects, and the link to the bucket. Until
the upload key is set, saving lessons is switched off (the relay answers 503); lessons play.

The same relay serves both extensions:

- **Realia lesson rooms**, at `/room/<CODE>`, from Meet. Lessons and reports are kept in R2.
- **VennMeet shared layers**, at `/shared/new` (propose; the relay picks the six-character code) and
  `/shared/<CODE>` (join or rejoin), from Meet, Zoom (web) and Teams. A shared layer lives only in memory, exists
  only while someone is connected, and is gone when the last person leaves. Nothing is written to storage and
  nothing about the cards is logged. The VennMeet extension opens no connection at all until someone proposes
  or joins a shared layer.

Saving your own lessons from the extension: the extension's popup, **Advanced**, paste the upload key.

**Teachers' own keys.** Pilot teachers never get the master key. Each gets their own, which you can revoke
without touching anyone else (the relay keeps only each key's fingerprint and the name you gave it):

```bash
npm run teacher-key -- create jana.novakova     # shown once: paste it in with her on the setup call
npm run teacher-key -- list                     # names and dates, never keys
npm run teacher-key -- revoke jana.novakova     # her saved lessons stay; she can't save new ones
```

The command reads your master key from `~/.config/vennmeet/relay-upload-key` (or `$VENNMEET_MASTER_KEY`).

**Don't send a teacher their key.** Paste it in with them during the pilot's setup call: their VennMeet popup,
**Advanced** → **Upload key** → **Save**. Thirty seconds on a call, and they never meet the Advanced menu on their
own. To replace a key, revoke it and create a new one.

| Setting | Kind | Default | Meaning |
|---|---|---|---|
| `UPLOAD_KEY` | secret | none, so saving is off | needed to save a lesson |
| `ALLOWED_ORIGINS` | variable | `https://meet.google.com` | only a page from here may open a lesson room |
| `SHARED_ALLOWED_ORIGINS` | variable | Meet, `app.zoom.us`, `teams.microsoft.com`, `teams.live.com` | only a page from here may open a shared layer |
| `PUBLIC_URL` | variable | `https://relay.vennmeet.dev` | used in the report links the relay writes to its log |
| `SITE_ORIGINS` | variable | `https://vennmeet.dev` | website pages that may call the relay: the thank-you page, homework links, the teacher studio |
| `ANTHROPIC_API_KEY` | secret | none, so VennMeet AI is off | the Anthropic key behind VennMeet AI (section 6) |
| `STUDIO_AI_MONTHLY_USD` | variable | `1.00` | each key's VennMeet AI allowance a month, in US dollars (section 6) |

A lesson room holds at most the teacher and one student; a shared layer at most eight connections. A third person in
a lesson, or a ninth in a shared layer, is turned away. Messages over 64 KB close the connection.

**Deploy outside lesson and meeting times.** A deploy restarts the room objects, so a lesson or a shared layer that
is open at that moment is cut off and has to start again.

**Check it from outside:**

```bash
npm run verify:relay
```

It checks the certificate and `/health`, that a connection from Meet joins a lesson room, that a connection from any
other website is refused, that saving a lesson without the key is refused, and that a shared layer proposed from Meet
can be joined from Teams but not opened from any other website. Each run leaves one small test report in the bucket,
under the lesson code it prints; delete it with `npx wrangler r2 object delete vennmeet-relay-data/reports/<CODE>.html` (and `.seed.json`, `.token`).

`apps/realia-relay` and `apps/vennmeet-relay` (the Node versions) stay for local development only. Both extensions
default to `https://relay.vennmeet.dev`; each popup's **Advanced** section can point at another relay.

## 2. The site: vennmeet.dev

```bash
npm run deploy:site
```

This runs the site Worker's tests, then uploads `site/` with a small Worker in front (`deploy/site/worker.js`).
The deploy creates `vennmeet.dev` and `www.vennmeet.dev` with their certificates. The Worker:

- sends `www.vennmeet.dev` and plain `http://` to `https://vennmeet.dev` (301, the path and query are kept);
- adds the security headers to every response (`nosniff`, `strict-origin-when-cross-origin`, `SAMEORIGIN`);
- marks the student page `/join/` and the homework links `/x/…` as not for search engines;
- serves every homework link, `/x/<id>`, with the one player page `site/x/index.html` (section 6).

Unknown addresses get `site/404.html`. `/install` and `/join` redirect to `/install/` and `/join/`. The student
link to send is **https://vennmeet.dev/join**.

There is no build step, with one exception: the homework player's script, `site/x/player.js`, is built from
`apps/exercise-player` (section 6). Otherwise edit a file in `site/`, run `npm run deploy:site` again, and that is
the whole update.

**Try it locally first:** `npm run dev:site`, then open http://localhost:8799 (Ctrl+C stops it). The www and https
redirects can't be seen locally, because wrangler rewrites the address; `node --test deploy/site/` tests them.

**Check it** (this is also the test for relative paths, the thing that usually breaks when a site moves):

```bash
npm run verify:site
```

The lines marked `wait` are the screenshots you haven't supplied yet; the pages show a marked placeholder for those.

## 3. What it costs

From Cloudflare's pricing pages, December 2026:

| | Free plan | Workers Paid ($5 a month minimum) |
|---|---|---|
| Worker requests | 100,000 a day, shared by both Workers | far more, then billed per use |
| Lesson rooms and shared layers (Durable Object time) | 13,000 GB-s a day: about 34 fifty-minute lessons | 400,000 GB-s a month: about 1,000 fifty-minute lessons, then $12.50 per million GB-s |
| Storage (R2) | 10 GB, 1 million writes and 10 million reads a month | the same, then billed per use |

- **Rooms.** A lesson room or a shared layer stays in memory while anyone is connected, and that time is what
  counts: a fifty-minute lesson is about 375 GB-s, a one-hour meeting with a shared layer about 450 GB-s, however
  many messages they send. A meeting without a shared layer costs nothing.
- **Every site request counts as a Worker request.** The Worker runs first so that the redirects and headers
  apply everywhere. One page view is roughly 5 to 10 requests.
- **On the free plan, running out means errors, not a bill.** Lessons fail to connect, or the site answers
  429, until the limits reset at 00:00 UTC.

Move the account to Workers Paid before the first real pilot lesson.

## 4. Before a teacher can use it

- **Chrome Web Store.** One extension, VennMeet: `cd apps/vennmeet && npm run package` writes
  `apps/vennmeet/release/vennmeet-<version>.zip`. Everything the listing form asks for, except the screenshots,
  is in `docs/store/`. Put the listing's address in `site/guide.js` (the one `STORE` placeholder). While it is
  still a placeholder, the install pages show a red "not ready to send" bar by themselves.
- **Screenshots.** Seven files go in `site/img/guide/`: `store`, `permission`, `popup-join`, `meet-student`,
  `popup-created`, `lessons`, `meet-teacher` (`.png`). Each placeholder on the pages says what it must show and its
  size. Drop a file in at that name and its placeholder is replaced; nothing else to edit. The Czech page quotes
  Chrome's wording of the permission box from memory: check it against your own screenshot. The five store
  screenshots are listed in `docs/store/screenshots.md`.

## 5. Paid plans (Paddle)

Teachers (hosts) pay; students and guests never do. €12 a month or €99 a year, a 14-day trial with the card taken
at the start. Paddle is the merchant of record: it sells the plan, takes the card, issues invoices and handles VAT.
The relay only keeps what lets a teacher in (src/billing.ts): the key's fingerprint, the subscription id, its
status and until when, and Paddle's customer id. No name, email, card or address.

How it fits together:

- `site/pricing/` opens Paddle's checkout (`site/billing.js`: token, price ids, sandbox or live).
- Paddle sends signed notifications to `POST /billing/paddle`. The first one for a subscription makes a key
  (`keys/<sha256>` with `until`); later ones move `until` (renewal, cancellation, failed payment + 3 days' grace).
- `site/thanks/` asks `POST /billing/claim` for the new key: shown once, then deleted (unclaimed after 30 days:
  deleted by the daily job).
- The extension: popup → **Your key** shows the plan (`GET /billing/status`) and **Manage plan** opens Paddle's
  customer portal (`POST /billing/portal`).
- `BILLING_ENFORCED=1` makes creating a room need a working key (`?k=` on `/room/new` and `/shared/new`; refused
  with close code 4402). Pilot keys never run out. Joining is always free. Off until launch.
- Lost key: `POST /admin/billing/reissue {"subscription_id":"sub_..."}` with the master key (the subscription id is
  in Paddle's dashboard, found by the teacher's email).

### Sandbox (test cards, no real money)

1. Sign up at sandbox-vendors.paddle.com/signup. My account > Settings > Authentication: an **API key** (sandbox:
   all permissions is fine) and a **client-side token** (`test_…`, public by design). Save the API key without showing it:
   `read -s -p "Paddle sandbox API key: " K && printf %s "$K" > ~/.config/vennmeet/paddle-sandbox-api-key && chmod 600 ~/.config/vennmeet/paddle-sandbox-api-key && unset K`
2. Deploy the relay (it then has `/billing/*`; nothing changes for anyone while `BILLING_ENFORCED` is off).
3. `node deploy/paddle-setup.mjs --env sandbox` creates the product, both prices, the notification destination and
   the default payment link (`https://vennmeet.dev/pricing/`: Paddle opens no checkout without one, and its emails
   send customers there with `?_ptxn=` to pay an open invoice or change their card). It saves the destination's
   secret to `~/.config/vennmeet/paddle-sandbox-webhook-secret`. Safe to run again: it reuses what exists.
4. `apps/realia-relay-cf/node_modules/.bin/wrangler secret put PADDLE_WEBHOOK_SECRET -c apps/realia-relay-cf/wrangler.toml < ~/.config/vennmeet/paddle-sandbox-webhook-secret`
   and, for Manage plan, `... secret put PADDLE_API_KEY ... < ~/.config/vennmeet/paddle-sandbox-api-key`.
5. Put the token and the two price ids into `site/billing.js` (ACCOUNTS.sandbox). Test locally (`npm run dev:site` after removing the
   payment lines from `site/.assetsignore`, or any static server on `site/`) with Paddle's test card
   4242 4242 4242 4242. Local runs need the relay's `SITE_ORIGINS` to include the local address. Check:
   - the thank-you page shows a key, once; reloading it doesn't show it again;
   - popup → **Your key** → Save: "Free trial: 14 days left";
   - **Manage plan** opens Paddle's portal; cancel there: the key keeps working to the end of the trial or paid period;
   - in Paddle (Subscriptions → the subscription → update payment method) the link lands on the pricing page,
     the card form opens, and finishing says "Your plan carries on" (no new key).

### Going live (real payments)

Paddle's checks take time, so start 1–3 straight away, in parallel with the sandbox.

1. **Live account** at vendors.paddle.com/signup, in the company's name. Paddle > Get started asks for the owner's
   personal details (date of birth, home address: they go to Paddle only, never onto the site), the company's
   legal name, IČO and registered office, and vennmeet.dev. Verification usually takes minutes, sometimes longer.
   Bank account: Business account > Payouts > Payout settings.
2. **Website** (Paddle's domain review checks it): the company's name, IČO and registered office in `site/terms/`
   (the `[[…]]` marks) and the effective date, never the owner's personal name or address. Terms, Refunds and
   Privacy must be reachable from the site's navigation (footer links), the prices must match Paddle's (a
   screenshot of the pricing page is accepted while it isn't public), and contact@vennmeet.dev must be reachable
   from the home page. Deploy, then My account > Settings > Website approval: submit vennmeet.dev (mostly
   automatic; a manual review takes 5–7 business days).
3. **Live keys**: a live API key saved to `~/.config/vennmeet/paddle-live-api-key` (same `read -s` line), and a
   live client-side token (`live_…`).
4. When the domain is approved: `node deploy/paddle-setup.mjs --env live` (run before approval, it sets up
   everything except the default payment link and says so; run it again after). Then step 4 above with the live
   files, `PADDLE_ENV = "live"` in `apps/realia-relay-cf/wrangler.toml` [vars], deploy the relay; the live token
   and price ids into `site/billing.js` (ACCOUNTS.live) and `ENV = "live"` there.
5. The privacy page: add the "Platby / Payments" section below, and the Paddle line in "Who handles it".
6. Remove the payment lines from `site/.assetsignore`; add Pricing to the home page and the footers; deploy the site.
7. **A real test, nothing charged**: buy the monthly plan on vennmeet.dev with your own card. The trial takes the
   card but charges nothing for 14 days. Check the key and Your key as in the sandbox, then Manage plan → cancel.
   Nothing is ever charged if it's cancelled inside the trial.
8. Chrome Web Store: a new extension version with **Your key**, and the listing marked "contains in-app purchases".
9. Tell the pilot teachers, then set `BILLING_ENFORCED = "1"` in [vars] and deploy the relay.

Refunds (14 days, any payment) and cancellations are done in Paddle's dashboard; Paddle's notification moves the
key's end date by itself. A refund doesn't stop the plan: cancel the subscription too, if that's what was asked.

The privacy section to add at launch (keep both languages, change both together):

```html
<h2><span class="cs">Platby</span><span class="en">Payments</span></h2>
<p><span class="cs">Plán pro lektory prodává náš prodejce Paddle.com, obchodník u všech našich objednávek. Údaje k platbě (jméno, e-mail, karta, adresa pro fakturu) zadáváte Paddle a zpracovává je Paddle podle svých <a href='https://www.paddle.com/legal/privacy'>zásad ochrany soukromí</a>; my je nedostáváme. Relay VennMeet od Paddle dostane jen identifikátory předplatného a zákazníka, stav předplatného a do kdy platí. Z vašeho klíče si nechá jen otisk. Nový klíč čeká na stránce s poděkováním, dokud ho nezobrazíte, nejdéle 30 dní; pak se smaže.</span><span class="en">The plan for teachers is sold by our reseller Paddle.com, the merchant of record for all our orders. Your payment details (name, email, card, billing address) go to Paddle and are handled under Paddle's <a href='https://www.paddle.com/legal/privacy'>privacy notice</a>; we don't receive them. The VennMeet relay gets from Paddle only the subscription and customer ids, the subscription's status and until when it runs. Of your key it keeps only a fingerprint. A new key waits for the thank-you page until you see it, at most 30 days; then it is deleted.</span></p>
```

## 6. Homework links and VennMeet AI

The teacher studio saves interactive homework, and can write it with VennMeet AI: Claude on VennMeet's Anthropic
account, for teachers who haven't connected their own AI. Both are on the relay under `/studio/*` (a teacher's key
as `Authorization: Bearer <key>`: a pilot key, a paid key in its time, or the master key) and are called from
vennmeet.dev (`SITE_ORIGINS`) or the extension. Endpoints: the header of `apps/realia-relay-cf/src/studio.ts`.

- **Homework links.** `POST /studio/exercises` checks a set (format, limits, no HTML: `packages/vennmeet-exercises`)
  and stores it in R2 as `ex/<id>.json`, with the key's fingerprint as its owner. The student opens
  `https://vennmeet.dev/x/<id>`: `site/x/index.html` and `site/x/player.js`, which fetch `GET /ex/<id>` from the
  relay. A teacher lists and deletes only their own sets. A set stays until it is deleted.
- **Slides.** `PUT /studio/exercises/<id>/slides` with `{ "slides": [{ "title": "...", "image": "data:image/webp;base64,..." }] }`
  replaces a set's slides (PNG, JPEG or WebP, checked by their first bytes; at most 30, 1.5 MB each; only the key
  that saved the set). They are kept beside the set in R2 (`exslides/<id>...`), go when the set is deleted, and
  appear on the page as the **Slides** button (Rule · Slides · Start again). 1920×1080 WebP keeps a slide under
  100 KB. Only a teacher's own slides: never pages from a coursebook (the slides are public at the link).
  In the studio, the review's **Slides** tab makes them in the browser: a lesson-plan picture (no student name),
  PDF pages (PDF.js, vendored in `apps/vennmeet-studio/vendor/pdfjs/`, loaded only when a PDF is added) and
  pictures. Publishing saves them with the set; a published set's slides can be changed and saved again.
- **The player is built.** After changing `apps/exercise-player` or `packages/vennmeet-exercises`:
  ```bash
  npm run build:player          # tests the format package, then writes site/x/player.js
  npm run deploy:site
  ```
  Commit `site/x/player.js` with the change. `npm run deploy:relay` builds the format package itself.
- **VennMeet AI needs the relay's Anthropic key**, once:
  ```bash
  apps/realia-relay-cf/node_modules/.bin/wrangler secret put ANTHROPIC_API_KEY -c apps/realia-relay-cf/wrangler.toml
  ```
  Until it is set, `POST /studio/ai` answers 503 and the studio says to connect your own AI. The model is
  `claude-haiku-5-5`: $0.10 per million input tokens and $0.50 per million output tokens for a request of up to
  100K input tokens, $0.50 and $2.50 above that.
- **The allowance.** Each key may spend `STUDIO_AI_MONTHLY_USD` a month (default `"1.00"` US dollars; set it in
  `[vars]` of `apps/realia-relay-cf/wrangler.toml`; `"0"` switches VennMeet AI off for everyone). The relay counts
  it per key fingerprint in R2, `usage/<fingerprint>/<YYYY-MM>.json`, checks it before each call and adds the call
  after. When it is used up the studio gets 402, with the date it starts again (the 1st of next month, UTC).
- **What is kept.** Exercise sets, lessons sent to the extension (below), and the usage counters. Prompts, coursebook PDFs and replies exist only for the
  length of the call: never written to R2, never logged (`src/studio.test.ts` checks the bucket and the log).
  Before the studio goes public, the privacy page needs these: exercise sets (what, where, until deleted), VennMeet
  AI (sent to Anthropic for the reply, not kept by VennMeet), and the monthly counters.

**Privacy page, before the studio opens** (add to `site/privacy/index.html`, both languages, in the table of what
is kept and in "Who handles it"; change both together if the behaviour changes):

```html
<tr><th><span class="cs">Domácí úkoly (odkazy)</span><span class="en">Homework links</span></th><td><span class="cs">Cvičení, které lektor uloží: název, věty, odpovědi. U něj otisk lektorova klíče a datum. Otevře ho každý, kdo má odkaz (vyhledávače ho neukazují). Zůstává, dokud ho lektor nesmaže. Odpovědi studenta zůstávají v jeho prohlížeči; nic o studentovi neukládáme.</span><span class="en">An exercise set a teacher saves: its title, sentences and answers, with a fingerprint of the teacher's key and the date. Anyone with the link can open it (search engines don't show it). It stays until the teacher deletes it. A student's answers stay in their browser; we keep nothing about the student.</span></td></tr>
<tr><th><span class="cs">VennMeet AI ve studiu</span><span class="en">VennMeet AI in the studio</span></th><td><span class="cs">Co lektor napíše nebo nahraje (třeba PDF z učebnice), jde přes relay k Anthropicu (Claude), aby přišla odpověď. VennMeet to neukládá ani nezapisuje do logů. Zůstane jen měsíční součet, kolik AI lektorův klíč spotřeboval.</span><span class="en">What a teacher types or uploads (a coursebook PDF, say) passes through the relay to Anthropic (Claude) for the reply. VennMeet doesn't keep it or log it. All that stays is a monthly total of how much AI the teacher's key used.</span></td></tr>
<tr><th><span class="cs">Lekce poslané do rozšíření</span><span class="en">Lessons sent to the extension</span></th><td><span class="cs">Když lektor ve studiu klikne na „Poslat do VennMeet“: název lekce a jeho poznámky (kroky, co říct, klíč), u nich otisk lektorova klíče a datum. Vidí je jen ten, kdo má stejný klíč. Zůstávají, dokud je lektor nesmaže. Materiály lektora (učebnice, PDF) mezi nimi nejsou.</span><span class="en">When a teacher presses “Send to VennMeet” in the studio: the lesson's title and the teacher's notes (the steps, what to say, the keys), with a fingerprint of the teacher's key and the date. Only the same key can see them. They stay until the teacher deletes them. The teacher's materials (coursebooks, PDFs) are never among them.</span></td></tr>
<tr><th><span class="cs">Vlastní AI lektora</span><span class="en">A teacher's own AI</span></th><td><span class="cs">Kdo si ve studiu připojí vlastní AI (Claude, ChatGPT, Gemini, OpenRouter, Muse, Grok), jeho klíč i obsah jdou z jeho prohlížeče rovnou k tomuto poskytovateli. VennMeet je nedostane. Nahrané soubory zůstávají v prohlížeči lektora.</span><span class="en">A teacher who connects their own AI in the studio (Claude, ChatGPT, Gemini, OpenRouter, Muse, Grok) sends their key and content from their browser straight to that provider. VennMeet never receives them. Uploaded files stay in the teacher's browser.</span></td></tr>
```

"Who handles it" gets: Anthropic (VennMeet AI in the studio), under its
[commercial terms](https://www.anthropic.com/legal/commercial-terms).

**Try it locally.** Run the relay with a local key and the local site allowed, save a set, open it:

```bash
cd apps/realia-relay-cf && npx wrangler dev --port 8787 --var UPLOAD_KEY:dev-key --var SITE_ORIGINS:http://localhost:8799
# in another terminal, from the repository root:
npm run dev:site
curl -s -X POST http://localhost:8787/studio/exercises -H "authorization: Bearer dev-key" \
  -H "content-type: application/json" -d "{\"set\": $(cat packages/vennmeet-exercises/src/fixtures/perfect-or-continuous.json)}"
# then open http://localhost:8799/x/<id from the answer>  (a local page reads from localhost:8787;
# ?relay=http://localhost:<port> picks another local relay)
```

### Teacher studio: vennmeet.dev/studio/

The studio (`apps/vennmeet-studio`, plain TypeScript and DOM, built with Vite) is where a teacher turns materials
and a planning chat into a lesson: a homework set, their notes for the extension, an A4 sheet and a Meet background.
The generator is `packages/lesson-gen` (shared prompts, strict checks, one retry, then the error and the AI's raw
answer); decks pass `@vennmeet/shared`'s `checkDeck`, the same validator as the extension's import and the relay.

- **Build it** after changing the studio or a package it uses, then commit `site/studio/` (an `index.html` and
  hashed files in `assets/`; the build empties the folder first):
  ```bash
  npm run build:studio          # builds and tests the packages, checks the words, tests and builds the studio
  npm run deploy:site
  ```
- **Routes it uses** (relay, Bearer key): `GET /studio/me`, `POST|GET /studio/exercises`, `DELETE /studio/exercises/<id>`,
  `POST /studio/ai`, and for the extension `POST|GET /studio/lessons`, `GET|DELETE /studio/lessons/<id>`. A lesson is
  stored as `studio/lessons/<id>.json` (title, checked deck, homework set id; owner = key fingerprint), 300 per key.
  The extension's popup lists `GET /studio/lessons` under "From your studio" in the notes picker when a key is saved
  in "Your key", and imports a chosen lesson once (no new permission: the relay allows extension origins by CORS).
- **What stays in the browser.** Only `vm-lang`, `vm-studio-key` (the VennMeet key) and `vm-studio-ai` (the AI choice,
  and the teacher's own provider key, which goes only to that provider). Materials, the chat and the lesson live in
  the page's memory; nothing else may be written (`src/store.ts` refuses other keys).
- **Its policy** (`deploy/site/worker.js`, tested in `worker.test.mjs`): `/studio/*` gets its own
  Content-Security-Policy: `script-src 'self'` (no inline code), `style-src 'self'` and Google Fonts, `connect-src`
  only `'self'`, `https://relay.vennmeet.dev` and the six AI providers (api.anthropic.com, api.openai.com,
  generativelanguage.googleapis.com, openrouter.ai, api.meta.ai, api.x.ai), `img-src 'self' data: blob:`,
  `frame-src 'self'` (the player's preview), `frame-ancestors 'none'`; plus `X-Frame-Options: DENY` and
  `X-Robots-Tag: noindex`. On localhost only, `http://localhost:*` and `http://127.0.0.1:*` are added for a local relay.
- **Locally:** run the relay as above (with `--var SITE_ORIGINS:http://localhost:8799`) and `npm run dev:site`, then
  open `http://localhost:8799/studio/?relay=http://127.0.0.1:8787` (`?relay=` is ignored on the live site). Use
  `127.0.0.1` for the relay: `wrangler dev --local-upstream` rewrites `http://localhost` inside response headers,
  which spoils the policy's `http://localhost:*` source on a local copy (the live policy has no local sources).
- **Before the studio is announced**, the privacy page needs the rows above (homework links, VennMeet AI, lessons sent
  to the extension, a teacher's own AI). `site/studio/` is served by the next `deploy:site`; to hold it back until
  then, add `studio` to `site/.assetsignore`.

## 7. Known gaps (not fixed here)

- **The lesson report.** After each lesson the relay stores a report in R2 and writes its link to the relay's log.
  The teacher doesn't see that link yet. For the pilot, find it in the dashboard: Workers & Pages, vennmeet-relay,
  Observability, search for `report ready`. The log is kept for a few days; `npx wrangler tail vennmeet-relay`
  shows it live. The real fix is for the teacher's panel to show the link when the lesson ends.
- **Rate limits.** Rooms are capped at two people and messages at 64 KB, but there is no per-address limit. If the
  relay is abused, add a rate-limiting rule for `relay.vennmeet.dev` in the zone's Security settings.
- **Two other services still run only on a local machine.** Until each is moved, its feature works only where
  it runs:
  - the lesson-draft service: `apps/meeting-assist`, `localhost:8790`. It holds the AI key;
  - ScreenView practice: `apps/screenview-practice`, `localhost:8789`. ScreenView isn't built yet.
