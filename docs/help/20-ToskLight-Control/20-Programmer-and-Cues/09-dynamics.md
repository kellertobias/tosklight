# Dynamics

The Dynamics pool holds numbered animated values. Tap a tile to toggle it for the current ordered
selection, or Shift-click to edit it; use `[^SET]`, choose the Dynamic, then touch a Playback to assign it. The editor
shows **Lanes**, **Phase**, and **Speed** for attribute curves, target spreading, and BPM/Speed
Group control. Use a Stage pane for Live or Follow Preload visualization.

## Choose the fixtures

In **Lanes** or **Speed**, look below the fixture preview. **Dynamic selection** follows the
Programmer. Press **Take Selection** to save those fixtures in the Dynamic. **Selected fixtures**
then shows the saved target. Clearing the Programmer or selecting other fixtures leaves this
target in place for preview and playback.

A single whole Group stays live, so editing its membership changes the target too. Other
selections, including a Group filtered with **DIV**, keep the fixtures in the order you took them.
To replace the target, select new fixtures and press **Take Selection** again. To return to
**Dynamic selection**, press **Clear Selection**. This leaves the Programmer alone. The same
buttons are available in **Settings → Targets**. Turn off running instances before changing targets.

With no stored target and no Programmer selection, the preview shows zero fixtures. Tapping the
Dynamic in the pool selects every fixture with a channel one of its lanes drives. Tap again to
start it on that selection.

**Pane configuration:** only common size and removal controls.

![Dynamics editor](../../assets/screenshots/panes/dynamics.png)

## Preview while editing

**Preview live** sends the Dynamic to the rig. Check the stored target or, for a targetless
Dynamic, the current selection before pressing it. Changes to the lanes take effect as you edit.
**Stop live** or leaving the editor removes the temporary effect and reveals the underlying look.
Preview adds nothing to the Programmer or a recorded Cue. Edits to the Dynamic itself are saved
as usual and also affect any existing playback using it.

Entering **Preload** ends a live preview, even if Programmer capture is off. In Preload,
**Preview** animates only the editor. It queues nothing for Preload GO. A targetless Dynamic
with no selection can animate its curves locally without sending output. To send a local preview
to the rig, stop it, leave Preload, check the target and press **Preview live**.

During a Dynamic, read the static base in the Fixture Sheet and on the fixture encoders.
Two movers swinging around the same Pan center show one Pan value even at opposite phases.
Use Stage or the DMX view to inspect their motion.

## Speed and run mode

In the Dynamics Speed view, the large tempo button taps the chosen Speed Group. While the Dynamic follows a Speed Group, the circle in the button's upper-right corner lights at the start of every beat of that group as the desk runs it, so it follows taps, tempo changes, and changes made on another surface or over OSC. It stays amber while the group is paused, and turns to a dashed outline when the desk is not answering. The Programmer's Dynamics Speed page shows no lane chooser, because Speed applies to every lane of the Dynamic alike.

In the Dynamics Speed view, choose **Loop** to repeat until Off or **One-shot** to run one complete effective cycle and stop automatically. Run Mode is separate from Start now, Join sync now, and Next boundary, which determine when and where the cycle begins. A completed one-shot does not restart merely because its Cue, Programmer, or Playback value remains active; trigger it again with a new deliberate activation.

## Projection and phase

[Projection and phase](29-dynamic-projection-and-phase.md) order targets spatially and distribute the animation. Live Group targets can inherit their Group mapping.

## Dynamic lanes

[Dynamic lanes](28-dynamic-lanes.md) animate individual attributes. Each lane has its own units, curve, and range. The tile symbol shows which families the Dynamic contains.

## Apply from the command line

Select fixtures, then use `[^5]` to open Dynamics or address a Dynamic preset. A Dynamic with a stored Group uses that target; a targetless Dynamic uses the current selection. Use `[^5] 29 [AT][^TIME] 2 [ENT]` to assign Dynamic 29 to Speed Group B.

[FixAT](01-command-line.md#dynamics-and-fixat) holds a static Programmer value above the Dynamic while its phase keeps running. Clearing FixAT reveals the Dynamic at that current phase.
