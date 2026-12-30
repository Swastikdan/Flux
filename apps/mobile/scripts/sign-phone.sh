#!/usr/bin/env bash
set -euo pipefail
# Keep seven fields so earlier APKs still discover the new native version.
IFS='|' read -r schema native apkVersion build version runtime digest < .build/message
minimum=${FLUX_MIN_ANDROID_BUILD:-0}
[[ "$minimum" =~ ^(0|[1-9][0-9]{0,9})$ ]] && (( minimum <= native )) || exit 1
notes=$(head -c 768 apps/mobile/release-notes.txt | base64 -w0)
if [[ "$digest" == - ]]; then
  apkHash=$(sha256sum ".build/android/Flux-Android-$apkVersion.apk" | cut -d' ' -f1)
  apkNotes=$notes
else
  IFS='|' read -r _ _ _ _ _ prior _ < .build/previous.txt
  IFS=: read -r _ _ apkHash apkNotes _ <<< "$prior"
fi
[[ "$apkHash" =~ ^[0-9a-f]{64}$ ]]
printf '%s|%s|%s|%s|%s|%s|%s\n' "$schema" "$native" "$apkVersion" "$build" "$version" \
  "$runtime:$minimum:$apkHash:$apkNotes:$notes:${FLUX_ANDROID_CHANNEL:-stable}" "$digest" > .build/message
java apps/mobile/scripts/SignUpdate.java .build/message .build/signature
cat .build/message .build/signature > .build/android/phone.txt
test "$(stat -c %s .build/android/phone.txt)" -le 4096
