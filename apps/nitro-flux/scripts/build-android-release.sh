#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$ANDROID_HOME}"
if [[ -z "${JAVA_HOME:-}" ]] && /usr/libexec/java_home -v 17 >/dev/null 2>&1; then
  export JAVA_HOME="$(/usr/libexec/java_home -v 17)"
fi
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"

if [[ ! -d "$ANDROID_HOME" ]]; then
  echo "Android SDK not found at $ANDROID_HOME" >&2
  echo "Set ANDROID_HOME or install the Android SDK." >&2
  exit 1
fi

bun run typecheck
bun run bundle
bun run nitro-ui android --build-only --release --abi arm64-v8a

APK="android/app/build/outputs/apk/release/app-release.apk"
echo
echo "Flux Beta APK: $PWD/$APK"
shasum -a 256 "$APK"
