# Drafting e2e tests

Run from the repo root. Each script starts `server.py` in a temp folder and drives it with a local Chrome.

```sh
npm i --prefix tests playwright-core   # needs Google Chrome; set CHROME_PATH if it is not at /Applications/Google Chrome.app
node tests/check.js                    # also: live.js, fontsize.js, base.js, clipboard.js, dblclick.js, pagebar.js, undo.js, preview.js, booklet.js, zoom.js, zoomcentre.js, zorder.js, pagenum.js, mono.js, align.js, anchor.js, goto.js, arrows.js
```
