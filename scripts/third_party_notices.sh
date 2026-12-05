#!/bin/sh
set -eu

root="$(cd "$(dirname "$0")/.." && pwd)"
out="$(cd "$(dirname "${1:-.}")" && pwd)/$(basename "${1:-THIRD_PARTY_NOTICES.txt}")"
app="${2:-app}"
npm_notices="$(mktemp)"
trap 'rm -f "$npm_notices"' EXIT
cd "$root"

cargo about generate --manifest-path "$app/src-tauri/Cargo.toml" -c "$app/src-tauri/about.toml" -o "$out" "$app/src-tauri/about.hbs"
npx generate-license-file -c scripts/glf.json --input "$app/package.json" --input packages/mid-ui/package.json --output "$npm_notices" --overwrite
cat "$npm_notices" >> "$out"
