// The teacher studio, built straight into the site: site/studio/index.html and hashed files in site/studio/assets/
// (committed, like the homework player). Served at https://vennmeet.dev/studio/ with its own strict
// Content-Security-Policy (deploy/site/worker.js): scripts and styles only from files, never inline.
import { fileURLToPath } from "node:url";

export default {
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "/studio/",
  publicDir: false,
  build: {
    outDir: fileURLToPath(new URL("../../site/studio", import.meta.url)),
    emptyOutDir: true,
    assetsDir: "assets",
    target: "es2022",
    sourcemap: false,
    // No inline polyfill script: the page allows scripts from files only.
    modulePreload: { polyfill: false },
    // Never inline a file as a data: URL into the CSS or JS.
    assetsInlineLimit: 0,
    // One script, most of it the Anthropic SDK (for teachers who connect their own Claude key).
    chunkSizeWarningLimit: 800,
  },
};
