# OSC

OSC connects buttons, encoders, and playback surfaces to the desk on a trusted lighting network. Configure the running server's bind address before connecting a surface.

Choose the path by the surface's role:

- `/light/desk/...` provides desk controls, including the programmer keypad, encoders, Record, and Update.
- `/light/remote/...` operates playbacks. It cannot program or become a Record target while the desk has Record armed.

Subscribe with `/light/subscribe`, supplying the client ID, path, and feedback port. Use feedback to display the desk's command line, playback page, values, and lock state. Replace locally cached state after reconnecting.

Current-page playback addresses use the visibly selected surface's command page. Explicit-page addresses keep their named page when the operator changes pages. Choose the addressing form that matches the control's purpose.

## Inspect a pending look safely

On an OSC controller, wait until release to send a short PRELOAD press. For a hold, send
`/light/desk/programmer/preload/hold` once with true. This opens Pending Preload and leaves the
look queued. Sending the ordinary PRELOAD press first can put the look on stage immediately.

Use `/light/desk/programmer/group/hold` for Groups and `/light/desk/programmer/record/hold` for
Record options. Hold Shift with those actions for Fixtures or Update options. Release the key
without sending a second tap. Hardware Controls handles this distinction automatically.

## Faders and pages

Programmer Fade covers 0–20 seconds. Cue Fade and Release each cover 0–60 seconds.
The three times follow the desk on connection and when another surface changes a value.
RATE sets manual BPM for Speed Groups A–E. A paused or scaled group can have a different
effective tempo. Page Up advances, Page Down goes back, and holding both opens the page menu.

The [OSC protocol reference](https://github.com/kellertobias/tosklight/blob/main/docs/engineering/protocols/osc.md) contains address tables, arguments, subscription rules, Dynamics, Highlight, and feedback. The [operator command reference](../20-ToskLight-Control/20-Programmer-and-Cues/01-command-line.md) defines what the desk commands do.
