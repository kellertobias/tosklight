#!/usr/bin/env bash
# The Xcode project references source in this checkout. Only build output is disposable.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
source "$root/tools/artifact-paths.sh"
light_init_artifact_paths "$root"
out="$LIGHT_ARTIFACTS_DIR/build/iphone"
mkdir -p "$out"
cp "$root/apps/iphone-remote/Info.plist" "$out/"
xcodegen generate --spec "$root/apps/iphone-remote/project.yml" --project "$out"
if [[ "${1:-}" == "--open" ]]; then
    open "$out/ToskLightRemote.xcodeproj"
fi
