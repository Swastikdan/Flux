---
title: Set up Flux Server
description: Install Flux Server on macOS or Linux, start it, and keep the files it needs together.
group: Server
order: 5
lede: Flux Server is optional. It adds browser playback, a shared library on your network, and offline downloads for paired phones. It runs on the computer that holds your videos.
---

## macOS

1. Download **Flux Server** for macOS from [Downloads](/#downloads).
2. Open the DMG and drag **Flux Server** into Applications.
3. Remove the quarantine flag once, then open the app from Applications.

```sh
xattr -dr com.apple.quarantine "/Applications/Flux Server.app"
```

4. Open the menu bar icon and choose **Open Server Setup**.

The menu also opens the library, copies the server address, starts and stops the server, and registers **Start at Login**. Data lives in `~/Library/Application Support/Flux` and logs in `~/Library/Logs/Flux`.

## Linux

1. Download the Linux archive and `SHA256SUMS` from [GitHub releases](https://github.com/Swastikdan/Flux/releases).
2. Verify and extract:

```sh
sha256sum -c SHA256SUMS --ignore-missing
mkdir -p flux-server
tar -xzf flux-server-linux-x64.tar.gz -C flux-server
```

3. Start the server:

```sh
cd flux-server
./flux-server
```

Keep `flux-server`, `ffmpeg`, `migrations/` and `web/` together. The default data directory is `~/.local/share/flux`.

## Settings

Set `PORT` to change the default port, `FLUX_DATA_DIR` to move the data, or start with `--no-ui` for API only. Windows server support is in progress.

After the server starts, continue with [First-run setup](/docs/first-run-setup).
