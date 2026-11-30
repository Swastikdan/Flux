# Flux Sync service

Reference backend for the [Flux Sync protocol](../../docs/SYNC.md): a single
Cloudflare Worker with a D1 database. Sign-in uses [Clerk](https://clerk.com);
self-hosters can skip Clerk and use static access tokens instead.

```text
src/index.ts      router, sync, device sign-in, devices, account deletion
src/auth.ts       Clerk JWT verification (JWKS, RS256), device + static tokens
src/link-page.ts  device approval page (Clerk sign-in, strict CSP)
migrations/       D1 schema
tests/            bun tests against an in-memory D1 (bun:sqlite)
```

## Deploy

```sh
cd services/sync
bunx wrangler login
bunx wrangler d1 create flux-sync        # copy database_id into wrangler.toml
bun run migrate:remote
bun run deploy
```

### Sign-in with Clerk (accounts)

1. Create a Clerk application and enable the sign-in methods you want.
2. Put its **publishable key** in `wrangler.toml` → `CLERK_PUBLISHABLE_KEY`
   (it is public). The issuer and JWKS URL are derived from it.
   - Custom Clerk domain: also set `CLERK_ISSUER = "https://clerk.example.com"`.
   - Optional: `CLERK_AUTHORIZED_PARTIES = "https://sync.example.com"` to accept
     only session tokens minted for your origins (`azp`).
3. In Clerk, add your worker's origin (e.g. `https://flux-sync.<you>.workers.dev`)
   to the allowed origins / redirect URLs.
4. Deploy. Devices sign in at `https://<worker>/link` with a short code.

### Self-host without accounts (tokens)

```sh
# one long random token per person
echo "alice:$(openssl rand -hex 32),bob:$(openssl rand -hex 32)" | bunx wrangler secret put SYNC_TOKENS
```

In the app: **Settings → Sync → Use an access token**, enter the worker URL and
the token. Tokens shorter than 24 characters are refused.

Both modes can be enabled at the same time.

### Optional hardening

- **Rate limiting**: uncomment the `RATE_LIMIT` binding in `wrangler.toml`
  (Workers Rate Limiting API). Device sign-in is limited per IP, sync per user.
- **CORS**: `ALLOWED_ORIGINS` (default `*` — safe, since the API uses bearer
  tokens and never cookies).
- Put the worker on a custom domain and point clients at it.

## Build-time default for the mobile app

`FLUX_SYNC_URL=https://sync.example.com bun run build:mobile` pre-fills the
server field on the sync settings page. Users can always enter their own.

## Develop

```sh
bun run migrate:local && bun run dev      # wrangler dev on :8787
bun test tests                            # no Cloudflare account needed
```

## Costs and limits

Each sync is one Worker request and ~5 D1 queries (one batch). Requests carry at
most 500 changes; pulls return at most 1000 records per page. Records are tiny
(well under 1 KB), so a heavy user with years of history stays in the low
megabytes — comfortably inside Cloudflare's free tier for personal use.
