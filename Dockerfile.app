# One image for the whole app: the Rust API also serves the TanStack Start
# SPA (OPERON_WEB_DIR), so there is no Node server in production.
# Build from the repo root:  docker build -f Dockerfile.app .

FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web ./
# Same origin as the API, so the SPA calls relative paths.
ENV VITE_API_URL=
RUN npm run build

FROM rust:1-alpine AS api
RUN apk add --no-cache build-base cmake perl
WORKDIR /app
COPY server/Cargo.toml server/Cargo.lock server/rust-toolchain.toml ./
COPY server/migrations ./migrations
COPY server/src ./src
RUN cargo build --release --locked

FROM alpine:3
RUN apk add --no-cache ca-certificates \
    && adduser -D -u 10001 operon \
    && mkdir -p /data/workspaces /app/local_uploads \
    && chown -R operon /data /app
WORKDIR /app
COPY --from=api /app/target/release/server /usr/local/bin/server
COPY --from=web /web/dist/client /app/web
USER operon
ENV RUST_LOG=info \
    OPERON_WEB_DIR=/app/web \
    OPERON_API_BIND=0.0.0.0:8080 \
    OPERON_WORKSPACE_ROOT=/data/workspaces
EXPOSE 8080
CMD ["server"]
