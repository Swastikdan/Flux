#!/usr/bin/env bash
set -euo pipefail

# Per-app notes keep the Android update policy and in-app update prompts
# focused on the app the person is updating.
if [[ "${1:-}" == "--app" ]]; then
  app="${2:?}"
  base="${3:?}"
  head="${4:?}"
  case "$app" in
    android) paths=(apps/mobile packages/media-core) ;;
    macos) paths=(apps/mobile packages/media-core packages/api-client scripts/package-nitro-macos.ts) ;;
    server) paths=(apps/server apps/server-macos apps/web packages/api-client scripts/package-server-macos.ts scripts/package-backend.sh scripts/build-server.ts) ;;
    *) echo "Unknown release app: $app" >&2; exit 1 ;;
  esac
  printf "What's new\n\n"
  changes="$(git log --no-merges --format='- %s (%h)' --max-count=20 "$base..$head" -- "${paths[@]}")"
  if [[ -n "$changes" ]]; then printf '%s\n' "$changes"; else printf -- '- No app-specific changes.\n'; fi
  exit 0
fi

artifacts="$1"
base="$2"
head="$3"
shopt -s nullglob

printf '## Flux %s\n\n' "${FLUX_RELEASE_VERSION:?}"
printf 'Build %s · [Source](https://github.com/%s/commit/%s)\n\n' \
  "${FLUX_BUILD_NUMBER:?}" "$GITHUB_REPOSITORY" "$head"

section() {
  local title="$1" asset="$2"
  shift 2
  local files=("$artifacts"/$asset)
  (("${#files[@]}")) || return 0
  printf '### %s\n\n' "$title"
  for file in "${files[@]}"; do
    printf -- '- `%s`\n' "${file##*/}"
  done
  local changes
  changes="$(git log --no-merges --format='- %s (%h)' --max-count=12 "$base..$head" -- "$@")"
  if [[ -n "$changes" ]]; then printf "\nWhat's new\n\n%s\n" "$changes"; fi
  printf '\n'
}
section 'Windows server and web player' 'flux-server-windows-x64.zip' apps/server apps/web packages/api-client scripts/build-server.ts
section 'Android' 'Flux-Android-*.apk' apps/mobile packages/media-core
if [[ -s "$artifacts/Flux-Android.js" ]]; then
  section 'Android UI update' 'Flux-Android.js' apps/mobile packages/media-core packages/api-client
  IFS='|' read -r _ native apk_version _ < "$artifacts/phone.txt"
  printf 'Flux applies this update automatically on a safe return to Home or the next cold start. For a new install, [download the compatible APK](https://github.com/%s/releases/download/v%s-build.%s/Flux-Android-%s.apk).\n\n' \
    "$GITHUB_REPOSITORY" "$apk_version" "$native" "$apk_version"
fi
section 'macOS player' 'Flux-[0-9]*-mac-arm64.dmg' apps/mobile packages/media-core packages/api-client scripts/package-nitro-macos.ts
section 'macOS UI update' 'Flux-Mac.hbc' apps/mobile packages/media-core packages/api-client
if [[ -s "$artifacts/mac.txt" ]]; then
  IFS='|' read -r _ native _ < "$artifacts/mac.txt"
  # The Mac app reads this line: the notes it shows and the oldest version it still accepts.
  minimum="${FLUX_MIN_MAC_VERSION:-}"
  if [[ -n "$minimum" ]]; then
    [[ "$minimum" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ &&
      "$(printf '%s\n' "$minimum" "$FLUX_RELEASE_VERSION" | sort -V | tail -1)" == "$FLUX_RELEASE_VERSION" ]] || {
      echo "FLUX_MIN_MAC_VERSION must be a version no newer than this release." >&2
      exit 1
    }
  fi
  printf '<!-- flux-mac %s -->\n\n' "$(jq -nc --arg minimum "$minimum" --argjson native "$native" \
    --rawfile notes "$(dirname "$0")/../apps/mobile/release-notes.txt" '{$minimum, $native, notes: $notes[:768]}')"
fi
section 'Server and web player' 'flux-server-*.tar.gz' apps/server apps/server-macos apps/web packages/api-client scripts/package-server-macos.ts scripts/package-backend.sh scripts/build-server.ts
section 'macOS server menu bar app' 'Flux-Server-*.dmg' apps/server-macos scripts/package-server-macos.ts

if compgen -G "$artifacts/Flux-Android-*.apk" >/dev/null; then
  printf 'Install the Android APK on an ARM64 device. If you are moving from Flux Beta or the old Expo app, reconnect your server or Pebbly account and add local folders again.\n\n'
fi
if compgen -G "$artifacts/Flux-*-mac-arm64.dmg" >/dev/null; then
  printf 'The Mac apps are ad-hoc signed and not notarized. If macOS blocks one, open System Settings → Privacy & Security and choose Open Anyway.\n\n'
fi
if compgen -G "$artifacts/flux-server-*.tar.gz" >/dev/null; then
  printf 'For the backend, extract the archive, run `./flux-server`, and set `FLUX_DATA_DIR` to choose the data folder. Open the server address in a browser for the web UI.\n\n'
fi
