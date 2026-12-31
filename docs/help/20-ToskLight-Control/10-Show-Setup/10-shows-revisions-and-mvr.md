# Create, open, and save shows

Keep the native `.show` file as the production source. It contains the patch, installed positions, embedded fixture profiles, Groups, Presets, Cuelists, Playbacks, and other show objects. Desk configuration stays with the installation.

## Inspect the current show

Select **Current show** in the Show menu to open **Show Information**. It shows the current color programming model, available Attributes, fixture counts by type, and patch statistics. **Patched DMX universes** comes from the fixture patch. **Configured output universes** comes from the output routes, including disabled routes. **Parameters sent** counts the slots assigned by the patch across its splits and multi-patch copies.

## Create a show

Open the Show menu and choose **New Show**. Start with an empty show, a clean Demo Show, a template, or [an MVR import](18-mvr-exchange.md).

**Create Empty Show** immediately creates and autosaves a working show named **New Empty Show**, adding a number when needed. You can program before naming it. To name it, choose **Save**, change **Show name** and press **Name Empty Show**. This keeps the same show and its programming.

On a new installation, **Default Stage Show** is the working copy of the bundled Demo Show. Your changes autosave to that copy. **Load Clean Built-in Default** creates a separate fresh copy from the untouched bundled source.

Use [template shows](19-template-shows.md) for your own reusable starting rigs and programming.

## Load a show

1. Choose **Load** from the Show menu.
2. Open **Source: Internal** in the title bar and choose **Internal**, a listed **USB** drive, or **Network**.
3. Browse folders. The location bar above the table names the folder you are in; choose any step in it, or **Up one folder**, to go back.
4. Choose **Load Latest** beside the intended show.

Folders appear before `.show` files. Each show row includes its last-saved time and an ellipsis button. The ellipsis opens the revision table, with **Latest Autosave** first and named revisions below it. See [Named revisions and copies](17-revisions-and-copies.md) before loading an earlier version.

**Partial Load** opens the selected source's dependency and conflict preview without activating it. It is available for the latest autosave and named revisions.

## Save a revision or a new show

Choose **Save** in the Show menu. The current show name is already filled in.

- Keep the name and default internal location to save a revision. Enter a **Revision name** or leave it blank to use the date and time. Press **Save** at the top right. Edits continue to autosave after this restore point.
- Change **Show name** to create and open a separate internal show. If you enter a revision name, that revision belongs to the new show. Press **Save as New Show**.
- To make a reusable starting point, change the name and enable **Save as Template**.

## Save to another destination

Open **Source** in the title bar to choose Internal, a connected USB drive, or Network.

Click **Location** to expand the folder table. It lists the folders and the `.show` files already in the current folder, with the same location bar and **Up one folder** as Load Show. Open the destination folder, then collapse the table to keep its path visible above the name. Folder-read failures show an error in place of the folder list.

Choose **New Folder** to create a folder in the current location. ToskLight opens it and confirms **Created folder** below the table, so the next save lands inside it. New Folder is not offered on another desk's folders.

Saving to another folder creates an independent portable copy. The current show and named history remain intact.

To overwrite a show in the folder, choose its row or type its name. The row is highlighted, the name field warns that the show already exists, and the save action becomes **Replace Show**. ToskLight always asks before replacing: **Cancel** keeps the existing show, the folder, and the name you entered. A replaced show this desk already knows keeps its library name and identity, and a backup copy is stored with the desk's show backups first. The open show cannot be replaced this way, because it already autosaves.

For established internal shows, selecting an existing show as the destination opens a separate overwrite confirmation. Read [Named revisions and copies](17-revisions-and-copies.md) before confirming it. A failed save leaves an actionable status with the destination or reason.

## Program offline and merge back

Two programmers can work on one show at the same time on different desks and bring the work
together afterwards.

1. Choose **Save**, enable **Take Offline Copy** and give the copy a distinct name. Choose **Internal** or a USB drive, then press **Save as New Show**. The desk creates the **Offline copy: <name>** revision for merging and keeps the original open.
2. Open and program the copy on another desk. Keep programming the original here if you like.
3. Back on this desk, with the original open, press **Merge Show** and choose the copy.

The merge compares the copy with the show as it was when the copy was taken:

- Changes made on only one side are taken over without questions. A Cue changed on both sides for
  different fixtures merges fixture by fixture.
- Where both sides changed the same value differently, the list shows both values. Choose
  **Keep Mine** or **Take Theirs** for each, or decide all at once.
- When both sides stored the same Group or Preset number, both are kept: the copy's moves to the
  next free number and everything in the copy that used it follows. Macros whose command text
  names a moved number are listed so you can check them.

**Merge** first saves a named revision **Before merging <copy>** and then applies every change in
one step, so **[UND]** takes the whole merge back. If the show changes after you opened the
preview, preview again. A show that is not an offline copy of the open show cannot be merged; use
**Partial Load** to copy objects from it instead.

## Pair an iPhone remote

