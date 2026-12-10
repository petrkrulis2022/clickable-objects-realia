import { defineConfig } from "vite";
import { resolve } from "node:path";

// Builds the two extension pages (options, popup). The content
// script, main-world script and service worker are built separately
// (vite.content.config.ts, vite.mainworld.config.ts,
// vite.background.config.ts) because content scripts can't be loaded
// as ES modules via manifest.json, so they need single-file IIFE
// output with no code-splitting.
export default defineConfig({
  // The store build (the default) leaves out what needs the local lesson service; see src/buildFlags.ts.
  define: { __LOCAL_SERVICES__: JSON.stringify(process.env.VENNMEET_LOCAL_SERVICES === "1") },
  publicDir: "public",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        options: resolve(__dirname, "options.html"),
        popup: resolve(__dirname, "popup.html"),
        lessons: resolve(__dirname, "lessons.html"),
        welcome: resolve(__dirname, "welcome.html"),
      },
    },
  },
});
