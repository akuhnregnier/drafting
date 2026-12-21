# Drafting

A small browser tool for sketching A5 flyer and booklet pages. Each page is an A5 portrait preview with text boxes and images. Projects are saved as plain files in the folder you start the server from, so they can be read and edited by hand or by an AI agent.

Single static `index.html`, no build step, no dependencies.

## Usage

```sh
cd <any-directory> && python3 /path/to/drafting/server.py
```

Open the URL it prints (http://127.0.0.1:8765/) in any modern browser. An optional port argument changes the default: `python3 /path/to/drafting/server.py 9000`. Stop it with Ctrl+C.

- The server needs only Python 3 and listens on 127.0.0.1 only. Run it from the directory that should hold your projects.
- The page shows the projects folder at the top (the directory you ran the server from).
- The start page lists the projects in that directory (sub-folders that contain a `project.json`). Click "New project…" and enter a title.
- A new project creates `<any-directory>/<slug>/` with `project.json`, `images/` and `CLAUDE.md`. The slug comes from the title and gets a number suffix if it is taken. The folder name is fixed at creation, so renaming the title does not rename the folder.
- Pages are numbered from 1 by position: the number shows in each card's title row (edit) and above each page (preview). It is derived, never stored in `project.json`.
- The box in the header shows the current page: the left page of the topmost row under the header. Type a page number and press Enter to scroll its row to the top (out-of-range numbers are clamped; Escape cancels).
- Reopening the server later lists the same projects. "All projects" in the header returns to the list.
- To try the example, copy it into your projects directory first: `cp -R /path/to/drafting/example-project <any-directory>/`.

## Using it

- Edit the project title and page titles directly.
- "Preview" in the header shows the pages read-only, as a bound booklet reads: page 1 on the right with a blank left side, then pages 2 and 3, 4 and 5, and so on. It is for reading only (no A4 imposition) and stays live while agents edit the project. "Edit" returns to the editor.
- The editor lays the pages out the same way as Preview: in two columns when the window is wide enough, otherwise in one column in page order. Empty slots are just empty space. The layout stays at most two columns at any zoom.
- The "−" and "+" buttons in the header zoom the pages only (each step is about 1.118 times, so two steps make 1.25; from 50% to 300%; 100% is the default). The toolbar and the rest of the window keep their size. The zoom is kept in this browser (localStorage) and is not saved in `project.json`. Drag a card's hand icon onto another card to move that page to its place.
- A line at the top warns when the page count is not a multiple of 4 (a folded A4 booklet needs 4 pages per sheet) and says how many to add. It shows in both the editor and Preview, and updates as pages change or agents edit the project. Nothing is shown at 0 or a multiple of 4 pages.
- Double-click an empty spot on a page to add a text box there and start typing.
- The toolbar above the pages ("+ Page", "Duplicate", "Move left", "Move right", "+Text", "+Image") acts on the selected page. Select a page by clicking its card; click the empty background to clear the selection. With no page selected the toolbar buttons are disabled, except "+ Page", which adds a page at the end (or after the selected one).
- Each card has a hand icon at top left: drag it onto another page to reorder. The trash-can icon at top right deletes that page after a confirm. Pages that are not selected are dimmed.
- Stacking: a later item is drawn on top. Select an item, then use "Z +" / "Z −" (one step) or "To front" / "To back" in the header, or Ctrl/Cmd+] and [ (with Shift: to the front or back). New, pasted and dropped items go on top.
- Drag an item by its top strip; resize with the black corner handle. Click text to edit; copy and paste text as usual.
- Selected text box or image: arrow keys move it 0.5% of the page per press, Shift+arrow 5% (visual direction, anchor-aware). Ignored while typing, in Preview, or with no item selected.
- A text box's "L" and "R" buttons (next to A+ / A−, shown just outside the box on hover, selection or focus) align its text left or right; the active one is inverted. Left is the default.
- With an image or text box selected, the header's "TL" / "TR" / "BL" / "BR" buttons set its anchor: the corner of the page it is placed from. Switching does not move the item. Resizing keeps the anchor corner fixed; dragging moves the item.
- Page titles should not start with the page number (the page shows it): "Cover", not "1. Cover".
- Insert an image with "+Image" or by pasting an image (when no text is focused).
- Select an item (or a page by clicking its card) and use Ctrl/Cmd+C, X and V to copy, cut and paste it. A pasted item lands on the current page, a pasted page goes after the selected one. Pasting plain text makes a text box.
- Drag an image file or text from another app or window onto a page to place it where you drop it.
- Click an item's top strip, border or picture to select it without editing its text. Delete or Backspace removes the selected item (or use "Delete item"). Click inside a text box to edit it; Escape leaves the text and keeps the item selected.
- Changes autosave about 500 ms after you stop editing.
- Undo and Redo (header buttons, or Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl+Y) step back through your last 100 changes. A text box's typing is undone by the browser while you are in the box, and counts as one step when you leave it. Undo and Redo save at once. Changes that an agent makes to `project.json` count as a step too.
- Undo history is kept in memory for the open project only, so it is lost when you reload the page or leave the project.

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
- `anchor` (optional, images and text items): `tl` (default when missing), `tr`, `bl` or `br`. It names the page corner that `x` and `y` are measured from: `x` and `y` are the insets to the same corner of the item. E.g. `"anchor": "br", "x": 5, "y": 5` sits 5% in from the bottom right. The browser keeps the anchor when it saves, and only changes it with the anchor buttons.
- Text items are plain text only. `fontSize` is in pt (6 to 72, default 12, step 2 with the A+ / A- buttons). It is measured against the 148 mm A5 width, so it scales with the preview. A missing `fontSize` is read as 12.

See `example-project/` for a complete example.

## Agent editing

An agent (or you, in a text editor) can change `project.json` directly while the browser has the project open:

- The browser polls the project about every 500 ms and re-renders within about 1 s of a change. It waits while you are typing in or dragging something, then shows the external version.
- Saves send the version they were based on. If the file changed in between, the server answers 409 and the browser shows the external version, so the last writer does not silently overwrite the other.
- The loader is tolerant. Missing ids and fields get defaults (page title "Page N", text `fontSize` 12, box x 10, y 10, w 60, h 15), and the browser writes the filled-in file back. Unknown fields are kept. Invalid or partial JSON is ignored until it becomes valid again.
- Write files atomically (temp file in the same folder, then rename over `project.json`), so the browser never reads half a file.
- Images: copy the file into `images/` and reference it as `"src": "images/<file>"`.

`CLAUDE.md` in each project folder gives agents the format and examples. The template is `CLAUDE.template.md`.

## Limitations

- Single A5 pages only. No A4 sheets or imposition (out of scope). Preview shows booklet pairs for reading only.
- Deleting an item does not delete its image file from `images/`.
- Pasting a page copied from another project may reference images that are missing in this one.
