#!/usr/bin/env bash
set -euo pipefail

test "$(uname -m)" = arm64

case "${1:-}" in
  test)
    xcrun -sdk macosx metal --version || xcodebuild -downloadComponent metalToolchain
    (cd apps/macos && rustup toolchain install --profile minimal --no-self-update)
    (cd apps/macos && cargo test --locked --release -- --test-threads=1)
    ;;
  package)
    mkdir -p dist/release-mac
    node scripts/install-ffmpeg.mjs
    # Turbo builds the server before the menu bar app. Archive the same server
    # bundle instead of compiling it twice.
    bun run turbo run build --filter=@flux/server-macos
    tar -czf dist/release-mac/flux-server-macos-arm64.tar.gz -C dist/server .
    cp "dist/server-mac/Flux-Server-${FLUX_RELEASE_VERSION}-mac-arm64.dmg" dist/release-mac/
    ;;
  *)
    echo 'Expected test or package' >&2
    exit 2
    ;;
esac
