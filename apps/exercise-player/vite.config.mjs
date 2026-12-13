// One script, no hashes, straight into the site: site/x/player.js, loaded by site/x/index.html (committed).
import { fileURLToPath } from "node:url";

export default {
  publicDir: false,
  build: {
    outDir: fileURLToPath(new URL("../../site/x", import.meta.url)),
    emptyOutDir: false,
    target: "es2019",
    sourcemap: false,
    lib: {
      entry: fileURLToPath(new URL("src/main.ts", import.meta.url)),
      formats: ["iife"],
      name: "VennMeetHomework",
      fileName: () => "player.js",
    },
  },
};
