# Drafting project

This folder is an A5 flyer/booklet draft made with the Drafting tool (server.py + browser).
Each page is a single A5 portrait page (148 x 210 mm).

## Files
- project.json: the whole project and the source of truth. Keep it valid JSON.
- images/: image files referenced by image items.
- CLAUDE.md: this file.

## Live editing
You can edit project.json directly. A browser showing this project polls about every 500 ms and shows your change within about 1 s. Changes are not shown while someone is typing in or dragging an item, so they appear once that stops.

Write atomically: write `.project.json.tmp` in this folder, then rename it over `project.json`. A plain write can be read half-done.

## Defaults
Missing fields are filled in when the browser loads the file. Unknown fields are kept.
- ids: generated when missing (pages and items).
- page title: "Page N". Project title: "".
- text item: fontSize 12 (pt).
- item box: x 10, y 10, w 60, h 15 (percent of the page).

## Examples
Add a page (inside "pages"):
{"title": "Back", "items": [{"type": "text", "text": "Hello"}]}

Add a text item (inside a page's "items"):
{"type": "text", "text": "Open day", "fontSize": 20, "x": 8, "y": 30, "w": 84, "h": 14}

Add an image: copy the file to images/photo.jpg, then add (inside "items"):
{"type": "image", "src": "images/photo.jpg", "x": 10, "y": 10, "w": 50, "h": 30}

## Anchors
Every image and text item accepts an optional `anchor`: "tl" (default when missing), "tr", "bl" or "br". It names the page corner that x and y are measured from: x and y are the inset in % from that corner to the same corner of the item (x from the left or right edge, y from the top or bottom edge). w and h are unchanged.
Example: a text box 5% in from the bottom right corner: {"type": "text", "text": "Tickets 5 GBP", "fontSize": 14, "anchor": "br", "x": 5, "y": 5, "w": 40, "h": 10}
- When moving an existing item, keep its anchor and change only x, y, w and h.
- Change an anchor only when asked, or when placing a new item.

## Page titles
Write the name only, never the page number: "Cover", not "1. Cover". The UI shows the number.

## project.json shape
{
  "title": string,
  "version": 1,
  "pages": [                      // array order = page order
    {
      "id": string, "title": string,
      "items": [                  // array order = stacking order (later is on top)
        {"id": string, "type": "text", "text": string, "fontSize": number, "anchor": "tl", "x": number, "y": number, "w": number, "h": number},
        {"id": string, "type": "image", "src": "images/<file>", "anchor": "tl", "x": number, "y": number, "w": number, "h": number}
      ]
    }
  ]
}

Coordinates: x and w are percentages of the page width; y and h are percentages of the page height (0-100). Origin is the top-left corner, unless `anchor` says otherwise (see Anchors). `anchor` is optional; leave it out unless you place an item from another corner.
Stacking: items later in the list are drawn on top.
Page number: position in pages, from 1; not stored in project.json.
Text: plain text only, no formatting. fontSize is in pt, 6 to 72, measured against the 148 mm page width so it scales with the preview.
Text align: "left" (default) or "right" via `align`; missing or other values mean left.

## Status
Drafts are rough sketches, not final content. Wording, layout and images may change.
