#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
npm ci
npm run build
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp -R public functions worker migrations "$stage/"
cp cloudflare/wrangler.config.example.jsonc "$stage/wrangler.jsonc"
cli="$PWD/node_modules/.bin/wrangler"
cd "$stage"
"$cli" pages deploy public --project-name masato-mirror --branch main
