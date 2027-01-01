#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# Render the vector at output resolution before deriving launcher densities.
sed '1s/width="48" height="48"/width="1024" height="1024"/' src/assets/brand/flux-beta-full.svg > "$TMP/full.svg"
# Android masks the launcher layers and iOS supplies the rounded corners.
sed '1a\
<rect width="48" height="48" fill="#2563EB"/>\
' "$TMP/full.svg" > "$TMP/ios.svg"
sed '1s/width="48" height="48" viewBox="0 0 48 48"/width="432" height="432" viewBox="-12 -12 72 72"/' src/assets/brand/flux-beta-monochrome.svg > "$TMP/monochrome.svg"
sips -s format png "$TMP/full.svg" --out "$TMP/full.png" >/dev/null
sips -s format png src/assets/brand/flux-beta-foreground.svg --out "$TMP/foreground.png" >/dev/null
sips -s format png "$TMP/monochrome.svg" --out "$TMP/monochrome.png" >/dev/null

sips -s format png "$TMP/ios.svg" --out "$TMP/ios.png" >/dev/null
# Store the opaque icon as RGB for App Store validation.
swift - "$TMP/ios.png" ios/NitroUI/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png <<'SWIFT'
import AppKit
import UniformTypeIdentifiers
let paths = CommandLine.arguments.suffix(2).map { URL(fileURLWithPath: $0) as CFURL }
let image = CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithURL(paths[0], nil)!, 0, nil)!
let context = CGContext(
  data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0,
  space: CGColorSpace(name: CGColorSpace.sRGB)!,
  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
let output = CGImageDestinationCreateWithURL(paths[1], UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(output, context.makeImage()!, nil)
precondition(CGImageDestinationFinalize(output))
SWIFT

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
