#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

base="${1:-}"
frontend=false
rust=false
einvoice=false
android=()
android_dirs=()
for path in app/src-tauri/gen/android apps/*/src-tauri/gen/android; do
  [ -d "$path" ] && android_dirs+=("${path%/src-tauri/gen/android}")
done

everything() {
  frontend=true
  rust=true
  einvoice=true
  android=("${android_dirs[@]}")
}

if [ -z "$base" ] || ! git cat-file -e "$base^{commit}" 2>/dev/null; then
  everything
else
  files="$(git diff --name-only --no-renames "$base" HEAD)"
  while IFS= read -r file; do
    case "$file" in
      "" | *.md | LICENSE | docs/* | apps/*/docs/*) ;;
      .github/ISSUE_TEMPLATE/* | .github/FUNDING.yml | .husky/* | .idea/* | .run/* | .editorconfig) ;;
      .github/workflows/data.yml | .github/workflows/release.yml | .github/workflows/site.yml | .github/workflows/updates.yml) ;;
      site/* | packages/*) frontend=true ;;
      crates/*)
        rust=true
        einvoice=true
        android=("${android_dirs[@]}")
        ;;
      app/src-tauri/* | apps/*/src-tauri/*)
        rust=true
        dir="${file%%/src-tauri/*}"
        [[ "$file" == */src-tauri/data/* ]] && frontend=true
        [ "$dir" = apps/midnight ] && einvoice=true
        [ -d "$dir/src-tauri/gen/android" ] && android+=("$dir")
        ;;
      app/* | apps/*) frontend=true ;;
      *) everything ;;
    esac
  done <<< "$files"
fi

list="$(printf '%s\n' ${android[@]+"${android[@]}"} | sort -u | jq -Rsc 'split("\n") | map(select(. != ""))')"
printf 'frontend=%s\nrust=%s\neinvoice=%s\nandroid=%s\n' "$frontend" "$rust" "$einvoice" "$list"
