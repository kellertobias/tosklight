# Hardware bridge API

A native extension connects a physical controller or sensor to ToskLight. The host supervises an executable package and exchanges typed messages through a private framed channel. An OSC surface uses the separate [OSC interface](02-osc.md).

An extension declares its controls and capabilities. Installation bindings map those controls to desk actions, including programmer keys, encoders, navigation, and playbacks. The host supplies authoritative feedback and owns the desk state. A reconnect starts from a complete feedback snapshot.

Packages must match the installation's approval and device identity before they run. Ordinary device connection and health checks are covered in [Native extensions](../20-ToskLight-Control/10-Show-Setup/08-native-extensions.md).

## Using Hardware Controls

After a ToskLight update, start the updated desk server as usual. It automatically refreshes
the active bindings for your enabled, approved Native Simulator. You only need to install
the simulator once. Your desk assignment, relay address and custom mappings stay in place.
Controls you left unbound stay unbound. On older installations the standard RATE knobs now
set BPM for Speed Groups A–E.

Switch to Native Simulator and wait for the desk to report the page, button lamps and fader
positions. If the simulator stays disconnected, check **Network & Inputs > Control & server >
Native extensions** on the desk. A missing, disabled or changed package still needs attention.

Tap PRELOAD to enter Preload or run GO. Hold it to inspect the pending changes. Hold GRP to open
Groups and Shift+GRP to open Fixtures. Hold REC for Record options or Shift+REC for Update options.
A short REC also arms the encoder family buttons for recording selected-head defaults.
Use the encoder hold switch for secondary adjustments. A click presses the encoder once.

The [native-extension SDK](https://github.com/kellertobias/tosklight/blob/main/docs/engineering/native-extension-sdk.md) defines manifests, framing, handshake, controls, feedback, telemetry, timecode, and lifecycle. It also states the protocol's draft status and provides conformance commands and simulator examples. Built-in USB DMX output is separate from this hardware-input API.
