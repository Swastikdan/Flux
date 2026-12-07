# Flux Sync service

Reference backend for the [Flux Sync protocol](../../docs/SYNC.md). One codebase,
two ways to run it:

- **Cloudflare** — a Worker with a D1 database (free tier is plenty for personal use).
- **Anywhere else** — the same code on Bun with a SQLite file, in Docker or directly.

Sign-in uses [Clerk](https://clerk.com) accounts on our own sign-in page, or
static access tokens for setups without accounts. Both can be on at once.

```text
src/index.ts           worker entry and router
src/http.ts            JSON responses, body parsing, CORS, rate limiting
src/records.ts         push/pull sync (last writer wins)
src/device-link.ts     device sign-in codes (start, approve, token)
src/account.ts         devices, revocation, account deletion
src/clerk-proxy.ts     optional same-origin Clerk proxy
src/auth.ts            Clerk JWT verification (JWKS, RS256), device + static tokens
src/link-page.ts       device approval page: own sign-in / sign-up / reset screens, strict CSP
src/link-page/         the page's styles and client script
src/selfhost.ts        standalone server (Bun + SQLite) for Docker and VPS installs
src/sqlite-d1.ts       the D1 API over SQLite (used by selfhost and the tests)
scripts/setup-cloudflare.ts   one-command Cloudflare deploy
migrations/            schema (D1 and SQLite)
tests/                 bun tests, no Cloudflare account needed
```

## Option 1 · Cloudflare in one command

```sh
cd services/sync
bun run setup:cloudflare
```

It logs you in to Cloudflare if needed, creates (or reuses) the `flux-sync` D1
database and writes its id into `wrangler.toml`, asks for a Clerk publishable key
and/or access-token users, applies the migrations, deploys, and prints the server
address and any tokens. Re-running it is safe.

Non-interactive (CI):

```sh
CLERK_PUBLISHABLE_KEY=pk_live_… SYNC_USERS=alice,bob bun run setup:cloudflare --yes
```

Manual steps, if you prefer:

```sh
bunx wrangler login
bunx wrangler d1 create flux-sync        # copy database_id into wrangler.toml
bun run migrate:remote
bun run deploy
```

## Option 2 · Docker (any server, NAS or Raspberry Pi)

```sh
cd services/sync
cp .env.example .env        # set PUBLIC_URL and a sign-in method
docker compose up -d        # builds the image from the repository root
```

Data lives in the `flux-sync-data` volume (one SQLite file). Put the container
behind HTTPS — Caddy, Traefik, nginx or a Cloudflare Tunnel — and set
`PUBLIC_URL` to that address so device sign-in links point at it. Apps refuse
plain HTTP except on `localhost`.

Without Docker: `bun run start` (needs [Bun](https://bun.sh); data goes to `./data`).

| Variable | Default | Purpose |
| --- | --- | --- |
| `PUBLIC_URL` | request address | Public HTTPS address, e.g. `https://sync.example.com` |
| `PORT` / `HOST` | `8787` / `0.0.0.0` | Listen address |
| `DATA_DIR` | `/data` (Docker), `./data` | Where `flux-sync.sqlite` lives |
| `TRUST_PROXY` | `true` (compose) | Use `X-Forwarded-For` for rate limits |
| `CLERK_PUBLISHABLE_KEY` | — | Turn on account sign-in |
| `SYNC_TOKENS` | — | `user:token,…` access tokens (≥ 24 chars each) |
| `CLERK_PROXY` / `CLERK_SECRET_KEY` | off | Serve Clerk through this server (below) |
| `RATE_LIMIT_PER_MINUTE` | `120` | Per IP / per user; `0` turns it off |
| `SERVICE_NAME` | `Flux Sync` | Name on the sign-in page |

Single-arch build by hand: `docker build -f services/sync/Dockerfile -t flux-sync .`
from the repository root.

## Sign-in

### Accounts (Clerk)

1. Create a Clerk application; enable **Email + password** (and, if you like,
   email codes — the page offers "Email me a code", password reset and two-step codes).
2. Set its **publishable key** (`CLERK_PUBLISHABLE_KEY`, public). The issuer and
   JWKS URL are derived from it.
   - Custom Clerk domain: also set `CLERK_ISSUER = "https://clerk.example.com"`.
   - Optional: `CLERK_AUTHORIZED_PARTIES = "https://sync.example.com"`.
3. In Clerk, add your server's origin to the allowed origins.
4. Devices sign in at `https://<server>/link` with a short code. Opening the
   server address in a browser goes there too.

The page is ours, not Clerk's: it loads Clerk's *headless* bundle and draws its
own sign-in, sign-up, verification and reset screens, so there is no Clerk
widget or "development mode" badge, and people never land on a Clerk-hosted
page. It shows a loading state until Clerk is fully ready, and a retry screen if
it cannot load (offline, blocked).

**Keep the browser off Clerk's domain entirely (optional).** With a *production*
Clerk instance, set `CLERK_PROXY = "true"` and the secret `CLERK_SECRET_KEY`
(`bunx wrangler secret put CLERK_SECRET_KEY`, or the env var for Docker), then
set the proxy URL `https://<server>/__clerk` in the Clerk dashboard (Domains →
Proxy). The page then loads Clerk's script and API through this server. Clerk
does not support proxying development instances.

### No accounts (access tokens)

```sh
# Cloudflare: one long random token per person
echo "alice:$(openssl rand -hex 32),bob:$(openssl rand -hex 32)" | bunx wrangler secret put SYNC_TOKENS
# Docker: SYNC_TOKENS=alice:…,bob:… in .env
```

In the app: **Settings → Sync → Custom server**, enter the address, turn on
**Use an access token**, and paste the token. Tokens shorter than 24 characters
are refused.

## Default server in the apps

Release builds read `FLUX_SYNC_URL` (a repository variable) and use it as the
default server; **Custom server** lets anyone use their own, and **Change**
switches at any time. For a local Expo rollback build, run `FLUX_SYNC_URL=https://sync.example.com bun run build:mobile:legacy`.

## Optional hardening

- **Rate limiting** on Cloudflare: uncomment the `RATE_LIMIT` binding in
  `wrangler.toml` (Workers Rate Limiting API). Docker has it built in.
- **CORS**: `ALLOWED_ORIGINS` (default `*` — safe, since the API uses bearer
  tokens and never cookies).

## Develop

```sh
bun run migrate:local && bun run dev      # wrangler dev on :8787
bun run start                             # or: the standalone server on :8787
bun test tests                            # no Cloudflare account needed
```

## Costs and limits

Each sync is one request and ~5 queries (one batch). Requests carry at most 500
changes; pulls return at most 1000 records per page. Records are tiny (well under
1 KB), so a heavy user with years of history stays in the low megabytes —
comfortably inside Cloudflare's free tier, or a few MB of disk when self-hosted.
