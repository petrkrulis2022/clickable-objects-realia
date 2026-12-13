import { defineConfig } from "vite";
import { resolve } from "node:path";

// The service worker. manifest.json declares `"type": "module"` for
// it, so (unlike the content scripts) it can be loaded as a real ES
// module — no IIFE needed.
//
// It bundles live help's AI client (@vennmeet/ai, with the Anthropic SDK).
// The SDK lazy-loads a few Node-only helpers with import(), which a service
// worker refuses at run time, so those are inlined: one file, no chunks.
export default defineConfig({
  publicDir: false,
  build: {
    outDir: "dist",
    emptyOutDir: false,
    rollupOptions: {
      input: resolve(__dirname, "src/background/index.ts"),
      output: {
        entryFileNames: "background.js",
        format: "es",
        inlineDynamicImports: true,
      },
    },
  },
});
