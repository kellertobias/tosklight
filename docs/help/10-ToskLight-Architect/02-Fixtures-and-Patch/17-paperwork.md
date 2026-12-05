# Lighting paperwork

Paperwork reads the current fixture patch, positions and gels. In Control, open **Show Patch**, then choose **Settings > Actions > Paperwork**. For a Show Patch pane, use **Pane Settings > Show Patch Actions > Paperwork**. In Architect, choose **Paperwork** in the patch sheet header.

| Report | Lists | Order |
| --- | --- | --- |
| **Fixture List** | Fixture ID, name, type, mode, DMX, position and color or gel. Select **Include notes** to add the fixture note. | Fixture ID |
| **DMX Sheet** | Each occupied address with its fixture, split, slot and channel. Fine bytes and reserved slots have their own rows. | Universe, then address |
| **Packing List** | Fixture types and quantities, including multi-patch copies. | Type |

The Fixture List uses the Position Reference name when assigned and stage coordinates in metres for fixtures placed directly on the stage. **Unpatched** fixtures appear in the Fixture List and count toward the Packing List. The DMX Sheet lists assigned addresses. Venue objects stay out of the reports.

## Export

- **Export CSV** saves the selected report as a CSV file.
- **Copy CSV** copies the same data to the clipboard.
- **Print / PDF** opens the print dialog with the selected report. Choose **Save as PDF** in the print dialog to write a PDF.

To print a plot with fixture symbols and labels, use Architect's [plan pages](../05-draw-and-print-plans.md).
