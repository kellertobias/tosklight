# Fixture workflows in Control

Use a disposable show. Browser coverage lives in `tests/fixture-workflows.spec.ts` and `tests/fixture-id-programming.spec.ts`.

## Patch and value dialogs

1. Open Show Patch and its attached settings, then a standalone Fixture Sheet pane’s settings. Check the square and rounded corners, tab changes and Close at 1600 × 1000 and 1024 × 540.
2. Open **+ Add fixture**. Scroll the Generic fixtures, search for Fogger, then clear the search. Check the title meets the frame and the order returns to dimmers, LEDs, blinders, other lights and effects.
3. Press Return in each editable placement field, including split addresses. Check a valid batch adds once. Invalid addresses or counts leave the editor open. Enter in a nested keyboard only commits the field.
4. In Location and Fixture ID, open Shortcuts by touch and keyboard. Check the available keys match the pad. Escape returns to the unchanged draft without issuing a desk command.

## Selection and placement

1. Drag across visible rows in either direction in both tables. Check the rectangle follows the pointer, Ctrl-drag adds rows and Escape cancels. Verify click, Ctrl-click, Shift-click and SET still work.
2. Select five fixtures. Open Location on one of them. Set an XY grid of three columns with X −4 THRU 4 and Y 2 THRU 4. Check Cancel, then apply. Expect the first three fixtures at X −4, 0 and 4 on Y 2, the last two at X −4 and 0 on Y 4. Reopen the show and verify all coordinates, including each original Z and rotation.
3. Try XZ and YZ, negative and descending endpoints, one row and one column. Check malformed ranges and invalid columns cannot move fixtures.

## Programming number

1. Program a moving light as fixture 101 with a stored default, preset and cue. Change its ID to 201 through SET. Compare all output slots, the stored patch and head references before and after the edit.
2. Check 201 selects the same head, 101 no longer selects it, and Fixture Sheet and Show Patch show 201. Save and reopen. Recall the group, preset and cue, then verify the stored default with programming released.
3. Repeat with a right-click on an unpatched fixture. It stays unpatched. Check Cancel, zero and duplicate IDs leave the patch untouched.
