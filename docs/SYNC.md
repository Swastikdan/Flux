# Flux Sync

Optional sync of **watch progress** and **lists** across your Flux devices. It is
off unless you turn it on, and only small user-state records leave the device —
never your media files, file paths or library contents.

- **Protocol** — this document. Any backend that implements it works with every Flux client.
- **Reference backend** — `services/sync`: one Cloudflare Worker + D1 database, Clerk sign-in. Runs on Cloudflare (one command) or anywhere with Docker (same code on SQLite). See its [README](../services/sync/README.md) to deploy your own.
- **Flux Server** — every Flux Server also serves the protocol at `https://<server>/sync` for its own accounts (`apps/server/src/routes/sync.rs`). No Clerk or extra setup.
- **Client library** — `packages/sync-client` (`@flux/sync-client`): protocol types, title keys, HTTP client, and an offline-first sync engine. Used by the mobile app; usable by any TS client.

## What syncs

Each synced fact is a **record** addressed by `(kind, key)`:

| kind | key | value |
| --- | --- | --- |
| `progress` | playable title (movie or episode) | `{ position, duration, played }` |
| `watchlist` | movie or series | `true` |
| `favorite` | movie or series | `true` |
| `hidden` | movie or series | `true` |
| `rating` | movie or series | `1`–`5` |
| `collection` | client-generated id | `{ name, description?, items: titleKey[] }` |
| `pref` | preference name | any JSON |

Removing something (clearing progress, un-watchlisting) writes a **tombstone**
(`deleted: true`). Each flag is its own kind, so editing a rating on one device and
the watchlist on another never overwrite each other.

**Kinds are open-ended**: a backend must store records of any kind matching
`^[a-z][a-z0-9_-]{0,31}$` verbatim. Clients ignore kinds they do not understand.
New synced features therefore never need a backend release.

The mobile app syncs `progress` and `watchlist`; the Mac app also syncs `favorite`,
`hidden` and `rating` (Mac: `apps/macos/src/sync.rs`; both under **Settings → Sync**).
Sync runs on its own once signed in: edits push a few seconds after they settle,
and every device pulls on launch, when it comes back online and every few minutes.

### Title keys

Local ids differ on every device, so records are keyed by what the title *is*
(`packages/sync-client/src/keys.ts`):

```text
tmdb:movie:603              matched movie
tmdb:tv:1399                matched series
tmdb:tv:1399:s1e2           episode of a matched series
name:movie:the-matrix:1999  unmatched movie (normalized title + year)
name:tv:some-show[:s1e2]    unmatched series / episode
```

**The same title on two devices.** A device with a TMDB match keys a title
`tmdb:…`, one without a match keys it `name:…`. So clients write every change
under **both** keys when they have a TMDB match (the TMDB key plus the name key
from the same title and year), and apply a remote record to a local title when
**either** key matches. Values never change shape, so older clients keep working.

Records for titles a device does not have are kept (bounded, and across
restarts) and applied when a later scan or match adds the title.

## Conflict rule

**Last writer wins** on `(updatedAt, deviceId)`: the larger `updatedAt` wins; ties
go to the lexicographically larger `deviceId`. `updatedAt` is milliseconds on the
*server-corrected* clock — clients estimate their skew from `serverTime` in each
response. Backends clamp `updatedAt` to at most 5 minutes in the future so one
device with a wrong clock cannot win forever.

Clients make that rule mean "the newest edit wins", not "the last device to
sync wins":

- **Real edit times.** Every record carries when the edit was made. When a
  device first signs in it uploads its existing history with each item's own
  edit time; history from before edit times were recorded is sent with
  `updatedAt: 1`, so it fills gaps but never overwrites a known edit.
- **Several records, one title.** When a batch holds records for one local
  title under different keys, the newest applies.
- **Local edits.** A remote record older than the device's own last edit of that
  title is ignored, and a local edit still waiting to upload beats an older
  remote one. The backend then sends the winner back to whichever side lost.

## HTTP API (v1)

All bodies are JSON. Authenticated endpoints take `Authorization: Bearer <credential>`.
Clients send `Flux-Sync-Protocol: 1` and a stable per-install `Flux-Device-Id`
(`[A-Za-z0-9_-]{8,64}`). Errors are `{ "error": "message" }` with a 4xx/5xx status.

### `GET /v1/info` (public)

```json
{ "protocol": 1, "name": "Flux Sync", "auth": ["device", "clerk", "token"],
  "linkUrl": "https://…/link",
  "limits": { "maxChanges": 500, "maxValueBytes": 16384, "maxKeyLength": 256 } }
```

`auth` lists what the backend accepts:

- `device` — browser sign-in with a short code (below). Best for phones, TVs, desktops.
- `clerk` — a Clerk session JWT sent directly as the bearer (web clients using Clerk).
- `token` — a static access token configured by the operator (self-hosting without accounts).

