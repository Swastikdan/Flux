#!/usr/bin/env bash
set -euo pipefail

platform="$1"
contents="$2"
output="$3"
mkdir -p "$output"
pack() {
  local archive="$1" gzip=gzip
  shift
  if command -v pigz >/dev/null; then gzip=pigz; fi
  tar -cf - "$@" | "$gzip" >"$archive"
}
build_server() {
  cargo build --release --locked --manifest-path apps/server/Cargo.toml
}
case "$contents" in
  binary)
    build_server
    pack "$output/flux-server-$platform-binary.tar.gz" -C apps/server/target/release flux-server
    ;;
  bundle)
    # The server, browser UI and FFmpeg download do not depend on each other.
    # build:server then finds them done and only assembles the bundle.
    build_server &
    server=$!
    node scripts/install-ffmpeg.mjs &
    ffmpeg=$!
    bun run turbo run build --filter=@flux/web
    wait "$ffmpeg"
    wait "$server"
    bun run build:server
    pack "$output/flux-server-$platform.tar.gz" -C dist/server .
    ;;
  *) exit 1 ;;
esac
