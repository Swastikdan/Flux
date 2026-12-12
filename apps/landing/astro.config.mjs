import cloudflare from "@astrojs/cloudflare";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://flux.swastik.workers.dev",
  trailingSlash: "never",
  adapter: cloudflare({ imageService: "passthrough" }),
  session: false,
  build: { inlineStylesheets: "never" },
  markdown: { syntaxHighlight: false },
  vite: { build: { assetsInlineLimit: 0 } },
});
