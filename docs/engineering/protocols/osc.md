# OSC Protocol

Use this interface only on a trusted lighting network. One ToskLight application and its attached
OSC hardware form one desk with one shared command line and authoritative desk state.

## Two paths

The path a client connects on decides what it may do.

| Path | Role | Command set |
| --- | --- | --- |
| `/light/desk/...` | Desk button | The full set, including Record, Update and the Assign keyword, exactly as the main window. |
| `/light/remote/...` | Remote control only | Playback only. No Record, no Update, no Assign, no keypad, no encoders. |

A remote-control surface is a **guest**. It does not get a Programmer, a user record, or a desk of
its own — it addresses the same singleton desk and is simply refused the commands that would change
what is programmed on it. Pressing a playback on the guest path operates that playback; it never
captures a Record, even while the operator has one armed. Ordinary fader pickup still applies,
because a guest is still a physical surface.

This is what makes it safe for somebody to work a playback while you record a cue.

A client must send on the path it subscribed on. A guest cannot reach a desk-button route by
addressing one.

## Subscribing

An OSC client subscribes with `/light/subscribe` and the arguments `client ID`, `path`, and feedback
port. Unsubscribe with `/light/unsubscribe` and the client ID. A successful subscription returns
feedback under `/light/{path}/feedback/...`, including the current page, command line, keys,
playbacks, Speed Groups, and lock state — on the same path the client connected on.

Saved hardware configuration naming a path from before these two existed keeps working: any path
other than `remote` connects as a desk-button surface. Those older names are a compatibility path
only, and can be retired once no saved configuration still uses one.

Keypad input uses `/light/{desk}/programmer/{key}` with a pressed value. Digits are `digit-0` through `digit-9`; command names include `group`, `at`, `plus`, `minus`, `time`, `delay`, `link`, `shift`, `set`, `record`, `enter`, `clear`, and `backspace`. The [Command Line Reference](../../help/20-ToskLight-Control/20-Programmer-and-Cues/01-command-line.md) defines their operator semantics. A successful Link transition is published through the ordinary playback event with cause `link`, previous/current stable Cue references, and transition ordinal. Playback `effective-next-cue` feedback resolves a current Link destination unless an explicit loaded Cue overrides it.

### Tap and hold

The controller decides whether a press is a tap or a hold. For a tap on PRELOAD, GRP or REC,
wait for the physical release, then send the normal key address with true followed by false.
For a hold, send **only** the dedicated action once, with true. The optional second argument is a
unique request ID string. Reuse an ID only for the same action. Hardware Controls uses 650 ms
for PRELOAD and GRP, and 2.5 seconds for REC.

| Dedicated OSC action | Ordinary hold | With Shift held |
| --- | --- | --- |
| `/light/desk/programmer/preload/hold` | Inspect pending Preload | Inspect pending Preload |
| `/light/desk/programmer/group/hold` | Show Groups | Show Fixtures |
| `/light/desk/programmer/record/hold` | Record options | Update options |

For Shift, send `/light/desk/programmer/shift` true before the gesture and false afterwards.
On cancellation, discard a pending tap. A false value on a hold endpoint is ignored.
Never send a speculative PRELOAD tap before deciding. The normal pressed message can immediately
run GO. A later hold cannot reverse live output. The desk does not measure OSC packet spacing to
decide whether the operator held a key.

Keep page keys as individual edges. Send `programmer/page-up` or `programmer/page-down` true on
press and false on release. Overlap the two presses to open the page menu without stepping.

### Window scrolling and desk lock

Send `scroll-up`, `scroll-down`, `scroll-left` or `scroll-right` and a unique request ID
to `/light/{desk}/nav` for one step in the active window. The focused screen handles the action. An open modal
takes priority. The action leaves the selected field and parameter family unchanged.

A local programming surface can send `/light/{desk}/programmer/desk-lock` or
`/light/{desk}/programmer/desk-unlock` with boolean true and a unique request ID string.
Each request sets an explicit state. Releases are ignored. Follow `/light/{desk}/feedback/locked`
even when no show is open. Only a connected programming session subscribed on the same path
and loopback source can use these keys. A protected desk stays locked until the operator
enters the PIN on screen. OSC accepts no credential for either key.

### Fade faders

Send one normalized number in the range 0–1 to `/light/desk/programmer/{key}`.
The keys `prog-fade`, `cue-fade` and `release-fade` cover 0–20, 0–60 and 0–60 seconds respectively.
Read the corresponding normalized level from `/light/desk/feedback/programmer/{key}` on connection
and after edits. Apply feedback to the display without echoing another fader write.

### Family values

`/light/{desk}/programmer/family/{component}` sets one Color, Position or Focus value of the desk's
current ordered selection, exactly like the same typed value on the command line. Send one number
to set the value, or several to spread them in selection order like `[THRU]`. Numbers are in the
encoder's units:

