# Per-head default values

The operator workflow is defined in [Store defaults for selected heads](../help/20-ToskLight-Control/20-Programmer-and-Cues/02-selecting-and-setting-values.md#store-defaults-for-selected-heads).

## HEAD-DEFAULTS-001 — Store families consecutively without clearing

1. Patch three moving heads from the same profile. Select the first two.
2. Program different Positions for those two heads and a shared Color. Keep the third head unselected.
3. Capture the complete normal Programmer values and selection as the comparison basis.
4. Press REC and click the existing Position encoder family button. Confirm Overwrite Default.
5. Verify the complete Programmer and selection still match the comparison basis.
6. Press REC and click Color. Confirm Overwrite Default. Verify the same Programmer and selection again.
7. Clear selection, then clear Programmer values. With Playbacks off, verify that both selected heads output their own stored Positions and Color. The third head uses its built-in defaults.
8. Select those heads again, press REC and click Position. With no Position programmed, Overwrite Default is disabled and Reset to Built-in Default remains available.
9. Reset Position. Verify Color defaults remain stored and Position returns to its profile fallback. Undo restores the stored Positions.

## HEAD-DEFAULTS-002 — Cancel, head ownership and saved show

1. On a multi-head fixture, select one logical head and store a Color default. Verify other independent heads retain their defaults.
2. Open the defaults dialog from a Group selection, then Cancel. Verify stored defaults, Programmer values and selection are unchanged.
3. Record defaults from that Group, then add a fixture to the Group. Verify the new member has no default authored by the earlier store.
4. Save and reopen the show. Verify stored defaults, stable head identities and resulting idle output survive.
5. Open a supported show with no default overrides. Verify its existing output is preserved.
6. Confirm Blackout and Grand Master still affect deliberately nonzero default Intensity. An active Programmer or Playback Intensity of zero must override the default.
7. Capture actual Art-Net and sACN output and compare the admitted values to Stage's observed output. Record packet validation separately from display evidence.
8. Delete a selected target or change the active show while its defaults dialog is open. Confirmation must refuse the stale capture without writing to another target or show.
