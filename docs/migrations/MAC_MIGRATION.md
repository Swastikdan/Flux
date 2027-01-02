# Moving the Mac app from Rust to NitroUI

Flux for Mac is now built from `apps/mobile` with NitroUI. The earlier app in `apps/macos` (Rust, GPUI) is no longer released. It stays in the repository until the last step below.

## How the switch happens for people

| Installed now | What they do | What they get |
| --- | --- | --- |
| Rust Flux | Accept the next update as usual | `Flux.app` is replaced in place by the NitroUI app. On its first launch it brings the library over. |
| Flux Nitro 0.0.4 or earlier | Accept the next update | The same app, named Flux, with everything they already had. Later updates come from the main Flux releases. |
| Nothing | Download `Flux-<version>-mac-arm64.dmg` | The NitroUI app |

This works because the NitroUI app is published under the file name the Rust updater already looks for, and takes the next Flux version. Both apps need macOS 26 and Apple Silicon.

### What comes over

[`RustImport.swift`](../../apps/mobile/macos/Sources/FluxNitro/RustImport.swift) runs once, when the new app has no settings of its own and finds `~/Library/Application Support/Flux/Player`.

- Library folders, which are then scanned again
- Resume points and watched videos
- Watchlist, hidden titles and collections
- The Flux Server sign-in, with its trusted certificate
- The Pebbly sign-in

Titles on a drive that isn't connected are kept until a scan finds them.

### What does not

- Favorites, star ratings and the watch history list
- Manual title matches and skip times set by hand
- A personal TMDB token, subtitle settings and other preferences
- Opening a video file from Finder. The NitroUI app plays from its library only.

### Going back

The import only reads the Rust app's files. To go back, install the disk image from [0.0.66](https://github.com/Swastikdan/Flux/releases/tag/v0.0.66-build.2075), the last Rust release, and turn off automatic updates in its settings. Anything watched in the new app in between stays in the new app.

## Names and identifiers

| Build | Name | Bundle ID | Data |
| --- | --- | --- | --- |
| Release | Flux | `com.flux.nitro` | Own preferences |
| `bun run dev macos` | Flux Dev | `com.flux.nitro.dev` | Separate from the release. It never offers an update. |
| Rust (until removed) | Flux | `com.flux.desktop` | `~/Library/Application Support/Flux/Player` |

The release keeps the Flux Nitro bundle ID so people who tested it keep their data.

## Building

```sh
bun run dev macos          # Flux Dev, with the NitroUI dev server
bun run build macos        # Flux.app and its disk image
bun run dev macos:rust     # The Rust app, until it is removed
bun run build macos:rust
```

Building the NitroUI app needs Xcode 27 and `brew install mpv`.

On a pull request and on a release, [`mac-app.yml`](../../.github/workflows/mac-app.yml) builds the app. A macOS 26 runner prepares the video libraries, because libraries from a newer macOS don't run on macOS 26. A change under `apps/macos` still runs the Rust tests but releases nothing.

## Steps

1. **Switch.** The next release ships the NitroUI app to everyone. *This change.*
2. **Carry the testers over.** Publish that disk image once more as `nitro-macos-v<version>`, named `Flux-Nitro-<version>-mac-arm64.dmg`. Flux Nitro 0.0.4 looks only there. Done once, by hand:

   ```sh
   gh release download v<version>-build.<n> --pattern 'Flux-<version>-mac-arm64.dmg'
   mv Flux-<version>-mac-arm64.dmg Flux-Nitro-<version>-mac-arm64.dmg
   gh release create nitro-macos-v<version> Flux-Nitro-<version>-mac-arm64.dmg \
     --prerelease --latest=false --title "Flux <version> for Flux Nitro testers"
   ```

3. **Fix forward.** Mac fixes go into `apps/mobile`. `apps/macos` only changes if a release has to go back to it.
4. **Close the gaps.** Decide for each item under "What does not" whether the new app needs it. Opening files from Finder is the most visible one.
5. **Remove the Rust app** once all of these are true:
   - Four weeks and at least three Mac releases have passed since the switch
   - No open bug makes someone go back to the Rust app
   - Every item from step 4 is built or declined

   Delete `apps/macos`, `scripts/package-player-macos.ts`, the `macos:rust` targets in `scripts/monorepo.ts`, `build:mac:rust` and `build:mac:beta`, the `test` task in `scripts/ci/macos-release.sh` with its workflow steps, `testsRustMac`, and the Rust lines in the docs. Keep `RustImport.swift` for six more months, because some people update late.
