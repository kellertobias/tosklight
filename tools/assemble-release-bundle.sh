#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SLUG="${1:-}"
VERSION="${2:-}"
COMPONENTS="${3:-}"
OUTPUT="${4:-}"

if [[ -z "$SLUG" || -z "$VERSION" || -z "$COMPONENTS" || -z "$OUTPUT" ]]; then
  echo "usage: assemble-release-bundle.sh SLUG VERSION COMPONENTS_DIR OUTPUT_DIR" >&2
  exit 2
fi

source "$ROOT/tools/artifact-paths.sh"
light_init_artifact_paths "$ROOT"
mkdir -p "$OUTPUT" "$LIGHT_TMP_DIR"
COMPONENTS="$(cd "$COMPONENTS" && pwd)"
OUTPUT="$(cd "$OUTPUT" && pwd)"
stage_root="$(mktemp -d "$LIGHT_TMP_DIR/release-bundle.XXXXXX")"
trap 'rm -rf -- "$stage_root"' EXIT

asset_slug="${SLUG//-/_}"
bundle="$stage_root/tosklight-bundle-$asset_slug"
mkdir -p "$bundle"
# Portable companion configuration for the shipped default show; operator Pixel settings stay separate.
cp -R "$ROOT/assets/demo-media" "$bundle/demo-media"

extract_archive() {
  local archive="$1"
  local destination="$2"
  mkdir -p "$destination"
  if [[ "${RUNNER_OS:-}" == "Windows" ]]; then
    7z x -y -o"$(cygpath -w "$destination")" "$archive" >/dev/null
  elif [[ "$SLUG" == "macos-arm64" ]]; then
    ditto -x -k "$archive" "$destination"
  else
    unzip -q "$archive" -d "$destination"
  fi
}

single_directory() {
  local directory="$1"
  find "$directory" -mindepth 1 -maxdepth 1 -type d -print -quit
}

headless_unpack="$stage_root/headless"
extract_archive "$COMPONENTS/light-headless-$VERSION-$SLUG.zip" "$headless_unpack"
headless="$bundle/tosklight-headless-$asset_slug"
mv "$(single_directory "$headless_unpack")" "$headless"
if [[ -f "$headless/light-headless.exe" ]]; then
  mv "$headless/light-headless.exe" "$headless/tosklight-headless-$asset_slug.exe"
else
  mv "$headless/light-headless" "$headless/tosklight-headless-$asset_slug"
fi

media_unpack="$stage_root/media"
media_archive="$COMPONENTS/tosklight-media-$VERSION-$SLUG.zip"
if [[ "$SLUG" == windows-amd64 ]]; then
  media_archive="$COMPONENTS/tosklight-media-portable-$VERSION-$SLUG.zip"
fi
extract_archive "$media_archive" "$media_unpack"
media="$bundle/tosklight-media-$asset_slug"
media_component="$(single_directory "$media_unpack")"

