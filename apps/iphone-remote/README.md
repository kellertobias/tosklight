# ToskLight Remote for iPhone

ToskLight Remote is a portrait SwiftUI control surface for iOS 17 and later. It connects to a running Control desk with remote support. It does not host a show or send DMX independently.

The app identifier is `de.tosklight.remote`. If you installed an earlier test build under a different identifier, pair the new app and save your offline patch again. Revoke the old pairing in Control.

## Build and run

Download [ToskLight Control and the iPhone project](https://tosklight.de/downloads/). Unzip the iPhone download on a Mac and open `ToskLightRemote.xcodeproj` in Xcode. Select your Apple development team in Signing & Capabilities, choose the device, and run the ToskLightRemote scheme. The ZIP includes the sources and icon. It requires no XcodeGen installation. Use Product → Test for the unit tests.

From a source checkout, install XcodeGen and run `apps/iphone-remote/project.sh --open` at the repository root. Regenerate after adding source files. Run `bash apps/iphone-remote/release.sh` to build and test the portable download.

## First connection

1. Open a show on the desktop and connect the iPhone to the same trusted lighting network.
2. In Control, use **Show → Connect Remote → Pair Remote**.
3. In Remote, allow Local Network access, name the phone, then choose **Scan pairing code**. You can also use **Choose QR image**. Treat a pairing code as a secret until redeemed or expired.
4. Check the desk and show in **Settings** before sending commands. Use matching releases for configured playback controls.

- **Command** shows how many Groups and individual Fixtures are selected. Tap **Desk command** to type, or use the keypad. **Prev**, **Highlight**, **Next** and **All** sit below the keypad. After stepping with **Prev** or **Next**, tap **All** to restore the complete selection in its original order. If Highlight is on, it returns to the entire selection.
- **Select** shows a scrollable Fixture table and a Group grid. Tap a Fixture to add or remove it. Tap a Group to replace the selection. Use the magnifying glass to search the current list. Dismiss the keyboard to keep the filter or close search to clear it. With a selection, tap the round **Presets** button at the bottom right and choose a family and Preset.
- **Focus** puts the stepping controls at the top. Hold just outside the centre of the aim pad to move slowly. Pull towards the edge for fast movement. Return to the centre or lift your finger to stop. **Fine ×0.1** reduces the rate. Drag the Dimmer vertically. On the beam diagram, drag the blue handles for Zoom and the amber handle for Focus.
- **Color** opens beside **Fine ×0.1** on a moving light. On a color fixture without aim or lens controls, the wheel sits beside the Dimmer. Drag clockwise from red at the top to change hue, then move outwards to increase saturation or use the **Saturation** fader. Tap **Color** for quick swatches and the desk’s available **White Blend**, **Temperature** and **Duv** faders. The Dimmer stays independent.
- **Fog** and **Fan** appear separately on **Focus** when the selected machine has those channels. Raising **Fog** can start output immediately. Check the stage before moving either fader.
- **Playback** shows each assignment by page, number and name. The buttons follow the desk configuration. Hold **Flash** or **Swap** for as long as needed, then release. Tap **Faders** to adjust the level and **Buttons** to switch back. Assignments with only one control type show it directly.
- **Settings** shows the connected desk and show, connection controls, **Patch** and **DIP calculator**.

The desk keeps its normal HTTP port local. Bonjour advertises `_tosklight._tcp` with role `desk`. Allow mDNS and private IPv4 traffic to the remote TLS port, normally TCP 25000. The QR carries the desk ID, certificate fingerprint, addresses, port and a short-lived single-use invitation. The app checks that certificate on both pairing and WebSocket connections. The phone stores the credential in device-only Keychain storage. Wake tries the saved address immediately and discovers matching desk IDs in parallel. The desk sends a fresh snapshot after connecting. No live gesture is queued for reconnect.

Open **Show → Connect Remote** on the desk to revoke a phone. Forgetting the desk on the phone removes its local credential. If the desk was reinstalled or its identity changed, revoke the old pairing if possible, forget the desk on the phone and pair again.

## Address fixtures with an iPhone

Choose **Patch** or **DIP calculator** in **Settings** or on the pairing screen. The patch and DIP calculator work without a desk connection. Browsing addresses and calculating switch positions leave the desk unchanged.

- To change a DMX address, choose **Live desk**, tap the address and enter the universe and start address. Tap **Apply** to update the desk. This changes live DMX routing immediately. Set the physical fixture to match. For a multi-patch or split fixture only the selected entry moves.
- Tap **Revert** beside the updated address to restore its previous assignment. Revert applies to the last accepted change for that entry during the connection. If the desk rejects a move, check for overlapping channels and refresh the live address. Saved copies are read-only. Use matching versions of Control and Remote for live editing.
- **Save offline** copies the connected desk’s patch onto the phone. Open **Saved on phone** to check the show name and save time. Save again after patch changes.
- **Open .show** reads an exported ToskLight show from Files. Download it to the phone before leaving Wi-Fi. Only the address list is saved. A successful import replaces the previous offline copy.
- Search by fixture number, name, model or address (for example `2.013`), or filter by universe. Only patched copies are shown. Separately addressed splits have their own entries. Unpatched fixtures have no switch setting.
- Tap an entry to see the universe, start address, channel range and DIP switches. **Previous** and **Next** follow the filtered list. The trash button removes the copy from the phone. Revoking the phone at the desk cannot erase an offline copy.

When connected, tap **Highlight** on a fixture’s address page to select it on the desk and turn on its temporary Highlight look. This can change live DMX. Copies and splits share the same logical fixture. **Previous** and **Next** only browse. Tap **Highlight** on another fixture to move the look, or **Highlight off** on the highlighted fixture to release it. The fixture stays selected. Closing the page leaves Highlight under desk control.

A saved address can control the desk only when the show and patch entry match. Use **Live desk** if the saved copy is out of date. To start Highlight, use a patched address with the desk unlocked and outside Blind or Preview.

For a loose fixture, choose **DIP calculator** and enter its start address. **+** and **−** step one address at a time. Follow the fixture’s ON marking. The top numbers identify switches 1–9 and the lower numbers show their weights. For address 13, turn on switches 1, 3 and 4 (1 + 4 + 8).

**Address** matches Control’s DMX view. Nine binary switches can represent values up to 511. Check the fixture manual for address 512 and any extra mode switches. Use **Address − 1** only if the fixture manual specifies that all switches off selects address 1.
