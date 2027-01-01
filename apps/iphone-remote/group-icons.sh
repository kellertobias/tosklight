#!/usr/bin/env bash
# Package the same vector catalog as the desktop. Generate only inside the build tree.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
dest="$1"
mkdir -p "$dest"
printf '%s\n' '{"info":{"author":"xcode","version":1}}' > "$dest/Contents.json"
for src in "$root"/assets/icons/*/*.svg; do
    [[ "$src" == *.expanded.svg ]] && continue
    key="${src#*/assets/icons/}"
    item="$dest/group-${key%/*}-$(basename "$key" .svg).imageset"
    mkdir -p "$item"
    cp "$src" "$item/icon.svg"
    printf '%s\n' '{"images":[{"filename":"icon.svg","idiom":"universal"}],"info":{"author":"xcode","version":1},"properties":{"template-rendering-intent":"template"}}' > "$item/Contents.json"
done
