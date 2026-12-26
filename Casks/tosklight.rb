# frozen_string_literal: true

cask "tosklight" do
  version "1.15.0"
  sha256 "7dd553e2587de9f854170e2b7d1c56d3290eeca69f267d8fd2067a571405cc15"

  url "https://github.com/kellertobias/tosklight/releases/download/v#{version}/tosklight-bundle-macos_arm64.zip"
  name "ToskLight"
  name "ToskLight Control"
  name "ToskLight Architect"
  name "ToskLight Pixel"
  name "ToskLight Launcher"
  desc "Lighting control desk, CAD and visualizer, and media server"
  homepage "https://github.com/kellertobias/tosklight"

  auto_updates true
  depends_on arch: :arm64
  depends_on formula: "ffmpeg"
  depends_on :macos

  app "tosklight-bundle-macos_arm64/tosklight-desk-macos_arm64.app", target: "ToskLight Control.app"
  app "tosklight-bundle-macos_arm64/tosklight-architect-macos_arm64.app", target: "ToskLight Architect.app"
  app "tosklight-bundle-macos_arm64/tosklight-media-macos_arm64.app", target: "ToskLight Pixel.app"
  app "tosklight-bundle-macos_arm64/ToskLight Launcher.app"

  preflight_steps do
    run "/bin/bash",
        args:         [
          "{{staged_path}}/tosklight-bundle-macos_arm64/sign-macos-apps-locally.sh",
          "{{staged_path}}/tosklight-bundle-macos_arm64",
        ],
        print_stdout: true
  end

  caveats <<~EOS
    Installs ToskLight Launcher, Control, Architect (including its visualizer), and Pixel.
    Testing builds are signed locally and verified during installation.
    Valid Developer ID signatures are preserved. If macOS blocks an app, verify
    its source, then use System Settings > Privacy & Security > Open Anyway.
    FFmpeg and ffprobe are installed for Pixel media import.
  EOS
end
