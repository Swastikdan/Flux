#!/usr/bin/env bash
set -euo pipefail

# Releases only contain the apps that changed. When the Mac player is unchanged,
# attach its last published DMG so the latest release still has a Mac download.
# The file keeps its original version in its name, so the in-app updater ignores it.
# Keep it out of the release directory: publish-itch.sh would push it as a new version.
out="${1:?Usage: carry-mac-download.sh <empty-output-dir> <notes-file>}"
notes="${2:?Missing release notes file}"
repo="${GITHUB_REPOSITORY:?}"

found="$(gh api "repos/$repo/releases?per_page=50" --jq '
  [.[] | select((.draft or .prerelease | not) and (.tag_name | test("^v[0-9.]+-build\\.[0-9]+$")))
    | .tag_name as $tag | .assets[] | select(.name | test("^Flux-[0-9.]+-mac-arm64\\.dmg$"))
    | "\($tag) \(.name)"][0] // empty')"
if [[ -z "$found" ]]; then
  echo "::warning::No earlier Mac player found. This release has no Mac download."
  exit 0
fi
read -r tag name <<< "$found"

mkdir -p "$out"
gh release download "$tag" --repo "$repo" --pattern "$name" --dir "$out"
sums="$(gh release download "$tag" --repo "$repo" --pattern SHA256SUMS --output -)"
expected="$(awk -v name="$name" '$2 == name { print $1 }' <<< "$sums")"
actual="$(shasum -a 256 "$out/$name" | cut -d ' ' -f1)"
if [[ -z "$expected" || "$actual" != "$expected" ]]; then
  echo "::error::$name does not match the checksum published in $tag"
  exit 1
fi

version="${name#Flux-}"
version="${version%-mac-arm64.dmg}"
# shellcheck disable=SC2016 # Backticks are Markdown.
printf '\n### macOS player (unchanged since %s)\n\n- `%s`\n\nThe Mac app did not change in this release. This is the same download as in %s.\n' \
  "$version" "$name" "$version" >> "$notes"
echo "Carried $name from $tag"
