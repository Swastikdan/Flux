# Web (`@flux/web`)

Browser frontend for Flux. React 19 + TanStack Router/Query + Video.js + Tailwind 4/HeroUI, built to a single file and **served by the server process** — there is no separate web server or deployment.

## Run / build

```sh
bun run dev                       # root: server + Vite dev (proxy follows PORT)
bun run --filter @flux/web dev   # Vite alone (localhost, strict port 5173)
bun run build:web                 # root: vite build → dist/web (consumed by the server build)
```

Open `http://localhost:5173/setup` on a fresh database. `PORT` moves the backend and its Vite proxy target (default `8765`). `FLUX_PORT` overrides the proxy target for a separately started backend. Vite stays on `5173`. `VITE_DEV_SERVER_URL` points the desktop shell at Vite during `dev:desktop`.

## Layout (`src/`)

| Area | Responsibility |
| --- | --- |
| `src/routes/` | Pages: setup, connect, home, libraries, search, title detail, `watch/$fileId`, settings |
| `src/components/videojs/` | Player + chrome + menus (`ui/menu-styles.ts` owns shared menu classes) |
| `src/components/server/` | Settings panels, preparation-cache UI, device management |
| `src/lib/` | Client helpers (`skip-segments.ts`, subtitle-label shim over `@flux/media-text`, play-card hook) |

## Notes

- `--no-ui` / `FLUX_NO_UI=1` on the server disables UI routes and assets; the API keeps running.
- Browser playback authenticates via HttpOnly session cookie (not Bearer) because `<video>` can't set headers.
- Verify with `bun run turbo run typecheck --filter=@flux/web` so Turbo generates the route tree before typechecking.
