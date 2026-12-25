# Presets

Preset families are Mixed, Intensity, Color, Position, and Beam. Intensity stores only intensity attributes, including Shutter and Strobe. Color stores RGB, CMY, color-wheel, and other Color attributes. Position stores only Position attributes. Beam stores Beam and Focus attributes such as Zoom, Iris, Gobo, Prism and Frost. Mixed stores any attributes the operator chooses; it does not mean a combined list of every preset family. Recalling a Preset applies compatible values to the current selection while retaining the relationship needed for later updates where supported.

Each family is a separate pool with its own local preset numbers. The command-line address combines type and number: `0.1` is Mixed 1, `1.1` is Intensity 1, `2.1` is Color 1, `3.1` is Position 1, and `4.1` is Beam 1. The dotted address is not a global preset ID, so all five presets numbered 1 can coexist.

For quick recording, press `[REC]` and touch a Preset. With the normal **Smart** desk default, an existing Preset merges the Programmer and shows **REC MRG**; an empty slot creates a Preset and shows **REC**.

Merging keeps other stored values and replaces matching values with the Programmer's values. A saved alternative Record default or a one-off option still applies. To replace the entire existing Preset, choose the one-off **Smart** option, touch the tile, then choose **Overwrite**. On the command line, `RECORD SMART 2.1` explicitly overwrites Color Preset 1.

When you recall a Preset and record its values into a Cue, those addresses retain their source
Preset. Merging or updating that Preset changes the linked Cue values, including a Cue that is
already running. Clear the Programmer to see playback alone. Editing a recalled value directly
before recording stores that address independently; the other recalled addresses keep their links.
Older Cues containing only recorded values remain independent.

Moving a Preset preserves its links. Copying it creates a separate source. Deleting the source,
or removing an attribute it supplied, makes a Cue use its recorded fallback; Cuelist View explains
the missing source and how to restore or re-record it. A new Preset at the old number does not
take over that link. Shows containing these links require a runtime that supports live Preset
references; an older runtime refuses the show rather than silently changing its behavior.

## Auto-create presets

Open the Color, Position or Beam pool and choose **Auto-create presets**. On a desktop pane,
open the pane settings to find the same action. Check the selection in the dialog, then choose
**Create presets**. With no selection the desk uses all compatible fixtures in the show.

Each run fills free slots in the current family, starting at its lowest available number.
The desk skips matching presets and keeps existing slots and links intact. Creating presets
leaves the selection and Programmer unchanged. To use one, select fixtures and tap its tile.

- **Color** creates Red, Orange, Yellow, Lime, Green, Spring Green, Cyan, Azure, Blue, Violet,
  Magenta, Rose, Warm White (3200 K), Cold White (6500 K) and Open. These are universal colors.
  Open is neutral white without a temperature request. None of these presets changes intensity.
- **Position** creates Stage Center, Stage Left, Stage Right, Stage Back Center, Stage Back Left
  and Stage Back Right as shared floor targets. Stage Back and Stage Front keep each head’s
  horizontal position. Home (50/50) uses neutral pan and tilt. Blind aims toward the audience
  at 1.6 m and Over Audience uses the same horizontal targets at 4.6 m. Check the actual beam
  paths in your venue before using audience positions with intensity up.
- **Beam** creates one preset per distinct gobo on each wheel. Heads with the same wheel and
  gobo identifier share a preset. Open slots, shakes and rotation controls are excluded.

The desk calculates Position targets from the leftmost, rightmost, frontmost and rearmost
moving heads in scope at creation time. If an axis has no spread, the desk uses −5 to +5 m
for X or −3 to +3 m for Y. The floor is at Z = 0. Audience targets sit one stage depth in
front of the front edge.

**Fan** divides the width into thirds and spreads each third across the front edge from left
to right. The center head stays centered. The inner edges of the outer thirds cross toward the
opposite side. **Cross 1**, **Cross 2** and **Cross 3** mirror each head’s horizontal position
across the centerline and aim at the back, middle and front respectively.

## Read the active count

A Preset's lower-left number counts fixtures currently showing its values after live sources resolve. Merely stored or overridden values do not count; no matches shows **0**. The count follows live state while the pane is open. Unpatched fixtures remain part of its stored targets.

A Group tile instead shows its member or selected/total count. A [universal Color Preset](05-color-intent.md#universal-color-presets) can apply to every selected fixture, including those absent when it was recorded. Its tile uses the same current-fixture count.

## Preset previews

[Preset previews](../30-Windows/13-preset-previews.md) show stored Color and Position intentions. Chosen button artwork takes precedence.

Use pane settings to choose the displayed family and whether tiles use type colors or individual colors. The desk defaults are pale orange-yellow for Groups, lime for Cuelists and Sequences, cyan for Dynamics, dark red for Macros, and grey for every Preset family. Desktop settings can customize or reset each default. Selection, focus, Store/Record/Update, disabled, and empty states also use borders, outlines, markers, labels, or dashed geometry so color is never their only indication. Test Presets on representative fixture modes before building Cues from them.

![Preset pool and family-specific tiles](../../assets/screenshots/panes/presets.png)

## Recall from touch or command line

Select fixtures, then touch a populated Preset to recall its compatible values. On the command line, `<selection> [AT][^2][^2] 22 [ENT]` recalls Color Preset 22.

With no selection, an ordinary Preset tap first selects the fixtures it stores. The next tap recalls it. `[^2][^2] 22 [ENT]` performs a full recall from an empty command line. A [universal Color Preset](05-color-intent.md#universal-color-presets) requires an existing selection and leaves the desk unchanged without one.

Deleted targets are skipped. Unpatched fixtures remain selectable and programmable. An empty slot is inactive until Record is armed; Record, Update, and Set retain their target behavior.

Use a [Preset spread](01-command-line.md#recalling-a-preset) for interpolation across an ordered selection. The endpoints describe a gradient; they do not execute every Preset number between them.
