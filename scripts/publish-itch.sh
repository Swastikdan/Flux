#!/usr/bin/env bash
set -euo pipefail

: "${BUTLER_API_KEY:?Set the ITCH_API_KEY Actions secret}"
version="${FLUX_RELEASE_VERSION:?}"
release_tag="v$version-build.${FLUX_BUILD_NUMBER:?}"
target=swastik-git-dev/flux
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
curl --fail --silent --show-error --location --retry 2 --max-time 60 \
  'https://broth.itch.zone/butler/linux-amd64/15.24.0/archive/default' --output "$work/butler.zip"
unzip -q "$work/butler.zip" -d "$work"
chmod +x "$work/butler"

for file in "$1"/*; do
  tag="$release_tag"
  case "${file##*/}" in
    Flux-Android-*.apk) channel=android-phone-arm64 ;;
    Flux-mobile-v*-Android.apk) channel=android-arm64; tag="mobile-v$version" ;;
    Flux-Server-*-mac-arm64.dmg) channel=server-mac-app ;;
    Flux-*-mac-arm64.dmg) channel=mac-arm64 ;;
    flux-server-macos-arm64.tar.gz) channel=server-macos-arm64 ;;
    flux-server-linux-x64.tar.gz) channel=server-linux-x64 ;;
    *) continue ;;
  esac
  mkdir "$work/$channel"
  # Stage as a single file so Butler can serve the exact GitHub artifact.
  ln "$file" "$work/$channel/" 2>/dev/null || cp "$file" "$work/$channel/"
  "$work/butler" push "$work/$channel" "$target:$channel" --userversion "$tag"
done

# Keep a GitHub-independent copy of the startup update policy. The Android
# client falls back to this when GitHub is unavailable.
if [[ -f "$1/mobile-update.json" ]]; then
  mkdir "$work/android-policy"
  cp "$1/mobile-update.json" "$work/android-policy/"
  "$work/butler" push "$work/android-policy" "$target:android-policy" --userversion "mobile-v$version"
fi
