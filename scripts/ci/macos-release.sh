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
    # GitHub passes libraries built on macOS 26. CircleCI already runs macOS 26.
    if [[ -z "${FLUX_LIBMPV_SOURCE:-}" && ! -f /opt/homebrew/opt/mpv/lib/libmpv.2.dylib ]]; then
      HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 brew install mpv || {
        brew update
        HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 brew install mpv
      }
    fi
    (cd apps/mobile && bun install --frozen-lockfile)
    bun run build:mac
    mkdir -p dist/release-mac
    cp dist/player-mac/Flux-*-mac-arm64.dmg dist/release-mac/
    ;;
  ios)
    mkdir -p dist/release-mac
    ipa="$PWD/dist/release-mac/Flux-iOS-${FLUX_RELEASE_VERSION}-unsigned.ipa"
    derived="$(mktemp -d)"
    cd apps/mobile
    bun install --frozen-lockfile
    xcodebuild -project ios/NitroUI.xcodeproj -scheme NitroUI \
      -configuration Release -destination 'generic/platform=iOS' \
      -derivedDataPath "$derived" CODE_SIGNING_ALLOWED=NO \
      MARKETING_VERSION="$FLUX_RELEASE_VERSION" CURRENT_PROJECT_VERSION="$FLUX_BUILD_NUMBER" build
    mkdir -p .build/Payload
    cd .build
    ditto "$derived/Build/Products/Release-iphoneos/NitroUI.app" Payload/NitroUI.app
    test -s Payload/NitroUI.app/NitroUI
    plutil -lint Payload/NitroUI.app/Info.plist
    ditto -c -k --keepParent Payload "$ipa"
    unzip -tq "$ipa"
    ;;
  ios-check)
    cd apps/mobile
    bun install --frozen-lockfile
    xcodebuild -project ios/NitroUI.xcodeproj -scheme NitroUI -configuration Debug \
      -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
    ;;
  *)
    echo 'Expected test, package, app, ios or ios-check' >&2
    exit 2
    ;;
esac
