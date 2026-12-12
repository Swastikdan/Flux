---
title: Pair a device
description: Enable LAN access, install the server certificate, and connect your phone or Mac with a pairing code.
group: Server
order: 7
lede: Pairing connects the Flux app on your phone or Mac to your server. It uses HTTPS and a one-time code.
---

1. In the server web app, open **Settings → Server → Network & security** and set **LAN Access (Bind Address)** to `0.0.0.0`.
2. Restart the server and note the `https://<address>:<port+1>` line it prints. LAN traffic uses HTTPS; plain HTTP does not work over your network.
3. Install the server certificate on the device. Open `https://<address>:<port+1>/api/server/certificate` and install the PEM file. On Android: **Settings → Security → Encryption & credentials → Install a certificate → CA certificate**.
4. In the server web app, open **Settings → Devices** and create a pairing code.
5. On your phone or Mac, choose Flux Server, enter the HTTPS address and the code, then confirm the certificate fingerprint. You can also sign in with an owner or viewer account instead of a code.

Pairing codes are one-time. Device tokens can be revoked from **Settings → Devices**.

## Certificate notes

A self-signed certificate is normal for a home network. Install it before pairing if your client asks. The Flux Android network policy trusts user-installed CAs; cleartext traffic stays disabled.