### `POST /v1/sync`

The only data endpoint: pushes local changes and pulls remote ones in one round trip.

```json
{ "cursor": "123" | null, "limit": 500,
  "changes": [{ "kind": "progress", "key": "tmdb:movie:603",
                "value": { "position": 812.5, "duration": 8160, "played": false },
                "updatedAt": 1764480000000 }] }
```

```json
{ "cursor": "130", "accepted": 1, "more": false, "serverTime": 1764480000123,
  "changes": [{ "kind": "watchlist", "key": "tmdb:tv:1399", "value": true,
                "updatedAt": 1764470000000, "deviceId": "dev_…" }] }
```

- `cursor` is opaque. `null` means "everything".
- `changes` in the response are records written by **other** devices since the
  cursor, plus the winning record for any pushed change that lost the conflict rule.
- `more: true` → call again with the new cursor.
- Invalid records in a batch are skipped (not fatal); the rest are stored.
- At most 500 changes per request, 16 KiB per value, 1 MiB per body.

### Device sign-in (RFC 8628 style)

1. `POST /v1/device/start { name }` → `{ deviceCode, userCode, verificationUri, verificationUriComplete, interval, expiresIn }`
2. The app shows `userCode` (e.g. `BKMT-QRZD`) and `verificationUri` with copy
   buttons and an "Open" button for `verificationUriComplete`, so the code can be
   approved from this device or any other browser. Nothing opens on its own.
3. On that page the user signs in or creates an account and approves the code
   (`POST /v1/device/approve { userCode }` with the Clerk session JWT).
4. The app polls `POST /v1/device/token { deviceCode }` every `interval` seconds:
   `428` while pending, `410` when expired/used, then `200 { token, deviceId, userId }`.

Device tokens are long random secrets stored only as SHA-256 hashes on the
backend; codes expire after 10 minutes and mint exactly one token. Only a Clerk
sign-in can approve a code — an existing device token cannot.

### Devices and account

- `GET /v1/devices` → `{ devices: [{ id, name, createdAt, lastSeenAt, current }] }`
- `DELETE /v1/devices/{id}` / `DELETE /v1/devices/current` — revoke (sign out)
- `DELETE /v1/account` — delete every record and device of the signed-in user

## Choosing a backend and sign-in

| Backend | Sign-in | Use it when |
| --- | --- | --- |
| Hosted Flux Sync (the URL release builds pre-fill) | Clerk account run by the Flux maintainers | You have no server and want sync to just work |
| Flux Server at `https://<server>/sync` | Your Flux Server accounts | You already run Flux Server |
| Your own `services/sync` | Your own Clerk app, or `SYNC_TOKENS` | You want sync without Flux Server, under your own sign-in |

Release builds take the hosted URL from the `FLUX_SYNC_URL` repository variable
and use it by default. **Settings → Sync** offers the default service or a
**Custom server** (any address, with account sign-in or an access token), and
**Change** switches servers at any time: the device signs out of the old one,
keeps its local data, and uploads it to the new one after sign-in.

### Flux Server

- `auth` is `["device", "token"]` (`["token"]` with `--no-ui`).
- Device sign-in: the app opens `https://<server>/link?code=…`, where a signed-in
  Flux user approves the code. The minted credential is a normal Flux device
  token: it appears under **Settings → Devices** and is revoked there.
- `token`: any Flux device token of the user (for example a paired app's) works as the bearer.
- Device ids in `GET /v1/devices` are `fx_<id>` and list all of the user's Flux devices.
- `DELETE /v1/account` deletes the user's synced records only; the Flux account and its devices stay.
- Off this machine, requests must use the server's HTTPS address. Its LAN certificate is
  self-signed, so a client must trust it (Android: install it as a user CA).

## Implementing your own backend

You need: per-user storage of one row per `(kind, key)` with `value`, `deleted`,
`updatedAt`, `deviceId`, and a per-user monotonic `seq` assigned on every
accepted write. A pull is `seq > cursor AND deviceId <> caller ORDER BY seq`.
Read the pull and the user's current `seq` in one transaction and return that
`seq` as the cursor when `more` is false. `services/sync/src/index.ts` is ~400
lines and a complete example; `services/sync/tests/worker.test.ts` doubles as a
conformance suite.

## Client behaviour

`SyncEngine` (`packages/sync-client/src/engine.ts`):

- Local writes go to a **coalesced outbox** — one entry per `(kind, key)` — so a
  playback session reporting progress every few seconds costs one record.
- Pushes are debounced (2 s), the app also syncs on foreground, on background
  (so a just-finished episode reaches your TV) and when connectivity returns, plus
  every 5 minutes while open.
- Failures back off exponentially (5 s → 15 min, honours `Retry-After`); a
  revoked credential stops the engine and asks the user to sign in again.
- The outbox and cursor persist, so nothing is lost offline or across restarts.
