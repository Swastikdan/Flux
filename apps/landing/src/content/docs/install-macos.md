---
title: Install on macOS
description: Install Flux on an Apple silicon Mac and get past Gatekeeper for the unsigned build.
group: Start
order: 2
lede: Flux for macOS is a native player for your own files. It requires an Apple silicon Mac with macOS 26 or later.
---

1. Download the macOS disk image from [Downloads](/#downloads).
2. Open the DMG and drag **Flux** into Applications. Run it from Applications, not from the disk image.
3. Open Flux and add a Movies or TV folder. You can connect a Flux Server later in Settings.

## First launch on an unsigned build

The build is not signed with an Apple Developer ID. If macOS says the app is damaged or cannot be opened, remove the quarantine flag once, then open Flux again.

```sh
xattr -dr com.apple.quarantine /Applications/Flux.app
```

You can also right-click Flux in Finder, choose **Open**, then confirm. If System Settings shows a security message, allow the app under **Privacy & Security**.

If the app still does not open, see [Troubleshooting](/docs/troubleshooting).
