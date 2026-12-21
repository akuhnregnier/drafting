# Drafting

A small browser tool for sketching A5 flyer and booklet pages. Each page is an A5 portrait preview with text boxes and images. Projects are saved as plain files in a folder you choose, so they can be read and edited by hand or by an AI agent.

Single static `index.html`, no build step, no dependencies.

## Usage

```sh
cd ~/flyers && python3 /path/to/drafting/server.py
```

Open the URL it prints (http://127.0.0.1:8765/) in any modern browser. An optional port argument changes the default: `python3 /path/to/drafting/server.py 9000`. Stop it with Ctrl+C.

- The server needs only Python 3 and listens on 127.0.0.1 only. Run it from the directory that should hold your projects.
- The start page lists the projects in that directory (sub-folders that contain a `project.json`). Click "New project…" and enter a title.
- A new project creates `~/flyers/<slug>/` with `project.json`, `images/` and `CLAUDE.md`. The slug comes from the title and gets a number suffix if it is taken. The folder name is fixed at creation, so renaming the title does not rename the folder.
- Reopening the server later lists the same projects. "All projects" in the header returns to the list.
- To try the example, copy it into your projects directory first: `cp -R /path/to/drafting/example-project ~/flyers/`.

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

- Single A5 pages only. No A4 sheets, spreads or imposition (out of scope).
- Deleting an item does not delete its image file from `images/`.
- Pasting a page copied from another project may reference images that are missing in this one.
