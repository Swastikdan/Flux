---
title: Remote access
description: Reach Flux Server away from home with a reverse proxy and a trusted certificate.
group: Server
order: 8
lede: Flux has no relay service. To watch away from home, put it behind a reverse proxy with a trusted certificate, then forward one port.
---

Set the public address under **Settings → Server → Network → Remote access**.

Caddy obtains and renews a certificate on its own:

```caddy
flux.example.com {
  reverse_proxy 127.0.0.1:8765
}
```

Flux must be served from the root of its own host name. Subpaths such as `example.com/flux` are not supported.

## Proxies on another machine

Add the proxy to **Trusted proxies** and send `X-Forwarded-Proto`. A proxy on the same machine is trusted by default, so Flux reads the client address and scheme from the forwarded headers.

For a proxy that terminates HTTPS and forwards to the LAN listener, use `https://<server>:8766` and disable upstream certificate verification or pin the Flux certificate.
