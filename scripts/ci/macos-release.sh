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
    filters=()
    if [[ "${BUILD_MACOS:-false}" == true ]]; then
      prepare_player
      # CircleCI already has ca-certificates linked. Installing mpv tries to
      # link that keg again and fails unless it is unlinked first.
      if ! brew list --versions mpv >/dev/null; then
        if brew list --versions ca-certificates >/dev/null; then
          brew unlink ca-certificates
        fi
        HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 brew install mpv || {
          brew update
          HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 brew install mpv
        }
      fi
      filters+=(--filter=@flux/macos)
    fi
    if [[ "${BUILD_SERVER:-false}" == true ]]; then
      node scripts/install-ffmpeg.mjs
      filters+=(--filter=@flux/server-macos)
    fi
    # Turbo builds the server before the menu bar app, alongside the independent
    # player. Archive the same server bundle instead of compiling it twice.
    [[ ${#filters[@]} -gt 0 ]] || { echo "No Mac products selected" >&2; exit 1; }
    bun run turbo run build "${filters[@]}"
    if [[ "${BUILD_MACOS:-false}" == true ]]; then
      cp "dist/player-mac/Flux-${FLUX_RELEASE_VERSION}-mac-arm64.dmg" dist/release-mac/
    fi
    if [[ "${BUILD_SERVER:-false}" == true ]]; then
      tar -czf dist/release-mac/flux-server-macos-arm64.tar.gz -C dist/server .
      cp "dist/server-mac/Flux-Server-${FLUX_RELEASE_VERSION}-mac-arm64.dmg" dist/release-mac/
    fi
    ;;
  *)
    echo 'Expected test or package' >&2
    exit 2
    ;;
esac
