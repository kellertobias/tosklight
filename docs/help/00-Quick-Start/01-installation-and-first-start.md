# Installation and First Start

## Desktop application

[Download the suite](https://tosklight.de/downloads/) for the computer that will run your show.
Each ZIP includes **ToskLight Launcher**, **Control** for programming lights, **Architect** for
CAD and visualization, **Pixel** for media playback, and a standalone Light server.
Extract the entire ZIP. Open the launcher and choose the application you want.

| Computer | Download | Open after extraction |
| --- | --- | --- |
| Apple Silicon Mac | `tosklight-bundle-macos_arm64.zip` | `ToskLight Launcher.app` |
| Windows x64 | `tosklight-bundle-windows_amd64.zip` | `ToskLight Launcher.exe` |
| Linux x86_64 | `tosklight-bundle-linux_amd64.zip` | `ToskLight Launcher` |
| Linux ARM64, including 64-bit Raspberry Pi OS | `tosklight-bundle-linux_arm64.zip` | `ToskLight Launcher` |

Control starts its own server. In **Desk Setup > Network & Inputs**, confirm that the active
server URL points to `127.0.0.1:5000` for the local desk.

## Windows and Linux

Keep the launcher in the top folder beside the application folders. Move the entire folder
to a writable location. A shortcut to the launcher lets you start any of the three apps.
If you also see individual installers, you can leave them alone when using the portable suite.

On Windows, use **Extract All** before opening the launcher. Launcher, Control and Architect
use the Microsoft Edge WebView2 Runtime. See `windows-first-start.txt` if it is missing.

On Linux, open a terminal in the extracted folder and run `./"ToskLight Launcher"`.
Use a graphical desktop with GTK 3 and WebKitGTK 4.1. See `linux-first-start.txt` for library
and permissions help. On a machine without a desktop, start the standalone server instead.

The launcher checks GitHub Releases on startup. Use **Check for updates** to check again.
When a newer launcher is available, choose **Update launcher** to download and verify
the suite ZIP, replace only the launcher and reopen it automatically. The application
folders and show data stay in place. Your shortcut keeps working. If the launcher
cannot write to the folder, move the suite to a writable location and try again.

**Update** on any product and **Download suite update** both download the entire ZIP
through your browser. Extract it to a fresh folder. Save your work and close the apps
before transferring show data. If a product folder contains
`portable.txt`, its `data` folder travels with it. Back up that data and your Pixel media
and settings before switching versions. Keep the previous folder until you have checked
your show in the new version.

## macOS installation

1. Expand the ZIP. For optional local signing of a testing build, open Terminal in the expanded folder and run `bash sign-macos-apps-locally.sh`.
2. Move all four apps together into Applications. Open **ToskLight Launcher** and choose Control, Architect or Pixel.
3. If macOS blocks a testing build, verify its download source, then open **System Settings > Privacy & Security**, choose **Open Anyway**, and confirm **Open**. On macOS Sequoia and later, Control-click does not bypass this approval.

Releases built with Apple distribution credentials are Developer ID signed and notarized.
Testing builds use ad-hoc signatures. The signing script preserves valid Developer ID signatures
and signs other recognized ToskLight apps locally. You can also pass a single app's path,
for example `bash sign-macos-apps-locally.sh "/Applications/ToskLight.app"`.
Local signing does not replace macOS approval.

The signing script does not remove quarantine or disable Gatekeeper. If it fails, verify the ZIP
against `report-checksums.txt` and use the newest release instead of overriding macOS security
checks. The archive also includes `macos-first-start.txt` beside the applications for offline
reference.

For a Homebrew installation of the complete suite, follow the
[Homebrew instructions on the downloads page](https://tosklight.de/downloads/#homebrew).
The `tosklight` cask installs Launcher, Control, Architect with its visualizer, and Pixel from a prebuilt
GitHub Release on Apple Silicon Macs. Homebrew also installs FFmpeg and ffprobe for Pixel imports.
Before installation, Homebrew signs testing builds locally and verifies all four apps and their
helpers. Valid Developer ID signatures are preserved. Rerun the Homebrew installation script to
refresh signatures on an existing installation, even if its version is unchanged.
The same macOS approval steps apply to testing builds installed through Homebrew.

## macOS launcher and updates

Keep **ToskLight Launcher** beside the product applications in Applications and pin only the
launcher in the Dock. Choose **ToskLight Control**, **ToskLight Architect**, or **ToskLight Pixel**
to open that application. The launcher quits after the application opens successfully. Each running
product has its own Dock icon. Click the pinned launcher icon again to reopen the chooser.

The launcher displays **Installed** and **Latest** versions for each product and checks GitHub
Releases when opened. Use **Check for updates** to check again. When versions differ, click the
product's **Update** link or **Update all ToskLight applications**. Either action installs the
complete matching suite, including the launcher. **Change log** opens that GitHub release's
notes in your default browser.

Save your work and quit Control, Architect and Pixel before updating. The launcher checks
the download and each app’s signature, automatically signs testing builds locally, and preserves
valid Developer ID signatures. **Cancel** is available until installation begins.

The launcher shows progress as it replaces the three products and then itself. If installation
fails, it restores the previous apps or lists the backups that need attention. Shows, libraries
and desk settings stay in their existing data folders.

If macOS blocks reopening **after installation**, the new apps stay installed. Quit the old
launcher and open **ToskLight Launcher** at the path shown in the message. Follow the macOS
approval steps above if prompted. If an older launcher closed before installing anything,
check **Installed** against **Latest** and install the complete ZIP if the old version remains.

If the Applications folder is not writable, use Homebrew to update, or move the complete suite
to your own Applications folder. Local signature verification and macOS first-open approval remain
separate checks.

## Media import and hardware controls

Pixel media import requires separately installed, working `ffmpeg` and `ffprobe` executables. These
dependencies are not included in the application downloads. Existing playback and application
startup checks do not prove that importing new media is available on a machine without them.

Choose **ToskLight Pixel** in the launcher to start Pixel on the first display. Before the
first valid DMX frame it shows the browser address and projector-alignment marks. On macOS, its
persistent configuration and library live under Application Support.

Use the separate **ToskLight Hardware Controls** application for an attached control surface when
it is included in the release. Choose **OSC** for an on-screen surface over the network, or
**Native Hardware** for a configured attached device. Native mode mirrors device feedback and
dims its on-screen controls. Set **Desk HTTP port** in Settings if Control uses a port other than
5000. The selected mode is remembered.

## Standalone server and browser desk

Open the `tosklight-headless-<platform>` folder in the extracted ZIP and start the executable of the same name with a writable data directory. Open the displayed address in a supported browser. Use `--bind 0.0.0.0:5000` only on a trusted lighting network.

When the server is reachable over a LAN, set `LIGHT_DESK_TOKEN` before starting it. Browser and API clients must then send that shared desk token. Every connected surface operates the same desk and Programmer.

## First-start checklist

- Desk Setup reports a connected server and the expected active show.
- A new show can be created and appears in the show library.
- The correct physical screens are assigned.
- OSC, native extensions, Art-Net, and sACN are disabled until intentionally configured.
- The DMX view reports the expected frame rate with no send errors.
- A named revision can be created and loaded as a separate autosaved copy before real programming begins, without rewinding the original show's Latest Autosave.

Continue with [Architect](../10-ToskLight-Architect/index.md) to plan the rig, or [Control setup](../20-ToskLight-Control/10-Show-Setup/index.md) to work directly at the desk.

The source and distribution terms are in the [ToskLight repository](https://github.com/kellertobias/tosklight), the [Community License](https://github.com/kellertobias/tosklight/blob/main/LICENSE), and the [third-party notices](https://kellertobias.github.io/tosklight/third-party-licenses.html).
