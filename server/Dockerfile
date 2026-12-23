# Stage 1: build the API (static musl binary, rustls, no OpenSSL).
FROM rust:1-alpine AS builder
RUN apk add --no-cache build-base cmake perl
WORKDIR /app
COPY Cargo.toml Cargo.lock* rust-toolchain.toml ./
COPY migrations ./migrations
COPY src ./src
RUN cargo build --release --locked

# Stage 2: minimal runtime image.
FROM alpine:3
RUN apk add --no-cache ca-certificates \
    && mkdir -p /data/workspaces /app/local_uploads
WORKDIR /app
COPY --from=builder /app/target/release/server /usr/local/bin/server
EXPOSE 8080
ENV RUST_LOG=info
CMD ["server"]
