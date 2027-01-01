#!/usr/bin/env bash
# No Gradle or application code is executed with access to the release key.
set -euo pipefail
umask 077
root="$(cd "$(dirname "$0")/../.." && pwd)"
source "$root/tools/artifact-paths.sh"
light_init_artifact_paths "$root"
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK directory}"
: "${ANDROID_KEYSTORE_PASSWORD:?A release signing password is required}"
: "${LIGHT_RELEASE_VERSION:?A release version is required}"
tools="$ANDROID_HOME/build-tools/36.0.0"
mkdir -p "$LIGHT_TMP_DIR" "$LIGHT_RELEASE_DIR"
work="$(mktemp -d "$LIGHT_TMP_DIR/android-sign.XXXXXX")"
trap 'rm -rf "$work"' EXIT
if [[ -n "${ANDROID_KEYSTORE_BASE64:-}" ]]; then
    printf %s "$ANDROID_KEYSTORE_BASE64" | base64 --decode > "$work/key.p12"
    unset ANDROID_KEYSTORE_BASE64
    ANDROID_KEYSTORE_PATH="$work/key.p12"
fi
: "${ANDROID_KEYSTORE_PATH:?Supply the Android release keystore}"
input="$LIGHT_ARTIFACTS_DIR/build/android/outputs/apk/release/ToskLightRemote-release-unsigned.apk"
output="$work/tosklight-remote-android.apk"
"$tools/zipalign" -c -P 16 4 "$input"
"$tools/apksigner" sign --ks "$ANDROID_KEYSTORE_PATH" --ks-key-alias tosklight-remote \
    --ks-pass env:ANDROID_KEYSTORE_PASSWORD --v4-signing-enabled false --out "$output" "$input"
unset ANDROID_KEYSTORE_PASSWORD
"$tools/apksigner" verify --verbose --print-certs "$output" > "$work/cert"
grep -Fx 'Signer #1 certificate SHA-256 digest: fd04fe2e20d535d02c3d191860faf16fb3e7258942edee1def64895866eb946c' "$work/cert"
"$tools/aapt" dump badging "$output" > "$work/manifest"
grep -F "package: name='de.tokenet.tosklight.remote'" "$work/manifest" | grep -F "versionName='$LIGHT_RELEASE_VERSION'"
grep -F "launchable-activity: name='de.tokenet.tosklight.remote.MainActivity'" "$work/manifest"
if grep -q '^application-debuggable' "$work/manifest"; then exit 1; fi
mv "$output" "$LIGHT_RELEASE_DIR/"
