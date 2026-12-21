# Drafting

A small browser tool for sketching A5 flyer and booklet pages. Each page is an A5 portrait preview with text boxes and images. Projects are saved as plain files in a folder you choose, so they can be read and edited by hand or by an AI agent.

Single static `index.html`, no build step, no dependencies.

## Run

```sh
cd /path/to/drafting
python3 -m http.server
```

Open http://localhost:8000 in Chrome or Edge. `localhost` counts as a secure context, which the folder picker requires. Opening `index.html` directly from disk may not work.

Click "Open project folder…" and pick a folder. If it has no `project.json`, a new project is created. The tool also writes `CLAUDE.md` if it is missing. Use `example-project/` to try an existing project.

## Using it

- Edit the project title and page titles directly.
- Add a page with "+ Page"; per page: move (arrows, or drag the ⠿ handle onto another page), duplicate, copy, paste (after this page), add text, add image, delete.
- Drag an item by its top strip; resize with the blue corner handle. Click text to edit; copy and paste text as usual.
- Insert an image with "+Image" or by pasting an image (when no text is focused).
- Select an item and press Delete or use "Delete item".
- Changes autosave about 500 ms after you stop editing.

## Project format

```
my-project/
  project.json   # the project (source of truth)
  images/        # image files referenced by items
  CLAUDE.md      # describes the format for agents
```

`project.json`:

```json
{
  "title": "Summer Open Day",
  "version": 1,
  "pages": [
    {
      "id": "...", "title": "Front",
      "items": [
        {"id": "...", "type": "text", "text": "Hello", "fontSize": 12, "x": 8, "y": 30, "w": 84, "h": 14},
        {"id": "...", "type": "image", "src": "images/abc123.png", "x": 10, "y": 10, "w": 50, "h": 30}
      ]
    }
  ]
}
```

- Page order is array order; item stacking is array order (later is on top).
- `x` and `w` are percentages of page width; `y` and `h` are percentages of page height. Origin is top-left.
- Text items are plain text only. `fontSize` is in pt (6 to 72, default 12, step 2 with the A+ / A- buttons). It is measured against the 148 mm A5 width, so it scales with the preview. A missing `fontSize` is read as 12.

See `example-project/` for a complete example.

## Limitations

- Chromium only (Chrome, Edge) because it uses the File System Access API.
- Single A5 pages only. No A4 sheets, spreads or imposition.
- The tool does not remember the folder between sessions; pick it again after reloading.
- Deleting an item does not delete its image file from `images/`.
- Pasting a page copied from another project may reference images that are missing in this one.
