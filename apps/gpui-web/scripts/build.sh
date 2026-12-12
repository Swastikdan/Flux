#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "▸ [1/2] Building GPUI Web frontend (wasm32-unknown-unknown) via Trunk..."
trunk build --release

echo "▸ [2/2] Building unified Flux Rust backend server..."
cargo build --release -p flux-gpui-server

echo ""
echo "✓ Build complete!"
echo "  Run: PORT=8765 ./target/release/flux-gpui-server"
echo "  Open: http://localhost:8765"
