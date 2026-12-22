# Native extension SDK and conformance guide

This is the external implementer reference for the draft ToskLight native-extension protocol.
The protocol remains draft until the Windows runtime proof tracked separately from TL-66 passes.
An extension is a supervised executable package, not a dynamic library, browser plugin, or public
HTTP/OSC client.

The normative Rust data types, validation, and bounded frame codec live in
`crates/light/contracts/extensions`. The host/package implementation lives in
`crates/light/adapters/extensions`. External implementations may use any native language as long as
they reproduce the wire and lifecycle rules below.

## Package layout and approval

One immediate child of the effective Extensions folder is one package:

```text
com.example.surface/
  extension.json
  bin/surface-macos-aarch64
  bin/surface-windows-x86_64.exe
  LICENSE
```

`extension.json` is strict schema version 1. It declares a reverse-DNS `id`, semantic package
version, vendor/licence, protocol and host-API ranges, every package file with its lowercase
SHA-256 digest, one executable per supported OS/architecture, capabilities, logical controls,
telemetry channels, device matches, feedback features, multiplicity, and input-rate limits. Paths
must be relative normal components. Symlinks, unlisted files, missing files, duplicate IDs, digest
mismatches, unsupported targets, and unknown fields reject the package before execution.

The installation-owned `extensions.json` is separate from shows. It contains:

- `version: 1`;
- `approved_packages`, mapping the exact manifest ID to its current package digest; and
- `instances`, each with a stable local ID, extension ID, enabled flag, logical desk ID/alias,
  optional stable device identity, extension settings, and `control_bindings`.

A changed digest is unapproved until the file explicitly names the new digest. Missing or malformed
configuration never prevents ToskLight readiness; it prevents affected launches and appears in
diagnostics. Never bind a device by a transient `/dev/tty*` or COM number when a serial or other
stable identity exists. One physical identity has one owner.

## Private framed channel

The host launches the selected executable with an opaque credential in its environment, not its
arguments. Standard input and output carry messages; standard error is bounded diagnostic text.
Each frame is:

```text
payload_length:u32-be | UTF-8 JSON payload
```

The maximum payload is 1 MiB. Every envelope carries the draft numeric protocol version and a
strictly increasing direction-local sequence. Unknown optional JSON fields are tolerated; an
unknown required capability or unsupported protocol major is rejected.

Handshake order is fixed:

1. host sends `HostHello` with a fresh per-launch challenge;
2. extension sends `ExtensionHello` with the exact extension ID, configured instance ID, approved
   package digest, capability set, and credential-derived challenge response;
3. host validates identity, digest, protocol/API compatibility, and exact capabilities;
4. host sends `Configure`, including the logical desk, settings, control bindings, telemetry
   declarations, and complete authoritative feedback snapshot; and
5. extension applies that snapshot before processing device input and may send a `Health` report
   with `ready` status. There is no separate `Ready` message and the host does not wait for one.

No input, telemetry, timecode, or feedback delta is valid before this sequence completes. A
deadline, malformed/oversized frame, sequence error, invalid identity, stalled pipe, or queue
overflow faults only this child. Restarts use bounded exponential backoff and a new challenge and
snapshot. Shutdown is requested gracefully, then the child is killed and reaped after the bounded
deadline.

## Control-surface capability

Manifest control IDs describe device-facing logical controls; installation `control_bindings` map
them to host-owned canonical intents. The supported intent families are Programmer keys,
modifiers, navigation, Highlight, encoders, current-page and explicit-page Playbacks, Speed Groups,
Grand Master, Blackout, and shared desk commands. Extensions may not supply an OSC path, HTTP route,
show object, user ID, or raw command string.

Inputs use one instance-wide monotonic `input_id`, an optional device timestamp, and exactly one of:

- button press or release;
- absolute normalized value from `0.0` through `1.0`; or
- non-zero relative delta.

The host rejects stale/duplicate IDs, undeclared controls, impossible values, and value/intent type
mismatches. It supplies the desk and `extension` action source and invokes the same application
services or desk-local event transport used by the software and attached hardware. Current-page
and explicit-page Playback addresses remain distinct.

Feedback is host authority. The initial full snapshot and every replacement snapshot have a
monotonic revision. Ordered deltas name their base and resulting revisions. Each control state can
carry availability, enabled/selected/warning/error, off/dim/on/slow-blink/fast-blink lamp state,
semantic colour plus resolved RGB, normalized motor/ring value, ring style, and short text. On
reconnect or overflow, discard local guesses and replace them from the next full snapshot.

Device degradation is deterministic: RGB hardware uses resolved RGB; indexed-colour hardware maps
that RGB to its fixed palette using a stable nearest-colour rule; monochrome hardware maps active
colour to on/dim/blink without inventing Cue or Programmer state. The extension translates feedback
to device packets but never calculates page, Playback, Programmer, Highlight, or output state.

## Telemetry and timecode capabilities

A telemetry declaration names a stable channel ID, label, quantity, explicit unit, value kind,
inclusive numeric bounds where applicable, precision, expected interval, and allowed quality
flags. Samples carry a monotonic sample ID, channel ID, source/device timestamp when available,
typed value, and quality. Host receive time is assigned by the host. Undeclared, mismatched,
non-finite, out-of-range, duplicate, or non-monotonic samples are rejected or counted invalid;
history and logs are bounded. Missing sequence numbers, excess rate, reported stale quality, and
elapsed expected intervals appear in health. Telemetry never enters the engine or DMX scheduler.

A package with only `timecode_source` may publish normalized SMPTE fields and cannot invoke controls
or telemetry. The host validates frame bounds and sequence/time monotonicity, then enters the
existing timecode priority, loss, and fallback router with the extension instance as source.

