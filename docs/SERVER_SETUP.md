# Flux Server setup and migration

Flux Server is the standalone backend and bundled web UI. The same process
serves the API, browser app, artwork, subtitles, and streams. Android, Flux,
and separately hosted web builds connect to it over the network.

The release archive contains:

| File | Role |
| --- | --- |
| `flux-server` | Server executable |
| `ffmpeg` | Media probe and playback preparation |
| `migrations/` | SQLite schema migrations, applied on startup |
| `web/` | Built browser UI |

Keep these files together. Runtime state lives outside the archive in the data
directory.

## Fresh install

### macOS (Apple Silicon)

1. Download `flux-server-macos-arm64.tar.gz` and `SHA256SUMS` from the release.
2. Verify the archive:
   ```sh
   shasum -a 256 -c SHA256SUMS --ignore-missing
   tar -xzf flux-server-macos-arm64.tar.gz
   ```
3. Move the extracted folder to a stable location, for example
   `~/Applications/Flux Server`.
4. Start it:
   ```sh
   cd "$HOME/Applications/Flux Server"
   ./flux-server
   ```
   The default data directory is `~/Library/Application Support/Flux`.

### Linux (x64)

1. Download `flux-server-linux-x64.tar.gz` and `SHA256SUMS`.
2. Verify and extract:
   ```sh
   sha256sum -c SHA256SUMS --ignore-missing
   tar -xzf flux-server-linux-x64.tar.gz
   ```
3. Move the folder to a stable location, for example
   `~/applications/flux-server`.
4. Start it:
   ```sh
   cd "$HOME/applications/flux-server"
   ./flux-server
   ```
   The default data directory is `${XDG_DATA_HOME:-$HOME/.local/share}/flux`
   and logs go to `${XDG_STATE_HOME:-$HOME/.local/state}/flux/logs`.

`PORT` changes the default `8765` port. `FLUX_DATA_DIR` and `FLUX_LOG_DIR`
override the data and log directories. `FLUX_NO_UI=1` or `--no-ui` serves the
API only.

### Docker Compose

From the repository root on a Linux Docker host:

```sh
FLUX_MEDIA_DIR="$HOME/Movies" docker compose up --build -d --wait
```

Open [localhost:8765/setup](http://localhost:8765/setup) and use `/media` as
the library root in Flux. Set `FLUX_MEDIA_DIR` to the host folder containing
your media. It is mounted read-only. If omitted, Compose uses an empty local
folder under `.data/docker-media`.

The image packages the web UI, Rust API, FFmpeg and ffprobe. The named
`flux-data` volume keeps the database, settings, caches and logs across
rebuilds and `docker compose down`. The container's user (UID 10001) needs read
and directory traversal permissions on the media folder.

Compose uses host networking so the browser can reach Flux's loopback-only
setup and administration. Use `FLUX_HTTP_PORT` to pick a free HTTP port if
8765 is in use. For a headless Linux host, forward that loopback port over SSH
from your workstation, for example `ssh -L 8765:127.0.0.1:8765 user@server`,
and open the same setup URL locally. For other devices on the network, enable
Flux's [LAN HTTPS listener](#lan-access-and-pairing) after setup.

Docker Desktop 4.34+ requires enabling [host networking](https://docs.docker.com/engine/network/drivers/host/#docker-desktop) under **Settings → Resources → Network**.

## First-run setup

1. Open `http://localhost:8765/setup` on the machine running the server. The
   owner account can only be created from loopback.
2. Create the owner username and password.
3. Add a movie or TV library and at least one root folder. Scanning starts
   automatically.
4. Optional: add a TMDB token in Server settings for metadata and artwork.
5. Open `http://localhost:8765` to use the bundled web UI.

The browser UI is the same build that ships with Flux. Do not open `web/`
through a separate static server; the API and UI must share an origin, or the
API must be configured with `FLUX_ALLOWED_ORIGINS`.

## LAN access and pairing

1. In **Settings → Server → Network & security**, set **LAN Access (Bind
   Address)** to `0.0.0.0 (Allow LAN devices on Wi-Fi)`.
2. Restart the server and copy the `https://<address>:<port+1>` line it prints.
   LAN traffic uses TLS with a self-signed certificate; `http://` LAN addresses
   do not work.
3. On another device, open the HTTPS address and accept the server certificate,
   or enter the address in the Flux client’s connection screen. On Android,
   install the server certificate as a user CA first: open
   `https://<address>:<port+1>/api/server/certificate`, download the PEM file,
   then install it under **Settings → Security → Encryption & credentials →
   Install a certificate → CA certificate**. Flux’s Android network policy
   trusts user-installed CAs; cleartext traffic stays disabled.
4. In **Settings → Devices**, create a pairing code, or sign in with the owner
   or viewer account. Pairing returns a device token; the server stores only a
   hash and the token can be revoked from the same panel.

`FLUX_ALLOWED_ORIGINS` is only for a web UI hosted on a different origin. The
bundled UI and the Android app do not need it.

## Remote access

Flux has no relay service. To reach it away from home, give it a domain with a
publicly trusted certificate, then forward one port to it. A reverse proxy is
the simplest way to do that.

### Behind a reverse proxy (recommended)

Leave **Who can connect** on **This computer only** and let the proxy on the
same machine terminate HTTPS and forward to `http://127.0.0.1:8765`. Loopback
proxies are trusted by default, so Flux sees the client's address and scheme
from `X-Forwarded-*`. A proxy on another machine or container must be added to
**Settings → Server → Network → Remote access → Trusted proxies**, with Flux
set to **Devices on my network**. That proxy forwards to the HTTPS listener
(`https://<server>:8766`) with upstream certificate verification off or pinned
to the Flux certificate.

Caddy obtains and renews a Let’s Encrypt certificate on its own:

```caddyfile
flux.example.com {
	reverse_proxy 127.0.0.1:8765
}
```

nginx needs the forwarded headers set explicitly and long timeouts for
streams and scan events:

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name flux.example.com;
    ssl_certificate     /etc/letsencrypt/live/flux.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/flux.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8765;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $host;
        proxy_buffering off;
        proxy_read_timeout 1h;
    }
}
```

Flux must be served from the root of its own host name; a sub-path such as
`example.com/flux` is not supported.

### Without a proxy

Set **Who can connect** to **Devices on my network**, put the certificate and
key paths under **Remote access** (for example certbot’s `fullchain.pem` and
`privkey.pem`; the Flux process must be able to read the key), and forward the
router’s port 443 to the HTTPS port (`8766` by default, or set **HTTPS port**).
Flux reloads renewed certificate files within a minute.
`FLUX_TLS_CERT`/`FLUX_TLS_KEY` override these settings.

### Publish and check the address

Enter the public origin, for example `https://flux.example.com`, under
**Public address** and save. **Check address** has the server fetch its own
status through that address and reports whether it answered, whether it is
this server, and whether the certificate is publicly trusted. Some routers
cannot reach their own public address from inside the network; if the check
fails, confirm from a phone on mobile data. Clients connect to the public
address like any other server address.

