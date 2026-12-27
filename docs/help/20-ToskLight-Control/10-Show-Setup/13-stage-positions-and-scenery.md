# Check the rig on Stage

Stage is a selection and viewing surface for the show's saved rig. Edit installed positions in **Show > Show Patch**, or use Architect's CAD tools. Every Stage view uses those same 3D positions.

Control Stage provides a 2D plan and a lightweight 3D wireframe view. For full lighting, haze, and shadows, open the [separate Visualizer](../../10-ToskLight-Architect/11-visualizer.md).

In 2D, choose a view from above, front, back, or either wing in Stage settings. Moving a fixture in Patch updates every view. The 2D view has no separate fixture arrangement to maintain.

Choose **Select fixtures** to work on the Programmer selection, or **Navigate** to orbit and inspect. Navigation leaves fixture positions unchanged. **Open Stage Renderer** under **Show Patch > Settings > Actions** opens the dedicated Visualizer beside the patch.

When opened from Control, including from **Tools**, the dedicated Visualizer follows Control’s
internal output bus. You can watch Programmer and playback changes without enabling external
DMX output or configuring a network route. The window keeps its own camera.

![Stage selection and view controls](../../assets/screenshots/workflows/stage-window-2d.png)

## Assign a layer to several fixtures

In **Show Patch**, select the fixtures, then right-click the **Layer** cell of any selected fixture or press `[SET]` and touch the cell. Choose a layer in the sidebar. The whole selection moves together, including selected fixtures hidden by the current layer filter. Choose **Default** to return them to the default layer. Editing a row outside the selection moves just that fixture.

## Spread physical copies

In **Show Patch**, select the main row and its multi-patch copies together. Open a Location or Rotation axis on a selected row and enter a range. Each selected physical lamp takes one position in the spread. The copies still share one programming ID.

## Leave a gap in a spread

Select six fixtures in order. Open **Location X** on a selected row and enter \`-4 THRU -2 + 2 THRU 4\`. Press Enter. The first three fixtures go to −4, −3 and −2 metres. The next three go to 2, 3 and 4 metres.

Use **T** for **THRU** and **A** for **+** in these numeric editors. You can type the example as \`-4T-2A2T4\` or use the keypad. The **ß** shortcut still enters **THRU**. Use **−** to toggle the sign of the current number.

**+** starts a separate range in Location, Rotation and grid axis ranges. Each range needs at least two positions. ToskLight divides the positions evenly in selection order, giving one extra position to each earlier range until all are assigned. For a grid, count columns on the first axis and rows on the second.

## Place fixtures in a grid

1. Open **Show > Show Patch** and select the fixtures in placement order. Drag across visible rows to select them in table order.
2. Press `[SET]` and touch a selected fixture’s Location cell, or right-click the cell. Choose **Grid**. A single value or a THRU spread is still available in the original editor.
3. Choose **XY**, **XZ** or **YZ**. Touch each axis range and enter the two endpoints in metres with `[THRU]` between them. Confirm each range with Enter. Reverse the endpoints to reverse the direction.
4. Set **Columns** and check the row count. **Apply grid** saves all locations together. Closing the grid returns to the editor without moving any fixtures.

For nine fixtures, choose **XY**, set X to `-4 THRU 4`, Y to `2 THRU 4` and **Columns** to 3. The first row runs through X −4, 0 and 4 at Y 2. The next rows are at Y 3 and 4. Every fixture keeps its Z coordinate and rotation.

The first axis runs across each row. The second advances between rows. A partial last row starts at the same first coordinate. A single row or column uses the start of its range. Multiple heads of one physical fixture occupy one grid position.

## Inspect dark fixtures

In 3D, **Beam direction guidelines** draws a dotted aim line for a directional emitter while it is off. The setting starts off and is shared by Control's Stage window and panes; fixed additional screens retain their own choice. It is unavailable in 2D.

Broad sources such as strobes and Sunstrips remain visible without an aim line. Check their orientation in Patch and the fixture's model.

## Add or change scenery

Use the [shared patch guide](../../10-ToskLight-Architect/02-Fixtures-and-Patch/index.md) to add Venue objects. [Build the venue](../../10-ToskLight-Architect/04-build-the-venue.md) covers generated objects, dimensions, imported venue models, and placement. Venue objects remain in Patch and Stage and travel with the show.

Patch layers control the same scenery and lights in Stage and the Visualizer. Standalone MVR geometry is reported as an import warning; recreate required scenery as Venue objects.

## Compare live and pending looks

**Follow Preload** selects whether a Stage view displays live output or the pending Preload scene. Two panes can make different choices, so both looks can remain visible while you prepare a transition.

Stage is a programming aid. Confirm color, focus, beam, and intensity on real fixtures, and inspect DMX output when diagnosing a mismatch.

![Stage display settings](../../assets/screenshots/workflows/stage-settings.png)
