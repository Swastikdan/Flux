# Flux interface audit

Source review of `a205d40`. This review covers shared components and screen layouts. Device rendering and interaction checks remain open.

| Surface | Finding | Decision |
| --- | --- | --- |
| Web navigation, hero and search | The header applied its own padding outside the page width limit. Three components repeated the compact header height. | Use the page gutter inside the same maximum width. The header, sticky search and both hero states read one responsive height. |
| Web shelves and folders | A 12px snap inset competed with 4px, 0px and 6px content insets. | Match scroll padding to each container so the next item lands on the same edge. |
| Mobile catalog and title | The final card added another 10–12dp after the page gutter. | Count the last cell gap once. Align both ends to the 20dp grid. |
| Mobile search | Four fields used 46–52dp heights and different clear controls. | Share one field. The clear action stays in the same place across screens, including title identification. |
| Mobile settings, controls and overlays | Section gaps ranged from 12–16dp. Sheets used 0.33dp outlines, search results 0.5dp and controls 0.75dp. | Use the [mobile spacing rules](MOBILE_DESIGN_SYSTEM.md#6-radii--spacing-defaults). Keep artwork treatments, switches and selection emphasis independent. |
| Landing and guides | Narrow layouts mixed 4% and 5% margins. Guide links had 34px targets. | Share a responsive gutter with a 16px floor and use 44px links in the compact guide. Preserve narrower reading widths. |
| macOS GPUI | Settings use 18px card padding and 14px between cards. The row helper uses space for separation. | Preserve the desktop density. Check long values and controls at narrow window widths. |
| Android TV | The six-column grid uses 14dp gaps and asymmetric side insets. Connection controls highlight focus with a 3dp stroke. | Keep focus emphasis. Check first and last columns with a remote before adjusting insets. |

## Typography and icons for review

Mobile and the landing site ship Google Sans. Web, GPUI and TV use Archivo. Keep the installed faces pending a comparison of long titles, tab labels and metadata at larger text sizes. The offline preview uses system fonts and demonstrates hierarchy only.

Keep the detail back arrow and settings chevron for now. Compare a single chevron across both flows if users interpret the current controls as different actions. Preserve filled and outline tab states so selection remains visible without color.

## Visual checks before release

- At 320px, either side of 768px and above 1696px, compare the header, hero, loaded cards and placeholders. Scroll to both ends and tab through the shelf in both web themes.
- On a phone and tablet, enter and clear a query on all four screens. Check keyboard dismissal, long labels and the first and last cards with the sidebar visible.
- Open a sheet over dark artwork. Check that the edge remains visible, the selected row is distinct and the last action clears the system inset.
