#!/usr/bin/env bash
set -euo pipefail

platform="$1"
contents="$2"
output="$3"
mkdir -p "$output"
case "$contents" in
  binary)
    cargo build --release --locked --manifest-path apps/server/Cargo.toml
    apps/server/target/release/flux-server --version
    tar -czf "$output/flux-server-$platform-binary.tar.gz" -C apps/server/target/release flux-server
    ;;
  bundle)
    node scripts/install-ffmpeg.mjs
    if [ ! -f dist/web/index.html ]; then
      bun run build:web
    fi
    bun run turbo run assemble:server --filter=@flux/server
    ./dist/server/ffmpeg -version
    ./dist/server/flux-server --version
    tar -czf "$output/flux-server-$platform.tar.gz" -C dist/server .
    ;;
  *) exit 1 ;;
esac