Macros, MQTT, real controller packages, and real sensor packages are outside this SDK. Macro code
does not receive process, USB, HID, serial, MIDI, filesystem, or socket access through an extension.

## Conformance commands

From the ToskLight repository root:

```sh
cargo test -p light-extensions-contract --locked
cargo test -p light-extensions-host --test supervised_child --locked
cargo clippy -p light-extensions-contract -p light-extensions-host --all-targets --locked -- -D warnings
```

The portable synthetic child in `crates/light/adapters/extensions/tests/support` is the executable
example. Its test modes cover authenticated handshake, snapshot-before-delta ordering, typed
control and telemetry, malformed and oversized frames, stale/lost/excess-rate samples, crash and
restart recovery, bounded queues/logs, and graceful or forced shutdown. External repositories
should port these cases against their codec and run them on every supported OS/architecture.

For the production Hardware Controls simulator, the host package also builds
`tl-hardware-simulator-extension`. Once supervised and configured, it listens only on loopback at
`127.0.0.1:49152`. Override that endpoint with the instance setting `relay_address` or the
`TOSKLIGHT_HARDWARE_SIMULATOR_RELAY_ADDR` environment variable. Non-loopback addresses are
rejected. The TCP relay is UTF-8 JSON Lines and accepts typed inputs, never OSC paths:

```json
{"type":"control_input","control":{"kind":"button","control_id":"page-playback-1-button-1","pressed":true}}
{"type":"control_input","control":{"kind":"absolute","control_id":"page-playback-1-fader","value":0.75}}
{"type":"control_input","control":{"kind":"relative","control_id":"encoder-1-turn","delta":-1},"occurred_at_micros":123456}
```

The child assigns monotonic `input_id` and native-protocol frame sequence values. It rejects
unbound controls and values that do not match their configured canonical intent. Each relay client
first receives `{"type":"ready"}` followed by the current
`{"type":"feedback_snapshot","body":...}`. Later authoritative host messages are published as
`feedback_snapshot` or `feedback_delta` envelopes with the protocol payload in `body`; parse or
validation failures use `{"type":"error","detail":"..."}`. Relay lines and queues are bounded.

Install a locally built simulator into an installation with:

```sh
tl-hardware-simulator-extension --install <extensions-directory> <extensions.json>
```

This self-packages the current platform executable, validates and atomically swaps it through the
normal staged-package installer, records the exact package digest as locally approved, and adds or
replaces the stable enabled `hardware-simulator` instance. Existing simulator settings and its desk
binding survive an update; a first install binds to the installation's conventional `main` desk.

### Automatic simulator updates

Install once. On startup and extension rescan, the desk checks the installed package and exact
local digest approval, enabled instance, desk and device ownership as usual. For the ToskLight
simulator it then launches the current server executable in a dedicated supervised relay process.
The installer and server share one control definition and relay implementation. The relay has no
desk runtime or DMX output of its own. Diagnostics show the server executable for this instance
and the original installed package digest for approval.

The server supplies defaults in memory for newly introduced controls. Controls already declared
by the installed package and left unbound stay unbound. An older package without secondary
encoders also gets the standard A–E RATE mapping upgraded from master level to BPM when the
binding still matches the former default. Other explicit remaps survive. A rescan with unchanged
effective settings keeps the current process. The installed files, including `extensions.json`,
remain unchanged for rollback. Updating only a remote Hardware Controls client cannot update
a server on another machine.

Other extensions still launch their approved package executables and can declare only the
intents they support.

### Simulator controls

| Installed control ID | Input and intent |
| --- | --- |
| `page-playback-{slot}-button-{number}`, `page-playback-{slot}-fader` | Button edges and normalized absolute level for current-page slots 1–96. Retain the same control identity on release across page changes. |
| `encoder-{index}-turn`, `encoder-{index}-secondary` | Signed relative steps for `encoder` or `secondary_encoder`, indices 1–6. |
| `encoder-{index}-press`, `navigation-press` | Paired button edges for every click, including consecutive clicks. |
| `programmer-delay`, `programmer-link`, `programmer-select`, `programmer-diff` | Programmer keys and the Diff navigation action. |
| `programmer-prog-fade`, `programmer-cue-fade`, `programmer-release-fade` | Absolute `fade_time` with target `programmer`, `cue` or `release`. Normalized travel 0–1 spans 20, 60 or 60 seconds. |

For native PRELOAD, GRP and REC, send a button down and a matching up. The desk resolves
a hold at 650 ms for PRELOAD or GRP and 2.5 s for REC. To cancel a pending press, pulse
the corresponding `programmer-{preload|group|record}-cancel` binding (`cancel_key`) before
releasing the original button. OSC senders use the [dedicated hold actions](protocols/osc.md)
instead.

For groups A–E, `speed_group` with `control` set to `bpm` maps normalized travel to
`1 + 998 × value` BPM. The independent `level` control still scales the speed master.
Use manual level for the RATE position and optional `effective_bpm` feedback for the beat lamp.
Replace all displayed controls on a snapshot, merge deltas and discard prior values on disconnect.

ToskLight Hardware Controls has a **Native Hardware** mode for that physical acceptance. It
observes this host through a read-only `visualizer` session and `GET /api/v2/extensions` and never
relays device input itself; the host only routes extension input through operator sessions. The
manual real-device steps are in `docs/testing/18-one-desk-and-guest-surfaces.md`.

The host contract tests are not physical-device acceptance. A controller repository still owns
real HID/MIDI/serial/RTP lifecycle and feedback tests. Built-in USB DMX is a separate core output
boundary documented in `docs/engineering/native-extensions-and-usb-dmx.md`.
