#!/bin/sh
# Builds the personal instance into deploy/out: the web API, the scraper and the catalog builder for x86-64 Linux
# (Debian 12, built in Docker on any machine) and the static site. The scraper and the builder are what the server's
# own refresh runs (deploy/refresh.sh).
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
out="$root/deploy/out"
mkdir -p "$out"

# Nightly, like the repository's toolchain; bookworm, like the server, so the binary links against its glibc.
docker run --rm --platform linux/amd64 \
  -v "$root":/src \
  -v courses-cargo-registry:/usr/local/cargo/registry \
  -v courses-cargo-git:/usr/local/cargo/git \
  -v courses-target:/target \
  -e CARGO_TARGET_DIR=/target \
  -e CARGO_UNSTABLE_CODEGEN_BACKEND=true \
  -w /src \
  rustlang/rust:nightly-bookworm \
  sh -c 'cargo build --release --locked -p courses-web-api -p courses-scraper -p courses-index \
    && cp /target/release/courses-web-api /target/release/courses-scraper /target/release/courses-index /src/deploy/out/'

(cd "$root/sites/web" && deno task build)
rm -rf "$out/site"
cp -R "$root/sites/web/build" "$out/site"
echo "Built $out/courses-web-api, courses-scraper, courses-index and $out/site"
