# API rules

Maintainer decisions, 2026-07-23. These rules are binding for every new or reworked HTTP/WS
route and for every client call site. When touching an existing route that violates them,
bring it into compliance in the same chunk or record precisely why not.

The complete customer-facing protocol reference covers OSC (`docs/engineering/protocols/osc.md`).
The operator manual has short REST, OSC, hardware-bridge, and scripting introductions under
`docs/help/99-Integration/`. HTTP and WebSocket APIs remain internal application transports plus
an integrator convenience; the introduction links their source contracts rather than providing
a complete published HTTP/WS reference.

## 1 — Classify every write

Ask: **does it change playback or fixture live state, the selection, or what the command
line shows?**

- **Yes → it is a live-control action** (rule 2). Examples: selecting a group, triggering a
  preset, triggering a virtual playback, any button on a touch playback, entering encoder
  values on fixtures, pressing the virtual hardware / touch programmer keys, programmer
  keyboard shortcuts, GO/flash/fader on a playback.
- **No → it is an object-intent update** (rule 3). Examples: window settings, desk
  settings, recording per-head fixture defaults, a fixture's DMX address, name, or stage
  position — everything that edits stored configuration rather than live state.

Reads load whole-object state (snapshots); volatile state is pushed (events/telemetry), not
polled.

## 2 — Live-control actions

- The **desk UI sends live-control actions as frames on its established WebSocket** — the
  connection is already up, frames arrive in order, and there is no per-request handshake.
- **A WebSocket action frame is never re-sent.** At the protocol level a frame is either
  delivered in order or the connection is dead; the only duplication risk is client code
  replaying queued frames after a reconnect — that is forbidden. After a reconnect the
  client re-reads authoritative state instead of re-sending.
- **Every WebSocket action also exists as a plain HTTP action URL** so a microcontroller
  with minimal storage can trigger it:
  - **GET** when the action needs no payload (e.g. `GET …/cuelists/1/go`). These GETs have
    side effects by design; the server must answer `Cache-Control: no-store`, and such URLs
    are only reachable on the trusted lighting network with the desk token.
  - **POST** when the action carries content (e.g. posting a fader position).
- The HTTP action form is fire-and-forget for integrators: no request-identity machinery.
  A caller that sends GO twice meant GO twice.

## 3 — Object-intent updates

- Intent style, not whole-object overwrite: **`POST …/{object}/{id}/update`** with a typed
  body carrying **only the fields being changed**. Pressing GO must never rewrite a
  playback object; renaming a fixture must not resubmit its patch.
- **Editing requests must never be accidentally redone.** Timeouts, dropped responses, and
  client retries are absorbed by request identity: an edit carries a client-generated
  request id, the server keeps a replay window, and a resend returns the stored outcome of
  the first execution instead of executing again. This machinery belongs to *edits*; live
  control gets its safety from the WebSocket rule above.
- **Exception (TL-543): `POST /api/v2/show-sync/transactions`.** A bound Architect sends one CAD
  gesture as one multi-object transaction so it commits atomically or not at all, and its request
  identities are stored durably in the show file rather than in a replay window. It is the only
  multi-object write route; see `docs/engineering/show-sync.md`.

Recording per-head defaults is a show object intent, like storing a Preset: it edits the
show-owned fallback configuration. `POST /api/v2/fixture-defaults/preview` captures the selected
logical heads and explicit static Programmer values on the server; it does not change the
Programmer. `POST /api/v2/fixture-defaults/update` applies that immutable capture with request
identity, the active-show guard, the defaults object revision and frozen target validity checks,
and desk recording Undo. Unrelated layout autosaves do not invalidate a capture. Neither request
clears values or selection.

## 4 — Show logic lives on the server

**Anything that changes fixture state, playback state, or show data is computed by the
server.** The UI owns only UI logic: interaction behavior (a Shift-modified press meaning
something else, gestures, focus), and everything display-related (layout, formatting,
which pane shows what). The UI must not have opinions about how the server resolves show
state.

In particular, spread and fan-out semantics are server-side: editing a value across a
selection (patch addresses, a `-100 THRU 100` spread, group-wide changes, multi-fixture
stage-position moves) is **one request** carrying the selection/group members and the
spread parameters; the server computes the per-fixture results. The UI never precomputes
per-fixture values.

## 5 — Typing

- Every body validates against the typed wire contract (`crates/light/contracts/wire`, generated client
  types). A mismatch returns a clear 4xx error naming the field — the server never crashes
  on bad input.
- **Additional/unknown properties are accepted, and logged server-side** — never rejected.
  Server routes use the shared `TolerantJson<T>` extractor in
  `crates/light/adapters/headless/src/tolerant_json.rs` to log route and field paths without logging values.
  (Existing `deny_unknown_fields` wire types are brought into compliance as they are
  touched.)

