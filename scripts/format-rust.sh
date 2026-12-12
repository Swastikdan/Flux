#!/usr/bin/env bash
set -eu
for crate in apps/macos apps/server packages/media-core; do
  cargo fmt --manifest-path "$crate/Cargo.toml" "$@"
done
