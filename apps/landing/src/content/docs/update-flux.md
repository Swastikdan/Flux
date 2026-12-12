---
title: Update Flux
description: Update the Mac app, Android APK, and Flux Server without losing your library.
group: Use
order: 11
lede: Updates replace the app or server files. Your library and watch state stay in separate data directories.
---

## Android

Install the newer APK over the current app. Android keeps your downloads, settings and watch state.

## macOS app

Quit Flux, replace `Flux.app` in Applications with the new build, then reopen it. If macOS blocks the new copy, remove the quarantine flag with the command on the [macOS install page](/docs/install-macos).

## Flux Server

1. Stop the server.
2. Replace the executable, `ffmpeg`, `migrations/` and `web/` with the new archive. Keep your data directory unchanged.
3. Start the server. Migrations run automatically and a snapshot is saved in `backups/`.
4. Open the web app and check libraries, accounts and playback.

Release notes and checksums are on the [releases page](https://github.com/Swastikdan/Flux/releases).
