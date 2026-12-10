import { join } from "node:path";
import { createRelay } from "./relay.js";

// Everything that differs between a laptop and the internet is an environment variable,
// and every default is the safe one for a relay anyone can reach.
//   PORT               default 8787
//   DATA_DIR           where lessons you save, reports and room logs are kept (a mounted volume in production). Default: here.
//   PACKS_DIR          the built-in lessons. Default: ./packs
//   ALLOWED_ORIGINS    comma-separated browser origins that may open a socket. Default: https://meet.google.com
//   PUBLIC_URL         e.g. https://relay.vennmeet.dev — used only in the links the relay logs
//   UPLOAD_KEY         if set, saving a lesson needs this key (header x-upload-key)
//   MAX_CONNECTIONS    default 400
//
// Run from apps/realia-relay (pnpm dev:relay does). The built-in lessons
// live here, with the relay, not in the extension: a lesson file holds
// every answer, so no student's install may carry one.
const PORT = Number(process.env.PORT) || 8787;
const data = process.env.DATA_DIR || process.cwd();
const origins = (process.env.ALLOWED_ORIGINS ?? "https://meet.google.com")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const relay = createRelay({
  port: PORT,
  dirs: {
    bundledPacks: process.env.PACKS_DIR || join(process.cwd(), "packs"),
    customPacks: join(data, "custom-packs"),
    reports: join(data, "reports"),
    rooms: join(data, "rooms"),
  },
  allowedOrigins: origins,
  publicUrl: process.env.PUBLIC_URL,
  uploadKey: process.env.UPLOAD_KEY || undefined,
  maxConnections: Number(process.env.MAX_CONNECTIONS) || undefined,
});

void relay.listen().then((port) => {
  console.log(`[relay] listening on port ${port}; sockets only from ${origins.join(", ")}; saving lessons ${process.env.UPLOAD_KEY ? "needs the upload key" : "is open (set UPLOAD_KEY before putting this on the internet)"}`);
});
