# Flux GPUI Web (Unified Rust Backend + GPUI Web Frontend)

A single-workspace Rust port of Flux combining:

- **`crates/frontend` (`flux-gpui-web`)**: Browser UI compiled to `wasm32-unknown-unknown` with **GPUI / `gpui-kit`** (WebGPU with automatic WebGL2 fallback), reusing Flux's SVG icons and Archivo fonts directly from `apps/macos/assets/`.
- **`crates/backend` (`flux-gpui-server`)**: Single Axum Rust server serving both the Flux `/api/*` backend (SQLite catalog, `flux-media-core` scanner, HTTP byte-range video streaming) and the Trunk-compiled GPUI Web WASM bundle on one port with Cross-Origin Isolation (`COOP` / `COEP`) headers.
- **`crates/shared` (`flux-gpui-shared`)**: Strongly typed JSON contracts shared by both crates.

None of the existing apps (`apps/web`, `apps/server`, `apps/macos`) were removed or modified.

## Prerequisites (Desktop)

```bash
rustup target add wasm32-unknown-unknown
cargo install trunk
cargo install wasm-bindgen-cli
```

## Quick Build & Run (Single Rust Server)

```bash
cd apps/gpui-web
./scripts/build.sh
PORT=8765 ./target/release/flux-gpui-server
```

Then open **http://localhost:8765** in a WebGPU/WebGL2 browser (Chrome, Edge, Safari, or Firefox).

## Live Frontend Development (Hot Reload)

Run the Rust backend and Trunk side-by-side in two terminals:

```bash
# Terminal 1: Rust backend API on :8765
cd apps/gpui-web
cargo run -p flux-gpui-server

# Terminal 2: GPUI Web WASM dev server on :8080 (proxies /api -> :8765 with COOP/COEP)
cd apps/gpui-web
trunk serve
```

## Connecting to an Existing `apps/server`

Instead of using the built-in standalone SQLite store, you can point `flux-gpui-server` at an already-running `apps/server` instance:

```bash
FLUX_UPSTREAM_SERVER=http://127.0.0.1:8765 PORT=8800 ./target/release/flux-gpui-server
```

## Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `FLUX_PORT` | `8765` | HTTP listen port |
| `FLUX_HOST` | `0.0.0.0` | Bind address |
| `FLUX_DATA_DIR` | `apps/gpui-web/.flux-data` | Standalone SQLite database location |
| `FLUX_WEB_DIST` | `apps/gpui-web/dist` | Trunk-built GPUI Web bundle directory |
| `FLUX_UPSTREAM_SERVER` | _(unset)_ | Optional upstream `apps/server` URL to proxy `/api/*` |
| `FLUX_DISABLE_COOP_COEP` | `0` | Set to `1` to disable `COOP`/`COEP` headers |