| Component | Unit |
| --- | --- |
| `red`, `green`, `blue`, `white-blend` | Percent, 0 to 100 |
| `pan`, `tilt` | Degrees; a negative number is a negative angle |
| `focus` | Percent, 0 to 100 |
| `zoom` | Degrees |

Family values require a desk-button surface. A rejected value leaves the Programmer unchanged and
returns `/light/{desk}/feedback/programmer/error <original-address> <message>`.

Playback addresses deliberately distinguish current-page and explicit-page operation:

| Address | Meaning |
| --- | --- |
| `/light/{desk}/playback/{position}/{control}` | Resolve a position on the visibly selected surface's command page. |
| `/light/{desk}/playback/{page}/{position}/{control}` | Address an exact Playback independently of the selected page. |
| `/light/cuelist/{number}/{action}` | Operate a Cuelist directly without activating a Playback Solo member. |

Pages are 1–99 and sparse positions are 1–1000. Both Playback routes operate the same show-owned
assignments and target runtime. The retired `page-playback` and `virtual-playback` routes are rejected.
Changing a selected page changes the next current-page operation; explicit addresses stay exact.

For either Playback address, send one normalized OSC float to `fader`. During a continuous
move, the desk samples the newest received position at the output rate, bounded to 40–60 Hz.
It dispatches the first available position without waiting for a tick. Exact `0.0` and `1.0`
also bypass the wait, even when the fader immediately reverses. A button, page change, other
control, or different sender ends the current run. Custom OSC mappings keep their individual
events. A controller should send the final level explicitly, including an exact endpoint
when the physical fader reaches its stop.

For Flash and Swap, a press captures the exact address and configured button action. Its release
uses that capture even after a page, layout, or button-function edit. Repeated presses of the same
physical control are idempotent until release. Independent subscribed clients retain independent
holds. Disconnect, expiry, client replacement, and a cold show reload discard the old holds.

Send the pressed Boolean or numeric value as argument 1. Optional argument 2 is a stable integer
control ID from 0–65535; press and release must use the same ID. Without it, the ID is derived from
the original position and control token, before expanded-layout remapping: `position × 16 + token`,
where buttons 1–6 use tokens 1–6, fader/master uses 7, Flash uses 8, and Swap uses 9. A release without a matching
Flash or Swap press has no effect. Without an explicit control ID, distinct exact-page routes have
independent captures; a compact route retains its capture across selected-page changes. An explicit
control ID identifies the same physical control across route changes. Ordinary permanent button
actions keep their normal semantics.

For interactive operation, send `[pressed, request_id, 1]` to `programmer/set` to arm Set
on the shared command line immediately, even when an operator window is open. Use the same
request ID string for both edges. Shift plus Set still arms Assign. Without the final integer,
the focused operator window gets first choice of the Set action.

Send `[pressed, control_id, 1]` to a Playback `button/{1..6}` route.
The last argument is an OSC integer. With Record armed, every button requests the desktop Record
dialog for the resolved page and position. Only confirmation writes a Cue. Cancel leaves Record
armed. Clients without this flag retain direct recording on the top button or a buttonless label.
Set, Assign, Select, Update and Off target the playback before its configured button runs.
The matching release is consumed too. Use separate control IDs for independent buttons sharing a
position. The flag never grants programming rights to a remote-control surface.

### Speed Group BPM

Send `/light/{desk}/speed-group/{group}/encoder` with one OSC integer (`i`) or float (`f`) in
absolute BPM. Groups `1`, `2`, `3`, `4`, and `5` address A, B, C, D, and E, respectively. For
example, send `/light/desk/speed-group/2/encoder` with float `127.5` to set Group B to 127.5 BPM.

The desk clamps finite values to 0.1 through 999 BPM. The RATE input sets manual tempo and preserves
the independent speed master and pause state. Read fractional manual BPM from
`/light/{desk}/feedback/speed-group/{group}/manual-bpm` for the fader. The beat indicator uses
effective tempo. The existing address
`/light/{desk}/feedback/speed-group/{group}` reports effective BPM rounded to a whole number as its
first argument. See the [input and feedback handlers](../../../crates/light/adapters/headless/src/runtime/osc_feedback.rs).

### Dynamics

Dynamics OSC requires a desk-button surface; it is programming, so the guest path does not accept it. Pool actions take one pressed Boolean or numeric
value; release values are ignored:

