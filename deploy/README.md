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
- marks the student page `/join/` as not for search engines.

Unknown addresses get `site/404.html`. `/install` and `/join` redirect to `/install/` and `/join/`. The student
link to send is **https://vennmeet.dev/join**.

There is no build step. Edit a file in `site/`, run `npm run deploy:site` again, and that is the whole update.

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

## 5. Known gaps (not fixed here)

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
