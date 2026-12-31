# ToskLight Remote for iPhone

ToskLight Remote is a portrait SwiftUI control surface for iOS 17 and later. It connects to a running Control desk with iPhone support. It does not host a show or send DMX independently.

## Build and run

Download [ToskLight Control and the iPhone project](https://tosklight.de/downloads/). Unzip the iPhone download on a Mac and open `ToskLightRemote.xcodeproj` in Xcode. Select your Apple development team in Signing & Capabilities, choose the device, and run the ToskLightRemote scheme. The ZIP includes the sources and icon. It requires no XcodeGen installation. Use Product → Test for the unit tests.

From a source checkout, install XcodeGen and run `apps/iphone-remote/project.sh --open` at the repository root. Regenerate after adding source files. Run `bash apps/iphone-remote/release.sh` to build and test the portable download.

## First connection

1. Open a show on the desktop and connect the iPhone to the same trusted lighting network.
2. In Control, use **Show → iPhone Remote → Pair iPhone**.
3. In Remote, allow Local Network access, name the phone, then choose **Scan pairing code**. You can also use **Choose QR image**. Treat a pairing code as a secret until redeemed or expired.
4. Verify the desk and show names before sending commands. **Add** in Select extends the selection. With Add enabled, tap a selected fixture again to remove it. The Focus pad adjusts pan and tilt relative to the selection. Fine scales pad movement and step buttons. Sliders set absolute values. Playback controls target the displayed page and slot. Cue lists and timecode offer GO and OFF, Dynamics offer ON and OFF, and macros offer GO.

The desk keeps its normal HTTP port local. Bonjour advertises `_tosklight._tcp` with role `desk`. Allow mDNS and private IPv4 traffic to the remote TLS port, normally TCP 25000. The QR carries the desk ID, certificate fingerprint, addresses, port and a short-lived single-use invitation. The app checks that certificate on both pairing and WebSocket connections. The phone stores the credential in device-only Keychain storage. Wake tries the saved address immediately and discovers matching desk IDs in parallel. The desk sends a fresh snapshot after connecting. No live gesture is queued for reconnect.

Open **Show → iPhone Remote** on the desk to revoke a phone. Forgetting the desk on the phone removes its local credential. If the desk was reinstalled or its identity changed, revoke the old pairing if possible, forget the desk on the phone and pair again.

## Address fixtures with an iPhone

Tap **DMX** on the phone. The patch and DIP calculator work without a desk connection. Browsing addresses and calculating switch positions leave the desk unchanged.

- **Save offline** copies the connected desk’s patch onto the phone. Open **Saved on phone** to check the show name and save time. Save again after patch changes.
- **Open .show** reads an exported ToskLight show from Files. Download it to the phone before leaving Wi-Fi. Only the address list is saved. A successful import replaces the previous offline copy.
- Search by fixture number, name, model or address (for example `2.013`), or filter by universe. Copies and separately addressed splits have their own entries. Unpatched fixtures have no switch setting.
- Tap an entry to see the universe, start address, channel range and DIP switches. **Previous** and **Next** follow the filtered list. The trash button removes the copy from the phone. Revoking the phone at the desk cannot erase an offline copy.

When connected, tap **Highlight** on a fixture’s address page to select it on the desk and turn on its temporary Highlight look. This can change live DMX. Copies and splits share the same logical fixture. **Previous** and **Next** only browse. Tap **Highlight** on another fixture to move the look, or **Highlight off** on the highlighted fixture to release it. The fixture stays selected. Closing the page leaves Highlight under desk control.

A saved address can control the desk only when the show and patch entry match. Use **Live desk** if the saved copy is out of date. To start Highlight, use a patched address with the desk unlocked and outside Blind or Preview.

For a loose fixture, choose **DIP calculator** and enter its start address. **+** and **−** step one address at a time. Follow the fixture’s ON marking. The top numbers identify switches 1–9 and the lower numbers show their weights. For address 13, turn on switches 1, 3 and 4 (1 + 4 + 8).

**Address** matches Control’s DMX view. Nine binary switches can represent values up to 511. Check the fixture manual for address 512 and any extra mode switches. Use **Address − 1** only if the fixture manual specifies that all switches off selects address 1.
