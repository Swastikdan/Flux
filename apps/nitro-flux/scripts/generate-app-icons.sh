#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# Render the vector at output resolution before deriving launcher densities.
sed '1s/width="48" height="48"/width="1024" height="1024"/' src/assets/brand/flux-beta-full.svg > "$TMP/full.svg"
{
  echo '<svg width="432" height="432" viewBox="0 0 108 108" xmlns="http://www.w3.org/2000/svg"><g transform="translate(30 25.2) scale(1.2)">'
  sed -E 's/^<svg[^>]*>//; s/<\/svg>$//' src/assets/brand/flux-beta-monochrome.svg
  echo '</g></svg>'
} > "$TMP/monochrome.svg"
sips -s format png "$TMP/full.svg" --out "$TMP/full.png" >/dev/null
sips -s format png src/assets/brand/flux-beta-foreground.svg --out "$TMP/foreground.png" >/dev/null
sips -s format png "$TMP/monochrome.svg" --out "$TMP/monochrome.png" >/dev/null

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
