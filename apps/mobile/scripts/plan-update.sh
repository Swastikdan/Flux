#!/usr/bin/env bash
set -euo pipefail
# Run at repo root after a production JS bundle. Fail closed on unknown inputs.
assets=apps/mobile/.build/android-assets
test -s apps/mobile/.build/app.js
test -d "$assets"
test -s apps/mobile/.build/framework.cpp
# Mobile installs from its own frozen lockfile. Hash its native inputs, including
# Nitro specs and patches. The bundle step fingerprints packaged assets below.
runtime=$(
  {
    git ls-files -s -z -- apps/mobile packages/api-client packages/media-core packages/media-text \
      ':(exclude,glob)apps/mobile/Modules/*/ios/**' ':(exclude,glob)apps/mobile/Modules/*/macos/**' \
      ':(exclude,glob)apps/mobile/Modules/*/Package.swift' ':!apps/mobile/.maestro' \
      ':(exclude,glob)apps/mobile/src/assets/icons/*.svg' \
      ':!packages/api-client/tests' ':!packages/media-core/tests' ':!packages/media-text/tests' \
      ':!packages/api-client/src/contracts/routes.json' \
      ':(exclude,glob)apps/mobile/src/**/*.ts' ':(exclude,glob)apps/mobile/src/**/*.tsx' \
      ':(exclude,glob)packages/api-client/src/**/*.ts' ':(exclude,glob)packages/media-core/src/**/*.ts' \
      ':(exclude,glob)packages/media-text/src/**/*.ts' \
      ':!apps/mobile/release-notes.txt' ':!apps/mobile/tests' ':!apps/mobile/README.md' ':!apps/mobile/macos' ':!apps/mobile/ios'
    echo "${FLUX_ANDROID_CHANNEL:-stable}"
    sha256sum apps/mobile/.build/framework.cpp
    find "$assets" -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum
  } | sha256sum | cut -d' ' -f1
)
mkdir -p .build/android
mode=apk
if [[ -s .build/previous.txt ]]; then
  IFS='|' read -r schema native apkVersion build version previous digest < .build/previous.txt
  previous=${previous%%:*}
  [[ "$schema" == flux-android-v1 && "$native" =~ ^[1-9][0-9]*$ && "$apkVersion" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
  [[ "$build" =~ ^[1-9][0-9]*$ && "$previous" =~ ^[a-f0-9]{64}$ ]]
  if [[ "$previous" == "$runtime" ]]; then mode=ota; fi
  if [[ "${PUBLISH:-false}" == true ]]; then
    (( FLUX_NITRO_VERSION_CODE > build )) || { echo 'Refusing stale Android release'; exit 1; }
  fi
fi
echo "Android release: $mode ($runtime)"
echo "mode=$mode" >> "$GITHUB_OUTPUT"
if [[ "${PUBLISH:-false}" == true ]]; then
  [[ "$FLUX_RELEASE_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
  if [[ "$mode" == ota ]]; then
    test "$(stat -c %s apps/mobile/.build/app.js)" -le 16777216
    cp apps/mobile/.build/app.js .build/android/Flux-Android.js
    digest=$(sha256sum .build/android/Flux-Android.js | cut -d' ' -f1)
  else
    native=$FLUX_NITRO_VERSION_CODE
    apkVersion=$FLUX_RELEASE_VERSION
    digest=-
  fi
  printf 'flux-android-v1|%s|%s|%s|%s|%s|%s\n' "$native" "$apkVersion" "$FLUX_NITRO_VERSION_CODE" \
    "$FLUX_RELEASE_VERSION" "$runtime" "$digest" > .build/message
fi
