# Desk interface and windows

ToskLight separates permanent Desktops from temporary full-window tools. The same windows can usually appear either as panes on a Desktop or as a full built-in workspace.

On a touchscreen, tap with one finger to select. In Fixture Sheet and Show Patch, drag one finger across rows to select several fixtures. Move two fingers together inside a pool, table, or scrollable window to scroll it. You can still drag the scrollbar with one finger or operate several playback faders at once.

## The shell

The left dock switches between **DESKTOPS** and **BUILT-INS**. Desktops are saved arrangements of panes. Built-ins open one tool at full size without changing the saved Desktop. The bottom command line, programmer controls, playback page controls, and Show menu remain available while moving between workspaces.

The Show menu contains show creation/loading, MVR exchange, Desk Setup, Help, development tools, system controls, and desk shutdown. Help itself is a split workspace: topics on the left and the selected Markdown page on the right.

The **DMX** control beside the command line opens **Running & Output**. Its title-bar tabs keep **Running**, **Desk State**, and **Active Programmers** in one modal; a **Visualizer** tab joins them only while an external Visualizer is connected. It opens on Running unless a warning routes directly to Desk State. **All Off** stays in the title bar on every tab and asks for confirmation before it releases every running playback, dynamic, and Programmer Preload. A red triangle with a white exclamation mark beside DMX means Desk State needs attention. Rejected commands stay marked on the current command line, while connection and critical desk failures use the top status message. Expected no-ops, such as Align with no fixtures selected, leave the desk unchanged without notices, errors or announcements.

With hardware connected, open **DMX > Desk State** to adjust **LED brightness**, **Gooseneck brightness**, and **Gooseneck color** beside the diagnostics. Move the color fader from blue at 0% to white at 100%. The desk applies and saves changes as you move each fader. These are the same controls as in **Desk Setup > Screens & playback**.

Every desk window carries the same window strip with **X**, fullscreen, and move controls. On the
main window the **X** quits ToskLight, because that window is the desk itself. On an optional screen
window the **X** closes only that screen; the screen keeps its configuration and reopens from
**Desk Setup → Screens**.

Outside fullscreen, drag a built-in's title or unused title-bar space to move the application
window. Title-bar buttons and other controls keep their normal actions. On a Desktop, dragging
a pane header moves that pane within the Desktop.

## Search bars

Search uses the same title-bar control in modals and regular windows. The search group is right-aligned immediately before every defined window or modal action. Its fixed order is magnifying glass, text, **X** while text is present, and the keyboard button. When a search offers additional options, the leading magnifying-glass area widens to include a chevron; press that leading area to open Options in a stacked dialog above the owning window or modal. Searches without options show the magnifying glass without a chevron or button behavior.

Typing filters immediately unless the feature page explicitly documents a different search operation. **X** clears the query, and the keyboard button opens the shared full-text keyboard.

## Desktops and panes

A Desktop uses a 24-column by 18-row grid. Create one with **New desktop** in the DESKTOPS dock. Open its settings to rename it, change its icon, set the default and minimum pool tile widths, clone the current layout, or delete it. At least one Desktop always remains.

Add a pane from the empty-cell picker or **Open Window**. Open Window groups descriptive pane choices into **Programming**, **Playback & Automation**, **Show & Visual**, and **Miscellaneous** title tabs. Macro Pool is under Programming. Running, Scheduler, and Help are under Miscellaneous. Cuelists is the single catalog entry for the integrated Pool, Cues, and Cuelist Settings workflow. Drag a pane by its header to move it. Open the pane settings to set its exact grid position and size, maximize it, change window-specific options, or remove it. Panes cannot overlap; moves and resizes are constrained to the grid.

In **Settings > Pane Settings**, edit **Pane title** to name that instance. The title does not rename its show objects or its pane type in Open Window.

For tiled panes, **Tile layout** chooses **Automatic squares** or **Fixed grid**. Automatic squares is the default for new panes and fits square tiles to the pane width. Fixed grid uses **Tile rows** and **Tile columns**, allowing rectangles; scroll to reach later entries.

Groups, Presets, Cuelists, Dynamics, Macros, Timecode, Media pools, and free-region Playbacks support these layouts. Existing layouts keep their appearance until changed. A Playback pane with controls or a mirrored Screen uses its authored arrangement. Hide controls and choose Free region for independent tile sizing.

Some options belong to one pane rather than the whole application. Examples include Stage 2D/3D view and Follow Preload, Preset family and pool color mode, Fixture ordering/filtering, the Playback arrangement, and the selected text file. Pool panes can use **Type colors** or **Individual colors**. Type colors use the configured object-type or Preset-family default. Individual colors show an item's explicit presentation color and use grey when none is assigned.

## Built-in windows

The operator windows are:

- **Stage** - 2D/3D selection, visualization, and Preload following. Use Show Patch for fixture and scenery placement.
- **Fixtures** and **Channels** - current values, source ownership, selection, and fixture/channel detail.
- **Groups** and **Presets** - reusable selection and attribute pools.
- **Cuelists**, **Cues**, and **Playbacks** - stored scenes, timing, assignment, and execution.
- **Dynamics** - animated attribute pools, editing, and running-source control.
- **DMX** - live universe output, raw overrides, and diagnostics. Output routes are configured in **Desk Setup > Outputs**.
- **Patch** - fixture IDs, modes, addresses, and multi-patch instances.
- **Playbacks** - configurable tiles or authored controls for shared assignments.
- **Desk Setup** and **Help** - persistent configuration and operator documentation.

**Running** is a pane-only window: add it to a Desktop with **Open Window**. It does not appear in the BUILT-INS dock. Hold **Shift** in BUILT-INS to reveal the alternate destinations: **Stage** becomes **Media**, **Fixtures** becomes **Groups**, **Cuelists** becomes **Timecode**, **Dynamics** becomes **Macros**, and **Channels** becomes **DMX**. Releasing **Shift** restores the normal destinations. Timecode and Macro Pool also remain available through **Open Window**.

Use the [Pane Reference](index.md) for a screenshot and settings explanation for every available operator pane.

## Multiple screens

Configure physical screens in **Desk Setup > Screens & playback**. Each optional screen has its own
name, physical window placement, playback layout, page mode, and either a configurable Desktop or
a view-only **Fixed full-screen pane**. **Own** changes pages independently, **Pinned** fixes one page, and **Follow surface** tracks another named surface. Follow chains cannot loop. Screen configuration belongs to the desk
installation, while show programming remains in the portable show file.

## Where settings are stored

Desktop layouts, screens, users, network inputs, output configuration, and pool presentation defaults live in desk data. Pool presentation keys include the active show identity so equal object numbers from different shows do not share an override; the preferences do not travel in a show file. Fixture patch, stage layout, groups, presets, Cuelists, and playbacks live in the active show. An unfinished command, open ordered selection/source gesture, page, and button state belong to the control desk. Confirmed temporary values belong to the desk's shared Programmer. Every connected surface sees the same values; Record stores them in the show.
