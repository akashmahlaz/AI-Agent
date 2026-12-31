# One image for the whole app: the Rust API also serves the TanStack Start
# SPA (LOVECODE_WEB_DIR), so there is no Node server in production.
# Build from the repo root:  docker build -f Dockerfile.app .

FROM node:22-bookworm-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web ./
# Same origin as the API, so the SPA calls relative paths.
ENV VITE_API_URL=
RUN npm run build

FROM rust:1-bookworm AS api
RUN apt-get update && apt-get install -y --no-install-recommends cmake && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY server/Cargo.toml server/Cargo.lock server/rust-toolchain.toml server/build.rs ./
COPY server/migrations ./migrations
COPY server/bench ./bench
COPY server/aws ./aws
COPY server/src ./src
COPY server/templates ./templates
RUN cargo build --release --locked

# What new apps run on (ops/kit.sh).
FROM node:22-bookworm-slim AS kit
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY ops/kit.sh ./ops/kit.sh
COPY server/templates ./server/templates
RUN bash ops/kit.sh /kit

# What agents need to work with: git, the sandbox, and the usual languages.
FROM node:22-bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates curl git bubblewrap openssl openssh-client \
        python3 python3-venv python3-pip build-essential ripgrep chromium \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -u 10001 lovecode \
    && mkdir -p /data/workspaces /app/local_uploads \
    && chown -R lovecode /data /app
WORKDIR /app
COPY --from=api /app/target/release/server /usr/local/bin/server
COPY --from=web /web/dist/client /app/web
COPY --from=kit /kit /app/kit
USER lovecode
ENV RUST_LOG=info \
    LOVECODE_MIGRATE=1 \
    LOVECODE_WEB_DIR=/app/web \
    LOVECODE_KIT_DIR=/app/kit \
    LOVECODE_API_BIND=0.0.0.0:8080 \
    LOVECODE_WORKSPACE_ROOT=/data/workspaces \
    CHROME_BIN=/usr/bin/chromium
EXPOSE 8080
CMD ["server"]
