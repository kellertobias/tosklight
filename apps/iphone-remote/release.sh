#!/usr/bin/env bash
# Publish a self-contained Xcode project. The owner selects a signing team when
# installing on their iPhone. The build runner never needs Apple credentials.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=tools/artifact-paths.sh
source "$root/tools/artifact-paths.sh"
light_init_artifact_paths "$root"

src="$root/apps/iphone-remote"
stage="$(mktemp -d "$LIGHT_TMP_DIR/iphone-release.XXXXXX")"
project="$stage/ToskLightRemote"
archive="tosklight-remote-iphone-xcode.zip"
mkdir -p "$project/Sources" "$project/Tests" "$LIGHT_RELEASE_DIR"
cp "$src"/Sources/*.swift "$project/Sources/"
cp "$src"/Tests/*.swift "$project/Tests/"
cp "$src/Info.plist" "$src/README.md" "$src/project.yml" "$root/LICENSE" "$project/"
cp -RL "$src/Assets.xcassets" "$project/"
bash "$src/group-icons.sh" "$project/GroupIcons.xcassets"
if [[ -n "${LIGHT_RELEASE_VERSION:-}" ]]; then
    [[ "$LIGHT_RELEASE_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 2
    sed -i '' "s/MARKETING_VERSION: .*/MARKETING_VERSION: $LIGHT_RELEASE_VERSION/" "$project/project.yml"
fi
(
    cd "$project"
    xcodegen generate
)
ditto -c -k --norsrc --keepParent "$project" "$stage/$archive"

# Build the extracted download so references back to the checkout fail here.
ditto -x -k "$stage/$archive" "$stage/extracted"
app="$stage/extracted/ToskLightRemote"
test -s "$app/Assets.xcassets/AppIcon.appiconset/AppIcon.png"
xcodebuild -quiet -project "$app/ToskLightRemote.xcodeproj" -scheme ToskLightRemote \
    -destination 'generic/platform=iOS' -configuration Release \
    -derivedDataPath "$LIGHT_ARTIFACTS_DIR/build/iphone/Release" CODE_SIGNING_ALLOWED=NO build

plist="$LIGHT_ARTIFACTS_DIR/build/iphone/Release/Build/Products/Release-iphoneos/ToskLightRemote.app/Info.plist"
test "$(plutil -extract CFBundleIdentifier raw "$plist")" = "de.tosklight.remote"

# Test the same non-UI sources without depending on an installed simulator runtime.
core="$stage/core"
mkdir -p "$core/Sources/ToskLightRemote" "$core/Tests/RemoteTests"
cp "$app"/Sources/{CommandState,Desk,Discovery,GestureMath,Patch,PatchImport}.swift "$core/Sources/ToskLightRemote/"
cp "$app"/Tests/*.swift "$core/Tests/RemoteTests/"
cat > "$core/Package.swift" <<'SWIFT'
// swift-tools-version: 5.10
import PackageDescription
let package = Package(name: "ToskLightRemote", platforms: [.macOS(.v14)], targets: [
    .target(name: "ToskLightRemote"),
    .testTarget(name: "RemoteTests", dependencies: ["ToskLightRemote"])
])
SWIFT
swift test --package-path "$core"
cp "$stage/$archive" "$LIGHT_RELEASE_DIR/$archive"
echo "Verified $LIGHT_RELEASE_DIR/$archive"
