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
  app)
    (cd apps/mobile && bun install --frozen-lockfile)
    mkdir -p dist/release-mac
    if [[ -n "${FLUX_BUILD_NUMBER:-}" ]]; then
      mkdir -p apps/mobile/.nitro/macos/bundle/release
      bun scripts/mac-update.ts plan
      if [[ -s dist/release-mac/Flux-Mac.hbc ]]; then
        echo "Compatible Mac UI update"
        exit 0
      fi
    fi
    # GitHub passes libraries built on macOS 26. CircleCI already runs macOS 26.
    if [[ -z "${FLUX_LIBMPV_SOURCE:-}" && ! -f /opt/homebrew/opt/mpv/lib/libmpv.2.dylib ]]; then
      HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 brew install mpv || {
        brew update
        HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 brew install mpv
      }
    fi
    bun run build:mac
    if [[ -n "${FLUX_BUILD_NUMBER:-}" ]]; then bun scripts/mac-update.ts native; fi
    cp dist/player-mac/Flux-*-mac-arm64.dmg dist/release-mac/
    ;;
  *)
    echo 'Expected test, package or app' >&2
    exit 2
    ;;
esac