## 6 — Scoping

- **No show-scoped routes.** The desk operates on the one loaded show. Cross-show routes
  exist only for the library: listing shows and loading objects from another show — there
  the show id is the operand, not a scope.
- The show guard is the optional `X-Tosk-Show: <show UUID>` request header. When the desk
  sends it, the server verifies the loaded show and rejects a mismatch with `409 Conflict`
  (the show-switch race); when absent — the automation case — no check happens. A malformed
  or nil UUID is rejected with `400 Bad Request`.
- **No desk segment in a route.** The rule was "not unless the desk is the operand"
  (maintainer, 2026-07-23) — a desk id belonged in the path when the request edited or read
  that desk object itself, the way a show id does in a library route. There is one desk, so
  even those requests name the only one there is: desk configuration, its page assignment,
  the Desk Lock and the Update workflow defaults all answer on paths with no desk in them.
  A library route still carries a show id, because a library really does hold several.
- Where an operation merely *depends on* a desk — current-page playback actions, the
  shared command line, anything resolved against "the desk I'm working on" — the desk is
  **context, not operand**: it travels in the optional
  `X-Tosk-Desk: <control-desk UUID>` request header. An unknown UUID is rejected with
  `404 Not Found`; malformed or nil UUIDs are rejected with `400 Bad Request`. There is one
  desk, so a well-formed header reaches it whichever id it names — including one saved
  before the desk collapse. On the desk's own WebSocket, the session already carries the
  desk — frames need no header. This is deliberately symmetric with the show guard header
  above.
- Playback Solo Regions are **show-level** and contain explicit stable `page.position`
  members. Membership belongs to the addressed Playback, including when another address
  uses the same target. Surface layout, page selection and desk never partition membership.
  Permanent Playback activation arbitrates Solo; Flash and direct Cue execution do not.
  An authenticated update carries the expected show-level revision and returns the complete
  authoritative region snapshot. Desk and surface remain action provenance only.

## 7 — Undo and concurrency (maintainer, 2026-07-23)

- **Undo is a programmer action, scoped to a desk.** It undoes that desk's programmer
  changes. The only way an undo affects show-global data is when the undone step was a
  recording (e.g. a cue or preset stored from that desk's programmer) — then the undo
  removes what that recording created. There is no generic show-wide undo surface.
- **Concurrent users are last-write-wins by design.** Two users writing the same object
  (e.g. the same preset) is either intentional or operationally harmless; the desk does
  not arbitrate between users. Object/show revision guards (`If-Match`, revision checks)
  exist to protect a client from acting on **stale state it didn't know changed** — they
  are not inter-user locks, and a revision conflict must never permanently block a
  deliberate operator action; the surface re-reads and reapplies.
- **Exception (TL-543): the Architect sync route compares fields.** A sync transaction carries the
  value each field held when the Architect last saw it; a field another user changed since is
  reported as a conflict and keeps that user's value, while every other field commits. This
  applies only to `POST /api/v2/show-sync/transactions` — an Architect may have been offline for
  hours, and a silent overwrite would discard desk work. Desk UI, OSC and object intents remain
  last-write-wins (`docs/engineering/show-sync.md`).
- **Concurrent additions must not collide.** Operations that create new entries (two
  users storing a cue on the same cuelist) are server-assigned: the server picks the next
  cue number/slot at execution time, so both stores succeed as two new cues. Intent-shaped
  writes (rule 3) make this natural — the client never sends "the whole new cuelist".

## 8 — Persistence cadence (resolved 2026-07-23)

- The active show is authoritative **in memory** on the server. Every accepted show mutation also
  commits its small SQLite WAL transaction before returning; this preserves one revision, undo,
  event, and disk ordering without a second deferred transaction log.
- Recovery checkpoints are interval-gated by the operator-facing
  `autosave_interval_seconds` desk setting (default 30 s, valid 5–3600 s). The first mutation for a
  show creates a full-file checkpoint; later mutations skip that copy until the interval elapses.
  Explicit migration, overwrite, and authentication backups remain unconditional.
- This is the accepted endpoint of the write-behind investigation: the in-memory document removed
  the full-show load from the mutation path, and interval-gated checkpoints removed the expensive
  per-mutation file copy. Deferring the remaining WAL commit would make reads and undo require a
  parallel in-memory persistence system without removing the dominant compile cost.
- Events, revisions, replay windows, undo, runtime installation, and the WAL commit retain one
  ordered mutation boundary. The completed write-behind investigation is retained in the
  current architecture and migration records;
  its detailed incremental decision document remains available in git history.
