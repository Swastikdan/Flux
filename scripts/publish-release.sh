#!/usr/bin/env bash
set -euo pipefail

notes_file="$1"
shift
if [ "$#" -eq 0 ]; then exit 0; fi
for asset in "$@"; do
  test -s "$asset"
done

version="${FLUX_RELEASE_VERSION:?Missing release version}"
tag="v${version}-build.${FLUX_BUILD_NUMBER:?Missing reserved Flux build number}"
flags=()
title="Flux ${tag}"
if [[ "$version" == *-beta.* || "${FLUX_ANDROID_CHANNEL:-stable}" == beta ]]; then
  flags+=(--prerelease)
else
  flags+=(--latest)
fi

notes=(--notes "Build artifacts are published as each platform finishes.")
if [ -n "$notes_file" ]; then notes=(--notes-file "$notes_file"); fi

if ! gh release view "$tag" >/dev/null 2>&1; then
  if gh release create "$tag" "$@" --target "${RELEASE_SHA:-$GITHUB_SHA}" \
    --title "$title" "${flags[@]}" "${notes[@]}"; then
    exit 0
  fi
  # Another platform may have created the release while this job was uploading.
  gh release view "$tag" >/dev/null
fi

gh release upload "$tag" "$@" --clobber
if [ -n "$notes_file" ] && [ "${FLUX_KEEP_RELEASE_NOTES:-}" != true ]; then
  gh release edit "$tag" --draft=false --title "$title" "${notes[@]}"
fi
