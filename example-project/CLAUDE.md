# Drafting project

This folder is an A5 flyer/booklet draft made with the Drafting tool (index.html).
Each page is a single A5 portrait page (148 x 210 mm).

## Files
- project.json: the whole project. It is the source of truth. Keep it valid JSON.
- images/: image files referenced by image items.
- CLAUDE.md: this file.

## project.json
{
  "title": string,
  "version": 1,
  "pages": [                      // array order = page order
    {
      "id": string,
      "title": string,
      "items": [                  // array order = stacking order (later is on top)
        {"id": string, "type": "text", "text": string, "fontSize": number, "x": number, "y": number, "w": number, "h": number},
        {"id": string, "type": "image", "src": "images/<file>", "x": number, "y": number, "w": number, "h": number}
      ]
    }
  ]
}

Coordinates: x and w are percentages of the page width; y and h are percentages of the page height (0-100). Origin is the top-left corner.
Text: plain text only, no formatting. fontSize is in pt (points), 6 to 72, default 12, measured against the 148 mm page width so it scales with the preview. A missing fontSize means 12.

## Status
Drafts are rough sketches, not final content. Wording, layout and images may change.
