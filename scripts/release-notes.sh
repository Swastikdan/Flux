#!/usr/bin/env bash
set -euo pipefail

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
  if [[ -n "$changes" ]]; then printf '\n%s\n' "$changes"; fi
  printf '\n'
}
section 'Android' 'Flux-mobile-*.apk' apps/mobile packages/local-library packages/api-client scripts/native
section 'macOS player' 'Flux-[0-9]*-mac-arm64.dmg' apps/macos scripts/package-player-macos.ts
section 'Server and web player' 'flux-server-*.tar.gz' apps/server apps/server-macos apps/web packages/api-client
section 'macOS server menu bar app' 'Flux-Server-*.dmg' apps/server-macos scripts/package-server-macos.ts