case "$SLUG" in
  macos-arm64)
    mv "$media_component/ToskLight Pixel.app" "$bundle/tosklight-media-$asset_slug.app"
    desk_unpack="$stage_root/desk"
    extract_archive "$COMPONENTS/tosklight-$VERSION-macos-arm64.zip" "$desk_unpack"
    mv "$desk_unpack/ToskLight.app" "$bundle/tosklight-desk-$asset_slug.app"

    previz_unpack="$stage_root/previz"
    extract_archive "$COMPONENTS/tosklight-viz-$VERSION-macos-arm64.zip" "$previz_unpack"
    mv "$previz_unpack/ToskLight Architect.app" "$bundle/tosklight-architect-$asset_slug.app"
    bash "$ROOT/tools/bundle-launcher-macos.sh" "$bundle" "$VERSION" arm64
    cp "$ROOT/docs/release/macos-first-start.txt" "$bundle/"
    cp "$ROOT/tools/sign-macos-apps-locally.sh" "$bundle/"
    chmod +x "$bundle/sign-macos-apps-locally.sh"
    codesign --verify --deep --strict --verbose=2 "$bundle/tosklight-desk-$asset_slug.app"
    codesign --verify --deep --strict --verbose=2 "$bundle/tosklight-architect-$asset_slug.app"
    codesign --verify --deep --strict --verbose=2 "$bundle/tosklight-media-$asset_slug.app"
    codesign --verify --deep --strict --verbose=2 "$bundle/ToskLight Launcher.app"
    ;;
  windows-amd64)
    cp "$COMPONENTS/suite-launcher.exe" "$bundle/ToskLight Launcher.exe"
    mv "$media_component" "$media"
    cp "$COMPONENTS/tosklight-media-$VERSION-windows-amd64-setup.exe" \
      "$bundle/tosklight-media-$asset_slug-setup.exe"
    cp "$COMPONENTS/tosklight-$VERSION-windows-amd64-setup.exe" \
      "$bundle/tosklight-desk-$asset_slug-setup.exe"
    desk_unpack="$stage_root/desk-portable"
    extract_archive \
      "$COMPONENTS/tosklight-desk-portable-$VERSION-windows-amd64.zip" "$desk_unpack"
    mv "$(single_directory "$desk_unpack")" "$bundle/tosklight-desk-$asset_slug"
    cp "$ROOT/docs/release/windows-first-start.txt" "$bundle/"
    ;;
  linux-amd64|linux-arm64)
    cp "$COMPONENTS/suite-launcher" "$bundle/ToskLight Launcher"
    mv "$media_component" "$media"
    mv "$media/media-server" "$media/tosklight-media-$asset_slug"
    if [[ "$SLUG" == linux-amd64 ]]; then
      cp "$COMPONENTS/tosklight-$VERSION-linux-amd64.AppImage" \
        "$bundle/tosklight-desk-$asset_slug.AppImage"
      cp "$COMPONENTS/tosklight-$VERSION-linux-amd64.deb" \
        "$bundle/tosklight-desk-$asset_slug.deb"
    fi
    cp "$ROOT/docs/release/linux-first-start.txt" "$bundle/"
    ;;
  *)
    echo "error: unsupported release bundle slug: $SLUG" >&2
    exit 2
    ;;
esac

if [[ "$SLUG" != macos-arm64 ]]; then
  printf '%s\n' "$VERSION" > "$bundle/suite-version.txt"
  previz_unpack="$stage_root/previz"
  extract_archive "$COMPONENTS/tosklight-architect-$VERSION-$SLUG.zip" "$previz_unpack"
  previz="$bundle/tosklight-architect-$asset_slug"
  mv "$(single_directory "$previz_unpack")" "$previz"
  cp -R "$headless/fixture-library" "$previz/fixture-library"
  mkdir -p "$previz/demo-show"
  cp "$COMPONENTS/demo.show" "$previz/demo-show/demo-show.show"
  if [[ "$SLUG" == windows-amd64 ]]; then
    mv "$previz/viz-editor.exe" "$previz/ToskLight Architect.exe"
  else
    # Both desktop products supervise helpers by literal filename beside the executable.
    desk="$bundle/tosklight-desk-$asset_slug"
    mkdir -p "$desk"
    cp "$COMPONENTS/light-desktop" "$previz/light-headless" "$previz/viz-renderer" "$desk/"
    cp -R "$headless/fixture-library" "$desk/fixture-library"
    cp "$ROOT/docs/release/portable.txt" "$desk/portable.txt"
  fi
fi

node "$ROOT/tools/verify-suite-bundle.mjs" "$SLUG" "$bundle" "$VERSION"

archive="$OUTPUT/tosklight-bundle-$asset_slug.zip"
if [[ "$SLUG" == "macos-arm64" ]]; then
  ditto -c -k --sequesterRsrc --keepParent "$bundle" "$archive"
elif [[ "${RUNNER_OS:-}" == "Windows" ]]; then
  (cd "$stage_root" && 7z a -tzip "$archive" "$(basename "$bundle")" >/dev/null)
else
  (cd "$stage_root" && zip -q -r "$archive" "$(basename "$bundle")")
fi
