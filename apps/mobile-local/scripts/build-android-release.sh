#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

export ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$ANDROID_HOME}"
if [[ -z "${JAVA_HOME:-}" ]] && [[ -x /usr/libexec/java_home ]] && /usr/libexec/java_home -v 17 >/dev/null 2>&1; then
  export JAVA_HOME="$(/usr/libexec/java_home -v 17)"
fi
export PATH="$ANDROID_HOME/platform-tools:$PATH"
if [[ -n "${JAVA_HOME:-}" ]]; then
  export PATH="$JAVA_HOME/bin:$PATH"
fi

if [[ ! -d "$ANDROID_HOME" ]]; then
  echo "Android SDK not found at $ANDROID_HOME" >&2
  echo "Set ANDROID_HOME or install the Android SDK." >&2
  exit 1
fi

if [[ "${FLUX_ANDROID_TEST_SIGNING:-}" != 1 ]]; then
  : "${FLUX_ANDROID_KEYSTORE:?Set FLUX_ANDROID_KEYSTORE to an absolute release keystore path}"
  : "${FLUX_ANDROID_STORE_PASSWORD:?Set FLUX_ANDROID_STORE_PASSWORD}"
  : "${FLUX_ANDROID_KEY_ALIAS:?Set FLUX_ANDROID_KEY_ALIAS}"
  : "${FLUX_ANDROID_KEY_PASSWORD:?Set FLUX_ANDROID_KEY_PASSWORD}"
  [[ "$FLUX_ANDROID_KEYSTORE" = /* && -f "$FLUX_ANDROID_KEYSTORE" ]] || {
    echo "Release keystore must be an existing file at an absolute path." >&2
    exit 1
  }
  signature="$(keytool -exportcert -keystore "$FLUX_ANDROID_KEYSTORE" \
    -alias "$FLUX_ANDROID_KEY_ALIAS" -storepass:env FLUX_ANDROID_STORE_PASSWORD | openssl dgst -sha256)"
  if [[ "$signature" == *fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c ]]; then
    echo "The public Beta key cannot sign production Flux." >&2
    exit 1
  fi
fi

bun run typecheck
bun run nitro-ui android --build-only --release --abi "${FLUX_ANDROID_ABI:-arm64-v8a}"

APK="android/app/build/outputs/apk/release/app-release.apk"
echo
echo "Flux Android APK: $PWD/$APK"
if command -v sha256sum >/dev/null; then
  sha256sum "$APK"
else
  shasum -a 256 "$APK"
fi
