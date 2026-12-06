# Flux Sync, self-hosted: the reference worker on Bun + SQLite.
# Build from the repository root (the service shares the protocol module):
#   docker build -f services/sync/Dockerfile -t flux-sync .
FROM oven/bun:1-alpine
WORKDIR /app
COPY packages/sync-client/src/protocol.ts packages/sync-client/src/protocol.ts
COPY packages/tsconfig/base.json packages/tsconfig/bun.json packages/tsconfig/
COPY services/sync/tsconfig.json services/sync/tsconfig.json
COPY services/sync/src services/sync/src
COPY services/sync/migrations services/sync/migrations
WORKDIR /app/services/sync
ENV NODE_ENV=production PORT=8787 DATA_DIR=/data
RUN mkdir -p /data && chown bun:bun /data
VOLUME ["/data"]
EXPOSE 8787
USER bun
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:8787/v1/info >/dev/null || exit 1
CMD ["bun", "src/selfhost.ts"]
