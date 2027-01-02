# Working in Flux

Use Bun from the repository root. For manual web/server checks, point `FLUX_DATA_DIR` and `FLUX_LOG_DIR` at an ignored directory inside the current worktree. See [README.md](README.md#develop-locally) only when setting up locally.

## Repo Map

| Area | Entry points |
| --- | --- |
| Web playback, subtitles, scrubbing | `apps/web/src/routes/watch`, `apps/web/src/components/player`, `apps/web/src/components/videojs`, `apps/server/src/routes/`, [playback prep](docs/PLAYBACK_PREPARATION.md) |
| Server API, auth, migrations | `apps/server/src/` (`routes/`, `migrations/`), `packages/api-client/src`, [API docs](docs/API.md) |
| macOS app & server | `apps/mobile/macos/`, `apps/mobile/src/`, `apps/mobile/Modules/` (NitroUI), `apps/macos/` (Rust, [being retired](docs/migrations/MAC_MIGRATION.md)), `apps/server-macos/Sources/` |
| Android phone (NitroUI) | `apps/mobile/src/App.tsx`, `apps/mobile/src/state.tsx`, `apps/mobile/src/ui/`, `apps/mobile/Modules/`, `apps/mobile/android/`, [mobile design system](docs/MOBILE_DESIGN_SYSTEM.md) |
| Shared packages | `packages/api-client/src`, `packages/media-core/`, `packages/media-text/src` |

- Consult [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) only when cross-app boundaries are unclear.
- Apps consume shared packages; keep app-to-app imports out of the dependency graph and put shared HTTP/IPC contracts in their owning package.
- Do not modify `legacy/` unless explicitly asked.
- Edit route files to regenerate `apps/web/src/routeTree.gen.ts`; never hand-edit generated files.

## Imports

- Use `@/` for imports into the local `src/` from source and tests in Web, Flux mobile, and the Sync service. This includes imports of nearby modules and Web CSS imports. Keep relative paths in shared package internals so consumers can resolve them with their own tooling.
- Use `@flux/<package>` for workspace packages and `@scripts/` for repo tooling.
- Leave generated imports to their generators and use filesystem paths where tools expect file paths.
- Rust: reach ancestor modules with `crate::`, not `super::super`; `super::` is fine for the parent module and `mod tests`.
- `bun run arch:check` (part of `bun run check` and CI) enforces these source aliases, `@scripts/` for Bun TypeScript tooling, and the Rust ancestor import rule. Run it after moving or adding imports.

## Commands

- Run Flux Android and Linux builds and host-side validation on the existing InstaBox `build` machine using the installed `flux-instabox-validation` skill. Use an available Android device for device validation and screenshots.
- Single workspace typecheck: `bun run turbo run typecheck --filter=@flux/<name>`
- Focused backend tests & Android E2E: see [docs/TESTING.md](docs/TESTING.md#focused-checks) and [Android E2E](docs/TESTING.md#android-e2e)
- Scan, setup, or playback API changes: `bun run smoke:playback` + focused server tests
- Cross-workspace / PR CI check: `bun run check`
- Android phone typecheck and bundle: `bun run build:check:mobile`.
- Releases (can reserve a GitHub version): see [README.md](README.md#release)

## Execution & Scope Guard

Complete the task with the minimum sufficient change while elevating UX, DX, and AX without breaking existing behavior.

- **Read selectively**: Read the relevant code, tests, and config directly before editing—never work from guesses or read unrelated docs. Resolve ambiguous requirements or unverified premises before building.
- **Research unfamiliar features**: Do not write an unfamiliar feature from scratch; check existing repo patterns and compare proven open-source approaches first.
- **Plan non-trivial work**: State a brief plan—**Outcome**, **Non-goals**, **Files**, **Proof**—and start with one implementation path.
- **Minimal edits**: Reuse existing helpers and patterns, fix bugs at the root cause, preserve behavior outside the change, avoid speculative future-proofing, and add abstractions only for a second real caller or explicit requirement.
- **Replace cleanly**: Remove superseded code as part of the requested change; keep old paths only when compatibility is explicitly required.
- **UI discipline**: Cut taglines, helper text, and secondary labels—if a screen needs them to make sense, fix the layout.
- **Narrow tests**: Run the narrowest tests covering the change. Extend existing tests before creating new files; add tests only for uncovered user-observable behavior or regression risks, never to backfill unrelated coverage or justify extra scope.
- **Delegate selectively**: Keep planning, review, and verification in the main session; delegate read-only discovery, isolated edits, or doc lookups only for genuinely independent parts.

## When to Continue vs. Stop

- **Continue autonomously**: Finish the whole requested job before stopping. Do not pause mid-task to offer to continue.
- **Re-evaluate / escalate**: Pause to re-verify your approach (or consult a second-opinion reviewer if available) before committing to a major plan, when the same error repeats a second time, and before calling a long task done.
- **Stop and re-scope** if work starts adding speculative layers, workaround stacks, unrelated cleanup, or tests for unstated behavior.
- **Ask for approval first** (read-only discovery is always allowed) before:
  - Materially expanding scope or touching unrelated files
  - Adding a dependency, framework, service, or new test infrastructure
  - Changing a public API, schema, storage format, or wire format
  - Keeping two implementations of the same behavior alive
  - Deleting files, unrelated features, user data, uncommitted work, or git history

## Done & Reporting

A task is done when acceptance criteria are met, relevant checks pass, every touched file is necessary, and no debug code, backup copies, scratch files, or dead paths remain.

- End with a plain-language recap for someone who saw none of the work: key points first, exact verification commands/results, and any unverified assumptions or limitations.
- After long or multi-step runs, organize the recap under three headings: **Blocked on me**, **Changed**, and **Found**.

## Git Commits

- Omit all `Co-authored-by` trailers from commit messages. Check the final message when creating or amending a commit, including messages generated by tools.