| Input address | Arguments | Authoritative action |
| --- | --- | --- |
| `/light/{desk}/dynamic/{pool-number}/toggle` | Pressed Boolean or nonzero number | Start the resolved Programmer Dynamic instance, or apply Dynamic Off to its exact matching instance. |
| `/light/{desk}/dynamic/{pool-number}/off` | Pressed Boolean or nonzero number | Apply Dynamic Off to the matching Programmer instance without affecting Cue, Playback, user, or differently targeted instances. |
| `/light/{desk}/dynamic/instance/{uuid}/size` | One normalized number from `0.0` through `1.0` | Set the named runtime controller's Size. |
| `/light/{desk}/dynamic/instance/{uuid}/speed` | One positive number | Set the named runtime controller's speed multiplier. |
| `/light/{desk}/dynamic/instance/{uuid}/phase` | One finite number in degrees | Set the named runtime controller's phase offset. |
| `/light/{desk}/programmer/fix-at` | Attribute-name string, then one normalized number | Store FAT for the desk's current ordered selection. |

OSC does not edit Dynamic definitions. Rejected inputs leave authoritative state unchanged and
return `/light/{desk}/feedback/dynamic/error <original-address> <message>`.

Every subscription snapshot publishes `global-paused`, `runtime-count`, and one
`runtime/{runtime-uuid}/{active|pool-number|name|target-count|controller-count|winning-controller|paused}`
family per running instance. Each controller publishes
`controller/{controller-uuid}/{runtime-instance|source|priority|size|speed|phase|paused|winning|releasing}`.
`source` names the controller's current owner as `programmer:{uuid}`, `cue:{cuelist-uuid}:{link}`,
`playback:{page}.{position}`. When a running Playback Dynamic moves to
another Playback or changes priority, `source` and `priority` follow the current assignment without
restarting the Dynamic.
Programmer-owned summaries remain under `feedback/dynamic/instance/{uuid}` and
`feedback/dynamic/{pool-number}/active`. Treat `runtime-count` and the identities in each refresh
as authoritative replacements for a locally cached instance list.

### Highlight and Step Through

Highlight and selection-step actions require a desk-button surface and use the OSC subscriber's authenticated session. Send a pressed Boolean value to one of these addresses; releases and messages from an unsubscribed command socket are ignored. Highlight state is independent of the actual programmer selection and its step state.

| Input address | Authoritative action |
| --- | --- |
| `/light/{desk}/highlight/on` | Turn HIGH on for exactly the actual current selection without changing selection or step state. |
| `/light/{desk}/highlight/off` | Turn HIGH off without restoring ALL, clearing selection, or changing the remembered step source. |
| `/light/{desk}/highlight/toggle` | Toggle the same independent HIGH state used by software controls. |
| `/light/{desk}/highlight/next` | From the complete selection, remember its live source and select the first item; while stepped, advance and wrap from last to first. |
| `/light/{desk}/highlight/previous` | From the complete selection, remember its live source and select the last item; while stepped, move backward and wrap from first to last. `/prev` remains an alias. |
| `/light/{desk}/highlight/all` | Re-resolve the remembered live source, restore its complete current ordered membership as the actual selection, and leave the single-step position. |

There is no Capture action: `/highlight/capture` and `/highlight/reset` are not inputs. Any selection operation outside PREV, NEXT, and ALL replaces the remembered source with the resulting actual selection and returns the selection state to complete. Programmer-value changes do not reset it.

Physical button bounce or a repeated identical action is accepted only once inside a 150 ms guard window. Aliases are normalized before this check, so `/previous` followed by `/prev` cannot advance twice. A different action is accepted immediately. Software, keyboard, and OSC all use the same server state; an OSC client must not maintain its own selection, step index, or Highlight state.

Every normal feedback cycle includes:

| Feedback address | Value |
| --- | --- |
| `/light/{desk}/feedback/highlight/active` | Boolean HIGH on/off state, independent of selection mode, an empty selection, or output suppression. |
| `/light/{desk}/feedback/highlight/output` | Boolean indicating whether live Highlight output is currently allowed. It is false while Blind, Preview, Preload, or another safety boundary suppresses the transient output. |
| `/light/{desk}/feedback/highlight/mode` | `selection` for the complete actual selection or `step` for one stepped item. |
| `/light/{desk}/feedback/highlight/index` | One-based active step index, or `0` in complete-selection state. |
| `/light/{desk}/feedback/highlight/total` | Count of valid items in the currently resolved remembered live source. |
| `/light/{desk}/feedback/highlight/can-next` | True whenever the remembered live source resolves to at least one valid item because NEXT wraps. |
| `/light/{desk}/feedback/highlight/can-previous` | True whenever the remembered live source resolves to at least one valid item because PREV wraps. |
| `/light/{desk}/feedback/highlight/fixture/id` | Active stepped fixture/head UUID, or an empty string in complete-selection state. |
| `/light/{desk}/feedback/highlight/fixture/number` | Active stepped fixture/head number, or `0` in complete-selection state. |
| `/light/{desk}/feedback/highlight/fixture/name` | Active stepped fixture/head name, or an empty string in complete-selection state. |

Refresh all of these fields after reconnect instead of applying an old local index. An external authoritative selection event immediately replaces the old step basis and feedback with the resulting complete selection. A refused Highlight action leaves the authoritative state unchanged.
