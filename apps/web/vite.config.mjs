import { createLogger, defineConfig } from "vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// One port drives the dev server, the API proxy, and native playback. Reading
// PORT as a fallback keeps `PORT=9000 bun run dev` coherent: the backend reads
// PORT, and before this the browser kept proxying :8765.
const apiPort = process.env.FLUX_PORT ?? process.env.PORT ?? "8765";
const apiTarget = `http://127.0.0.1:${apiPort}`;

// react-compiler-runtime (pulled in by @videojs/react) opens with a "use no
// memo" directive that cannot survive a bundle boundary. Dependencies are already
// compiled and excluded from our compiler pass. Rolldown
// exposes no check for this notice, so filter exactly this message and leave
// every other warning intact.
//
// One self-contained artifact for every client shape: the whole document is a
// single HTML file with the JS and CSS inlined. Nothing is fetched behind the
// boot splash except `/api/` data, so the desktop shell and the rarely visited
// site never pay a module waterfall after startup. Route splitting is off and
// the single-player chunk rides along, trading ~250 ms of one-time parse for
// zero network (or zero-hash-miss) loads afterwards.
const logger = createLogger();
const logWarn = logger.warn.bind(logger);
logger.warn = (message, options) => {
  if (message.includes("[MODULE_LEVEL_DIRECTIVE]") && message.includes("use no memo")) return;
  logWarn(message, options);
};

export default defineConfig({
  customLogger: logger,
  plugins: [
    tanstackRouter({
      routesDirectory: join(here, "src", "routes"),
      generatedRouteTree: join(here, "src", "routeTree.gen.ts"),
      autoCodeSplitting: false,
    }),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
    viteSingleFile(),
  ],
  build: {
    outDir: resolve(here, "../../dist/web"),
    emptyOutDir: true,
    // Everything but the copied public/ identity files (icons, sw.js,
    // manifest) is merged into index.html — including fonts, which are
    // embedded as base64 by the singlefile plugin's recommended config.
    chunkSizeWarningLimit: 4096,
  },
  resolve: {
    alias: {
      "@": join(here, "src"),
    },
  },
  server: {
    port: 5173,
    // Fail loudly instead of silently moving to :5174, which would break the
    // native-player port check and every bookmark to the dev UI.
    strictPort: true,
    proxy: {
      "^/api/": {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
  // Expose the resolved backend port to the browser so native playback in the
  // desktop shell can reach the same backend the proxy uses.
  define: {
    "import.meta.env.VITE_FLUX_PORT": JSON.stringify(apiPort),
  },
});
