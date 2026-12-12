---
title: Troubleshooting
description: Fix unsigned macOS builds, Android installs, server connections, codecs, missing titles, and ports.
group: Help
order: 12
lede: Start with the symptom. Most problems come from Gatekeeper, a missing certificate, or a codec the device cannot decode.
---

## macOS blocks Flux

Remove the quarantine flag with the command on the [macOS install page](/docs/install-macos), or right-click the app and choose Open. Unsigned builds are expected to trigger this warning.

## Android will not install the APK

Allow installs from the app opening the file, then open the APK again. Flux is built for ARM64 phones running Android 8.0 or later. A test build uses a different package ID and can be installed beside the release app.

## A device cannot reach the server

- Use the `https://` address on port `8766`, not `http://` on 8765.
- Confirm both devices are on the same network.
- Set the server bind address to `0.0.0.0`.
- Allow both ports through the firewall.
- Install the server certificate before pairing.
- Create a new pairing code if the old one expired.

## A video has no sound or does not play

The file may use a codec your device cannot decode. Try the same title through Flux Server, which can convert incompatible tracks, or prepare a browser-compatible copy on the server. MKV support depends on the codecs inside the file.

## A title is missing

Check that the folder is selected, Flux still has permission to read it, and the file is inside a library root. Run a rescan after moving files. On a server library, check the path on the server computer.

## The server port is already in use

Set `PORT` to another value before starting the server. The LAN listener uses the next port unless `FLUX_LAN_PORT` is set.

## The library is empty after moving a server

Point `FLUX_DATA_DIR` at the existing data directory instead of copying the database while the server is running. Use one server process per data directory.
