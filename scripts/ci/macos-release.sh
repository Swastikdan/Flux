#!/usr/bin/env bash
set -euo pipefail

test "$(uname -m)" = arm64

prepare_player() {
  xcrun -sdk macosx metal --version || xcodebuild -downloadComponent metalToolchain
  (cd apps/macos && rustup toolchain install --profile minimal --no-self-update)
}

case "${1:-}" in
  test)
    prepare_player
    (cd apps/macos && cargo test --locked --release -- --test-threads=1)
    ;;
  package)
    mkdir -p dist/release-mac
    if [[ "${BUILD_MACOS:-false}" == true ]]; then
      prepare_player
      brew list --versions mpv || brew install mpv
      bun run build:mac
      cp "dist/player-mac/Flux-${FLUX_RELEASE_VERSION}-mac-arm64.dmg" dist/release-mac/
    fi
    if [[ "${BUILD_SERVER:-false}" == true ]]; then
      node scripts/install-ffmpeg.mjs
      bun run build:server
      bun run build:server:mac
      bash scripts/package-backend.sh macos-arm64 bundle dist/release-mac
      cp "dist/server-mac/Flux-Server-${FLUX_RELEASE_VERSION}-mac-arm64.dmg" dist/release-mac/
    fi
    ;;
  *)
    echo 'Expected test or package' >&2
    exit 2
    ;;
esac
