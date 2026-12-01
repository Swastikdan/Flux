# Contributing to Flux

Search [existing issues](https://github.com/Swastikdan/Flux/issues) before
creating a report or proposal. Open an issue before making a large change so
maintainers can discuss the approach with you. Follow the
[code of conduct](CODE_OF_CONDUCT.md) when participating.

## Develop locally

Follow the [local setup instructions](README.md#develop-locally) and run Bun
commands from the repository root. For manual server or web checks, set
`FLUX_DATA_DIR` and `FLUX_LOG_DIR` to directories ignored by Git inside your
worktree.

## Open a pull request

1. Create a branch from `main` and keep the change focused.
2. Run the relevant checks from the [testing guide](docs/TESTING.md#focused-checks).
   Use `bun run check` for changes that span workspaces.
3. Open a pull request into `main`. Describe the behavior that changed, link
   any related issue, and list the checks you ran and their results. Include a
   screenshot or recording when it helps reviewers verify a UI change.
