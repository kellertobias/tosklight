# Groups

Groups store ordered fixture selections. Use a live reference when later membership changes should reach existing programming.

Select fixtures, press `[REC]`, and choose a Group target or enter its number. Normal record merges the selection into the Group and keeps existing members in order. Populated tiles show **REC MRG**; empty Groups and unused slots show **REC**. `[REC] [+]` explicitly merges; `[REC] [-]` subtracts. Choose one-off **Smart** before touching a populated Group to choose Merge or Overwrite; `RECORD SMART GROUP 22` explicitly overwrites Group 22. Intentionally empty Groups remain valid stored objects and differ from absent Group numbers. Missing Groups in a range are skipped.

The Group Pool prominently highlights the live Group references selected for programming, including multiple Groups. The bottom-left fixture count is grey when none of the members are selected. When all members are selected, it shows only the total in white. When some members are selected, it shows selected/total, with the selected count in white and the remaining text grey. These counts also reflect frozen fixture selections without selecting the Group reference itself. Double-pressing a Group selects its current members as frozen fixtures. Clearing selection returns the count to grey.

A Group reference remains connected to its source; dereference it when a frozen fixture list is required. Overwriting a Group from a selection made only of live Groups preserves their ordered references, so later source membership changes also reach the recorded Group. Derived Groups retain their ordering rule and source relationship. See [Command Line Reference](01-command-line.md) for exact syntax.

Tap a Group in the pool or the shortcuts on Fixtures, Stage or Presets to select its live membership.
Successive taps add Groups in order. For example, tapping Group 1 and then Group 4 shows
`G1 + G4` on the command line. Double-tap a Group to select its current members as frozen fixtures.

Right-click a stored Group or press `[SET]` and tap it to open Group settings. You can also hold
a Group in the pool or enter `[SET] [GRP] <number> [ENT]`. **General** contains the name, icon
and color. Shortcuts show the same artwork as the pool. Press Enter after editing to save and close
settings. If a picker or another dialog is open, Enter acts there first and keeps Group settings open.
See [Group projection and phase](22-group-projection-and-phase.md) for spatial ordering.

A value programmed on a Group reaches every member that can hold it. A member without that
attribute is left alone rather than given a value it has no channel for: a colour set on a Group of
washes and profiles reaches the washes, and the profiles keep whatever they already had. Output and
the Fixture Sheet are unchanged either way, because neither has ever shown an attribute a fixture
does not have.

To assign a Group Master, press `[^SET]` (Shift and SET), choose the explicit Group, then press the destination
Playback. Every Playback targeting that Group controls one shared level. Changing a Playback to
**None** removes that assignment without changing the Group.

Open **Master** in Group settings to choose how that Group Master combines with overlapping
masters. **HTP** (highest takes precedence) uses the highest HTP fader level for each fixture.
**LoTP** (lowest takes precedence) sets an upper bound on the master level for the Group's fixtures.
If several LoTP masters overlap, the lowest sets the bound. A LoTP master can control a Group on
its own. At full it applies no reduction, and at zero it takes its fixtures to zero intensity.
**Flash** temporarily raises that master while the other masters stay in effect.

![Group pool with populated ordered Groups](../../assets/screenshots/panes/groups.png)

Use [Presets](23-presets.md) to store reusable attribute values.
