# Media identification

One rules file and two thin implementations keep filename parsing, subtitle
search results and language labels identical across the server, macOS app,
web UI and mobile app.

## Source of truth

`packages/media-core/spec/media.json` owns:

- video and subtitle extensions (`mobileVideoExtensions` is the Android-playable subset)
- release boundary tokens (`4k`, `uhd`, `2160p`, `web-dl`, …)
- extras and category folder names
- season/specials folder patterns
- language names and codes

Changing a release token or extension is a one-file change. Both test suites
consume `packages/media-core/fixtures/*.json`, so a behavior change that only
lands on one platform fails CI.

## Implementations

| Runtime | Entry point | Consumers |
| --- | --- | --- |
| TypeScript | `packages/media-core/src/index.ts` | mobile local library, mobile subtitle search, `@flux/media-text`, web |
| Rust | `packages/media-core/src/identify.rs` | server scanner/tester, macOS local catalog |

`packages/media-core/src/subtitle.rs` and `src/subtitle.ts` normalize
OpenSubtitles/Stremio results (URL validation, name fallbacks, dedupe,
language filter, limit). `src/language.rs` and `src/language.ts` own the
sidecar-language rule and language-name map.

## Adding a release token

1. Add the token to `releaseBoundaryTokens` in `spec/media.json`.
2. Add one fixture case in `fixtures/filenames.json` proving a title is not
   truncated (`Mad Max`, `Charlotte's Web` are the guard cases).
3. Run `bun test packages/media-core/tests` and `cargo test` in
   `packages/media-core`.

Release tokens are boundaries, not global deletions: the parser truncates at
the first token, so `Mad.Max.Fury.Road.2015.1080p` keeps “Mad Max”.

## Re-identification

Parser changes do not reach records that were already scanned. Each consumer
must repair non-manual records when the rules version changes:

- **Mobile**: `LocalRecord.parserVersion` is compared with
  `MEDIA_RULES_VERSION` on restore. Unmatched movies are re-parsed in place;
  watch progress and IDs stay stable.
- **Server**: a rescan updates unmatched/review titles when the parsed
  name/year differs. Matched and locked items keep their TMDB/manual identity.
- **macOS**: a parser-version pass is the next step; until then a file is
  re-identified when its size or modification time changes.

Never overwrite `manualIdentity`, `locked` or a matched TMDB title during a
parser migration.

## Adding a language

Add the ISO 639-1 and/or 639-2 code to `languageNames` in `spec/media.json`.
Do not add a second map in an app. Sidecar suffixes such as `.en-US.srt` and
`.eng.forced.srt` are handled by the shared rule.

## Verification

```bash
bun test packages/media-core/tests packages/local-library/tests
bun test apps/mobile/tests/local-library.test.ts apps/mobile/tests/subtitle-display.test.ts
(cd packages/media-core && cargo test)
(cd apps/server && cargo test)
(cd apps/macos && cargo test)
bun run arch:check
```
