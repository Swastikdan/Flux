# syntax=docker/dockerfile:1

FROM oven/bun:1.4.4 AS web-build
WORKDIR /src
COPY package.json bun.lock ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/api-client/package.json packages/api-client/
COPY packages/local-library/package.json packages/local-library/
COPY packages/media-core/package.json packages/media-core/
COPY packages/media-text/package.json packages/media-text/
COPY packages/sync-client/package.json packages/sync-client/
COPY packages/tsconfig/package.json packages/tsconfig/
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile --filter @flux/web --ignore-scripts

COPY apps/web/ apps/web/
COPY packages/api-client/src/ packages/api-client/src/
COPY packages/media-core/src/ packages/media-core/src/
COPY packages/media-core/spec/ packages/media-core/spec/
COPY packages/media-text/src/ packages/media-text/src/
COPY packages/tsconfig/ packages/tsconfig/
COPY scripts/precompress-web.ts scripts/
RUN bun --bun run --filter @flux/web build

FROM rust:1.97-trixie AS server-build
WORKDIR /src
COPY apps/server/Cargo.toml apps/server/Cargo.lock apps/server/
COPY apps/server/src/ apps/server/src/
COPY apps/server/migrations/ apps/server/migrations/
COPY packages/media-core/Cargo.toml packages/media-core/
COPY packages/media-core/src/ packages/media-core/src/
COPY packages/media-core/spec/ packages/media-core/spec/
ARG TARGETARCH
RUN --mount=type=cache,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,id=flux-server-target-${TARGETARCH},target=/src/apps/server/target,sharing=locked \
    cargo build --locked --release --manifest-path apps/server/Cargo.toml && \
    install -D apps/server/target/release/flux-server /out/flux-server

FROM debian:trixie-slim
RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates curl ffmpeg && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd --gid 10001 flux && \
    useradd --uid 10001 --gid flux --home-dir /data --no-create-home flux && \
    install -d -o flux -g flux /data /data/logs && \
    mkdir -p /media
ENV PORT=8765 FLUX_DATA_DIR=/data FLUX_LOG_DIR=/data/logs
COPY --from=server-build /out/flux-server /opt/flux/flux-server
COPY --from=web-build /src/dist/web/ /opt/flux/web/
USER flux
EXPOSE 8765
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s CMD curl --fail --silent --max-time 4 "http://127.0.0.1:${PORT}/api/server/status" >/dev/null
ENTRYPOINT ["/opt/flux/flux-server"]
