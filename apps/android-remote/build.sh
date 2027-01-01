#!/usr/bin/env bash
# Build the unsigned release on every branch. Only the main release job signs it.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
source "$root/tools/artifact-paths.sh"
light_init_artifact_paths "$root"
mkdir -p "$LIGHT_TMP_DIR"
cd "$root/apps/android-remote"
./gradlew --project-cache-dir "$LIGHT_ARTIFACTS_DIR/cache/android/gradle" \
    --no-daemon --max-workers=4 --console=plain testReleaseUnitTest lintRelease assembleRelease
