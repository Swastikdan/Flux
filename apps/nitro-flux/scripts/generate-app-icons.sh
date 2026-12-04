#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

sips -s format png src/assets/brand/flux-beta-full.svg --out "$TMP/full.png" >/dev/null
sips -s format png src/assets/brand/flux-beta-foreground.svg --out "$TMP/foreground.png" >/dev/null
sips -s format png src/assets/brand/flux-beta-monochrome.svg --out "$TMP/monochrome.png" >/dev/null

cp "$TMP/full.png" ios/NitroUI/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png

for spec in mdpi:48 hdpi:72 xhdpi:96 xxhdpi:144 xxxhdpi:192; do
  density="${spec%%:*}"
  size="${spec##*:}"
  sips -z "$size" "$size" "$TMP/full.png" --out "android/app/src/main/res/mipmap-$density/ic_launcher.png" >/dev/null
done

for spec in mdpi:108 hdpi:162 xhdpi:216 xxhdpi:324 xxxhdpi:432; do
  density="${spec%%:*}"
  size="${spec##*:}"
  sips -z "$size" "$size" "$TMP/foreground.png" --out "android/app/src/main/res/mipmap-$density/ic_launcher_foreground.png" >/dev/null
  sips -z "$size" "$size" "$TMP/monochrome.png" --out "android/app/src/main/res/mipmap-$density/ic_launcher_monochrome.png" >/dev/null
done

echo "Generated Flux Beta Android and iOS icons."