[Download Control and the iPhone Xcode project](https://tosklight.de/downloads/). On a Mac, open the extracted project, select your Apple development team and iPhone in Xcode, and run ToskLightRemote. The iPhone requires iOS 17 or later.

A paired iPhone can change the live show and trigger Playbacks. Pair only trusted phones. Access belongs to this desk and continues when you open a different show.

1. Connect the desk and iPhone to the same trusted lighting network. Open **ToskLight Remote** on the phone and allow local network access. Give the phone a recognizable name.
2. On the local desk, choose **Show > iPhone Remote > Pair iPhone**. Keep the code private and leave the dialog open.
3. On the phone, tap **Scan pairing code**, allow camera access and scan the code. **Choose QR image** also accepts an image of the code. Each code works once and expires after two minutes. Closing the dialog cancels an unused code.
4. Check the phone name under **Paired iPhones**. Close the dialog once the intended phone appears.

The phone stores the connection in Keychain. When you return to the app it tries the saved address immediately and discovers the paired desk via Bonjour if its address changes. Check the show name before sending commands. After an interruption check the desk state before repeating an action. The phone never resends live actions.

- **Command** shows the desk command line. Use its keys or enter a [command](../20-Programmer-and-Cues/01-command-line.md).
- **Select** lists Fixtures and Groups. Use **Add** to extend the current selection.
- **Presets** recalls a Preset for the selection. Filter by family to narrow the list.
- **Focus** lets you drag to aim and adjust available Pan, Tilt, Focus, Zoom and Dimmer values. Use **Fine ×0.1** for smaller steps.
- **Playback** lists triggerable Playbacks by page. Check the page and slot before tapping. Cue lists and timecode offer **GO** and **OFF**, Dynamics offer **ON** and **OFF**, and macros offer **GO**.

To disconnect a phone and prevent it reconnecting, open **Show > iPhone Remote**, choose **Revoke** beside its name and confirm **Revoke access**. **Forget this desk** on the iPhone only clears its saved connection. Revoke lost phones from Control.

If discovery fails, check **Local Network** access in iPhone Settings, Wi-Fi client isolation and Bonjour (mDNS). The QR code also carries the desk’s private network addresses. On a standard installation allow TCP port 25000 between the phone and the desk on the lighting network.

## Address fixtures with an iPhone

Tap **DMX** on the phone. The patch and DIP calculator work without a desk connection. Browsing addresses and calculating switch positions leave the desk unchanged.

- **Save offline** copies the connected desk’s patch onto the phone. Open **Saved on phone** to check the show name and save time. Save again after patch changes.
- **Open .show** reads an exported ToskLight show from Files. Download it to the phone before leaving Wi-Fi. Only the address list is saved. A successful import replaces the previous offline copy.
- Search by fixture number, name, model or address (for example `2.013`), or filter by universe. Copies and separately addressed splits have their own entries. Unpatched fixtures have no switch setting.
- Tap an entry to see the universe, start address, channel range and DIP switches. **Previous** and **Next** follow the filtered list. The trash button removes the copy from the phone. Revoking the phone at the desk cannot erase an offline copy.

When connected, tap **Highlight** on a fixture’s address page to select it on the desk and turn on its temporary Highlight look. This can change live DMX. Copies and splits share the same logical fixture. **Previous** and **Next** only browse. Tap **Highlight** on another fixture to move the look, or **Highlight off** on the highlighted fixture to release it. The fixture stays selected. Closing the page leaves Highlight under desk control.

A saved address can control the desk only when the show and patch entry match. Use **Live desk** if the saved copy is out of date. To start Highlight, use a patched address with the desk unlocked and outside Blind or Preview.

For a loose fixture, choose **DIP calculator** and enter its start address. **+** and **−** step one address at a time. Follow the fixture’s ON marking. The top numbers identify switches 1–9 and the lower numbers show their weights. For address 13, turn on switches 1, 3 and 4 (1 + 4 + 8).

**Address** matches Control’s DMX view. Nine binary switches can represent values up to 511. Check the fixture manual for address 512 and any extra mode switches. Use **Address − 1** only if the fixture manual specifies that all switches off selects address 1.

## Request the current show from another Control desk

1. Connect both desks to the same trusted lighting network and open the **Show** menu on both. Leave the menu open on the sending desk.
2. On the receiving desk choose **Load > Source: Internal > Network**. Choose **Refresh** if you opened the sender's menu later. Choose **Load Latest** beside the show you want.
3. Check the requesting desk's name, address and the show on the sending desk. Choose **Send copy** or **Decline**. An unanswered request expires after 60 seconds.

The sender keeps its active show. The receiver opens an independent copy. The transfer shares only the approved active show, without browsing the sending desk's library or providing remote control. Closing the Show menu on the sender cancels pending requests. If the application loses contact with its server, the offer expires after 30 seconds.

Both Control desks need a version with transfer requests. Discovery uses mDNS. The transfer uses TCP port 15000 on a standard installation and only listens on private network addresses while the Show menu is open. If a desk appears but cannot offer its show, check both Show menus and the firewall for that port on the trusted network.

## Load a rig from Architect

Choose **Network** in Load Show to find documents offered by Architect and other desks. Load the intended document to make it the active local show. An independently opened or saved `.show` copy stays independent.

Architect can bind a document to the active show on a Control desk. Rig edits then synchronize in both directions, while Cue programming, Programmer values, and playback operation stay on Control. Check Architect's sync status and resolve pending changes or conflicts before handing over the rig. See [Work with Control](../../10-ToskLight-Architect/07-control-and-transfer.md).

If discovery finds no document, open the saved portable `.show` file instead. Check that Architect has the intended show open and that both applications can communicate on the production network.

![Show menu and show-management actions](../../assets/screenshots/workflows/show-menu.png)

![Load the latest autosave or a named revision](../../assets/screenshots/workflows/show-load-revisions.png)
