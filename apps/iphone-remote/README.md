# ToskLight Remote for iPhone

ToskLight Remote is a portrait SwiftUI control surface for iOS 17 and later. It connects to a running Control desk with iPhone support. It does not host a show or send DMX independently.

## Build and run

Use a Mac with Xcode, the iOS SDK, and XcodeGen. From the repository root run `apps/iphone-remote/project.sh --open`. The script places the generated project under the repository build artifacts. Source lives in this directory. Regenerate the project after adding source files. For an iPhone, select your Apple development team in Signing & Capabilities, choose the device, and run the ToskLightRemote scheme. No team ID or profile is committed. Use Product → Test for the unit tests.

## First connection

1. Open a show on the desktop and connect the iPhone to the same trusted lighting network.
2. In Control, use **Show → iPhone Remote → Pair iPhone**.
3. In Remote, allow Local Network access, name the phone, then choose **Scan pairing code**. You can also use **Choose QR image**. Treat a pairing code as a secret until redeemed or expired.
4. Verify the desk and show names before sending commands. **Add** in Select extends the selection. With Add enabled, tap a selected fixture again to remove it. The Focus pad adjusts pan and tilt relative to the selection. Fine scales pad movement and step buttons. Sliders set absolute values. Playback controls target the displayed page and slot. Cue lists and timecode offer GO and OFF, Dynamics offer ON and OFF, and macros offer GO.

The desk keeps its normal HTTP port local. Bonjour advertises `_tosklight._tcp` with role `desk`. Allow mDNS and private IPv4 traffic to the remote TLS port, normally TCP 25000. The QR carries the desk ID, certificate fingerprint, addresses, port and a short-lived single-use invitation. The app checks that certificate on both pairing and WebSocket connections. The phone stores the credential in device-only Keychain storage. Wake tries the saved address immediately and discovers matching desk IDs in parallel. The desk sends a fresh snapshot after connecting. No live gesture is queued for reconnect.

Open **Show → iPhone Remote** on the desk to revoke a phone. Forgetting the desk on the phone removes its local credential. If the desk was reinstalled or its identity changed, revoke the old pairing if possible, forget the desk on the phone and pair again.