## macOS menu bar app

`Flux Server.app` packages the same backend, FFmpeg, migrations, and web UI
behind a menu bar status item. Build it with `bun run build:server` followed by
`bun run build:server:mac`. The menu opens the library or setup page, copies
the address, starts or stops the server, registers **Start at Login**, and
quits. The app has no Dock icon and keeps using `~/Library/Application
Support/Flux`.

The Flux Mac client connects to the loopback address
`http://127.0.0.1:8765` by default, or to the address shown by the server app.
A remote LAN address uses the server's self-signed HTTPS listener; install a
trusted certificate or use a trusted reverse proxy before connecting a client
that does not already trust that certificate.

## Data and backups

The data directory contains:

| Path | Contents |
| --- | --- |
| `library.sqlite` | Libraries, items, accounts, devices, watch state, collections, settings |
| `config.json` | Server settings, including the port, bind address, and TMDB token |
| `artwork/` | Cached original and derived artwork |
| `optimized/` | Prepared MP4 copies and extracted subtitles |
| `trickplay/` | Scrub-preview frames |
| `backups/` | Automatic database snapshots taken before migrations |
| `lan-certificate.pem`, `lan-key.pem` | LAN TLS identity |

Stop the server before copying the database. For a consistent backup, use
SQLite’s backup command rather than copying a live WAL database:

```sh
sqlite3 "$DATA_DIR/library.sqlite" ".backup '$BACKUP_DIR/library.sqlite'"
```

Copy `config.json` and the `artwork/`, `optimized/`, and `trickplay/` folders
with the backup if you want to avoid re-downloading and re-preparing media. The
server keeps the two most recent pre-migration snapshots in `backups/`.

## Move an existing library

### From another standalone server

Point `FLUX_DATA_DIR` at the existing data directory instead of copying it:

```sh
FLUX_DATA_DIR=/srv/flux ./flux-server
```

Use one server process per data directory.

## Upgrade the server

1. Stop the running server.
2. Back up the data directory.
3. Replace the executable, `ffmpeg`, `migrations/`, and `web/` with the new
   archive’s files. Keep the data directory unchanged.
4. Start the server. Pending migrations run automatically, after the automatic
   snapshot.
5. Open the bundled UI and confirm libraries, accounts, and playback.

New optional or feature releases do not change the data location. Do not delete
`backups/` until the upgraded server has served a scan and a playback session.

## Run headless

Use `--no-ui` when only API clients are needed:

```sh
FLUX_DATA_DIR=/srv/flux ./flux-server --no-ui
```

For a service manager, run the executable with a stable working directory and
`FLUX_DATA_DIR`, send `SIGTERM` to stop it, and keep `web/`, `migrations/`, and
`ffmpeg` beside the executable even in API-only mode. The server performs a
soft shutdown on `SIGTERM`.

## Troubleshooting

- **Port already in use:** set `PORT` to another value. The LAN listener uses
  `port + 1` unless `FLUX_LAN_PORT` overrides it.
- **LAN address does not load:** use `https://`, not `http://`, and make sure
  the bind address is `0.0.0.0`. Check the firewall for both ports.
- **The reverse proxy gets `426 HTTPS_REQUIRED`:** the proxy is not in
  **Trusted proxies**, or it does not send `X-Forwarded-Proto: https`.
- **Owner setup is rejected:** create the owner from the server machine’s
  loopback address. Remote setup is intentionally blocked.
- **Artwork or playback is missing after a move:** check the library roots and
  run a rescan. Prepared files in `optimized/` are a cache and can be rebuilt.
- **An upgrade fails:** stop the server, restore the pre-upgrade database from
  `backups/`, and run the previous executable with the same data directory.

## Verification checklist

- Fresh archive: `./flux-server --version`, `/api/server/status`, `/setup`, and
  the bundled UI return successfully.
- Owner and viewer sign-in, pairing, device revocation, and a restart preserve
  the session and watch state.
- LAN HTTPS serves the UI, artwork, subtitles, and byte-range streams.
- A scan finds the fixture, playback starts, and seeking returns `206`.
- `bun run test:server` and `bun run smoke:playback` pass in the repository.
