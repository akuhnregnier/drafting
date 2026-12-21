// Anchors e2e: tl/tr/bl/br for text and images (checked against the page box), the anchor selector,
// resize and drag keeping the anchor, external edits, copy/paste, duplicate, undo, preview, and
// example page titles. Run: node anchor.js
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, sleep, writePng } = require('./harness');

const PORT = 8779;
const near = (a, b) => Math.abs(a - b) <= 1; // pixels

const txt = (id, extra) => ({ id, type: 'text', text: id, fontSize: 12, ...extra });
const img = (id, extra) => ({ id, type: 'image', src: 'images/pixel.png', ...extra });
// Items are spread over the page so none overlaps another (a drag or click must hit its own item).
const FIXTURE = {
  title: 'Anchor Flyer',
  version: 1,
  pages: [{
    id: 'pa',
    title: 'Front',
    items: [
      txt('tl', { x: 5, y: 5, w: 20, h: 10 }), // no anchor field
      txt('tr', { anchor: 'tr', x: 5, y: 5, w: 20, h: 10 }),
      txt('bl', { anchor: 'bl', x: 5, y: 5, w: 20, h: 10 }),
      txt('br', { anchor: 'br', x: 5, y: 5, w: 20, h: 10 }),
      img('itl', { x: 5, y: 30, w: 20, h: 10 }),
      img('itr', { anchor: 'tr', x: 5, y: 30, w: 20, h: 10 }),
      img('ibl', { anchor: 'bl', x: 5, y: 40, w: 20, h: 10 }),
      img('ibr', { anchor: 'br', x: 5, y: 40, w: 20, h: 10 }),
      txt('sel', { x: 8, y: 60, w: 28, h: 8 }), // selector test (no anchor field)
      txt('rs', { anchor: 'br', x: 40, y: 40, w: 20, h: 10 }), // resize test
      txt('ext', { anchor: 'br', x: 35, y: 25, w: 20, h: 8 }), // external edit test
      txt('plain', { x: 10, y: 20, w: 30, h: 8 }), // never anchored
    ],
  }],
};

// Where an item must be on the page: x and y are insets from its anchor corner (missing = tl).
// pb is the inside of the page (its 1px border removed), which is what percentages refer to.
const expected = (pb, it) => {
  const a = it.anchor || 'tl';
  const w = (it.w / 100) * pb.width, h = (it.h / 100) * pb.height;
  const L = a[1] === 'r' ? pb.x + pb.width - (it.x / 100) * pb.width - w : pb.x + (it.x / 100) * pb.width;
  const T = a[0] === 'b' ? pb.y + pb.height - (it.y / 100) * pb.height - h : pb.y + (it.y / 100) * pb.height;
  return { L, T, w, h };
};
const rectOf = (b) => ({ L: b.x, T: b.y, w: b.width, h: b.height });
const fitsRect = (b, r) => !!b && near(b.x, r.L) && near(b.y, r.T) && near(b.width, r.w) && near(b.height, r.h);

(async () => {
  const srv = await startServer(PORT);
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404|409/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('dialog', (d) => d.accept());

  const R = {};
  const idle = () => sleep(900); // autosave runs 500 ms after the last edit
  const created = await raw(PORT, 'POST', '/api/projects', { body: JSON.stringify({ title: 'Anchor Flyer' }) });
  const dir = JSON.parse(created.body).dir;
  const folder = path.join(srv.cwd, dir);
  const projFile = path.join(folder, 'project.json');
  fs.mkdirSync(path.join(folder, 'images'), { recursive: true });
  writePng(path.join(folder, 'images'));
  const disk = () => JSON.parse(fs.readFileSync(projFile, 'utf8'));
  const diskItem = (id) => disk().pages[0].items.find((i) => i.id === id);
  // Agent-style write: temp file in the same folder, then rename over the target.
  const agentWrite = (obj) => {
    const tmp = path.join(folder, '.agent.tmp');
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
    fs.renameSync(tmp, projFile);
  };
  agentWrite(FIXTURE);

  const pageBox = async () => {
    const b = await page.locator('#grid .page').first().boundingBox();
    return { x: b.x + 1, y: b.y + 1, width: b.width - 2, height: b.height - 2 };
  };
  const boxOf = (id) => page.locator(`#grid .item[data-id="${id}"]`).boundingBox();
  const placed = async (id) => fitsRect(await boxOf(id), expected(await pageBox(), diskItem(id)));
  const grip = (id) => page.locator(`#grid .item[data-id="${id}"] .grip`);
  const select = (id) => grip(id).click();
  const anchorBtn = (a) => page.locator(`#anchors button[data-anchor="${a}"]`);
  const setAnchorBtn = async (a) => { await anchorBtn(a).click(); await idle(); };
  const undoBtn = () => page.click('#undo').then(idle);
  const copyPaste = async () => {
    const dt = await page.evaluateHandle(() => {
      const d = new DataTransfer();
      document.body.dispatchEvent(new ClipboardEvent('copy', { clipboardData: d, bubbles: true, cancelable: true }));
      return d;
    });
    await page.evaluate(([d]) => {
      document.activeElement?.blur();
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
    }, [dt]);
    await idle();
  };

  await page.goto(srv.url);
  await page.locator('#list li', { hasText: dir }).locator('button').click();
  await page.waitForSelector('#grid .item');
  await idle();

  // (1) All four anchors, text and image, sit at their corner of the page.
  const pb0 = await pageBox();
  for (const it of FIXTURE.pages[0].items.slice(0, 8)) {
    R[`corner:${it.id}:${it.anchor || 'tl'}`] = fitsRect(await boxOf(it.id), expected(pb0, it));
  }

  // (2) Selector: changing the anchor does not move the item, and x and y are rewritten to match.
  await select('sel');
  const selBefore = rectOf(await boxOf('sel'));
  await setAnchorBtn('br');
  R.selSetBr = diskItem('sel').anchor === 'br';
  R.selXYRewritten = diskItem('sel').x === 64 && diskItem('sel').y === 32; // 100-8-28, 100-60-8
  R.selNoVisualMove = fitsRect(await boxOf('sel'), selBefore);
  R.selRenderedAtCorner = await placed('sel');
  R.selPressedShown = (await anchorBtn('br').getAttribute('aria-pressed')) === 'true'
    && (await anchorBtn('tl').getAttribute('aria-pressed')) === 'false';
  for (const a of ['tr', 'bl', 'tl']) {
    await setAnchorBtn(a);
    R[`selNoMove:${a}`] = fitsRect(await boxOf('sel'), selBefore) && (await placed('sel'));
  }
  R.selBackToTl = diskItem('sel').anchor === 'tl' && diskItem('sel').x === 8 && diskItem('sel').y === 60;

  // (3) Resize from the corner opposite the anchor: the anchor corner (bottom right) stays fixed.
  await select('rs');
  const rsBefore = rectOf(await boxOf('rs'));
  const handle = await page.locator('#grid .item[data-id="rs"] .rs').boundingBox();
  const hx = handle.x + handle.width / 2, hy = handle.y + handle.height / 2;
  await page.mouse.move(hx, hy);
  await page.mouse.down();
  await page.mouse.move(hx - 30, hy - 20, { steps: 6 });
  await page.mouse.up();
  await idle();
  const rsAfter = await boxOf('rs');
  R.resizeKeepsCornerFixed = near(rsAfter.x + rsAfter.width, rsBefore.L + rsBefore.w)
    && near(rsAfter.y + rsAfter.height, rsBefore.T + rsBefore.h);
  R.resizeGrew = rsAfter.width > rsBefore.w + 20 && rsAfter.height > rsBefore.h + 10;
  R.resizeKeepsAnchorAndXY = diskItem('rs').anchor === 'br' && diskItem('rs').x === 40 && diskItem('rs').y === 40
    && diskItem('rs').w > 20;
  R.resizeRendered = await placed('rs');

  // (4) External edit moves x and y of a br item: it renders at the corner, and after the browser's next
  // save the file still has anchor br with the new x and y.
  await page.evaluate(() => document.activeElement?.blur());
  const next = disk();
  Object.assign(next.pages[0].items.find((i) => i.id === 'ext'), { x: 20, y: 30 });
  agentWrite(next);
  await sleep(1200);
  const want = { anchor: 'br', x: 20, y: 30, w: 20, h: 8 };
  R.externalRendersAtCorner = fitsRect(await boxOf('ext'), expected(await pageBox(), want));
  await page.fill('#title', 'Anchor Flyer 2'); // a UI save, so the browser writes the file
  await idle();
  R.titleSaved = disk().title === 'Anchor Flyer 2';
  R.externalAnchorKeptOnDisk = diskItem('ext').anchor === 'br' && diskItem('ext').x === 20 && diskItem('ext').y === 30;
  R.externalStillAtCorner = fitsRect(await boxOf('ext'), expected(await pageBox(), want));

  // (5) An item without anchor stays without one after UI saves (title, drag). Dragging keeps the anchor of ext.
  R.plainNoAnchorAfterTitleSave = !('anchor' in diskItem('plain'));
  await select('plain');
  const g = await grip('plain').boundingBox();
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2 + 15, g.y + g.height / 2, { steps: 5 });
  await page.mouse.up();
  await idle();
  R.plainMovedNoAnchor = !('anchor' in diskItem('plain')) && diskItem('plain').x !== 10;
  await select('ext');
  const eg = await grip('ext').boundingBox();
  await page.mouse.move(eg.x + eg.width / 2, eg.y + eg.height / 2);
  await page.mouse.down();
  await page.mouse.move(eg.x + eg.width / 2 - 10, eg.y + eg.height / 2, { steps: 5 });
  await page.mouse.up();
  await idle();
  R.dragKeepsAnchor = diskItem('ext').anchor === 'br' && diskItem('ext').x > 20;

  // (6) Paste keeps the anchor (copy is 3% down and right on the page, measured from its corner).
  await select('ext');
  const extBefore = diskItem('ext');
  await copyPaste();
  const items = disk().pages[0].items;
  const pasted = items[items.length - 1];
  R.pasteAddedItem = items.length === FIXTURE.pages[0].items.length + 1;
  R.pasteKeepsAnchor = pasted.anchor === 'br' && pasted.id !== 'ext'
    && near(pasted.x, extBefore.x - 3) && near(pasted.y, extBefore.y - 3);
  R.pasteRendered = await placed(pasted.id);

  // (7) Duplicate page: the copy keeps every anchor (and the item without one keeps none). Undo removes it.
  await page.locator('#grid .card .pagehead input').first().click();
  await page.locator('#pagebar button', { hasText: 'Duplicate' }).click();
  await idle();
  const dupItems = disk().pages[1]?.items || [];
  const anchorsOf = (list) => JSON.stringify(list.map((i) => i.anchor ?? null));
  R.duplicateKeepsAnchors = !!disk().pages[1] && anchorsOf(dupItems) === anchorsOf(disk().pages[0].items)
    && dupItems.every((it, i) => it.id !== disk().pages[0].items[i].id);
  await undoBtn();
  R.undoRemovesDuplicate = disk().pages.length === 1;

  // (8) Undo keeps the anchor: an anchor change is undone back to br, at the same place.
  await select('ext');
  const extNow = diskItem('ext');
  await setAnchorBtn('tl');
  R.selectorChangedToTl = diskItem('ext').anchor === 'tl';
  await undoBtn();
  R.undoRestoresAnchor = JSON.stringify(diskItem('ext')) === JSON.stringify(extNow);
  R.undoRendered = await placed('ext');

  // (9) Preview honours every anchor, read-only.
  await page.click('#preview');
  await sleep(300);
  const pbPv = await pageBox();
  for (const it of disk().pages[0].items) R[`preview:${it.id}`] = fitsRect(await boxOf(it.id), expected(pbPv, it));
  await page.click('#preview'); // back to Edit
  await page.waitForSelector('#grid .grip');

  // (10) Example project: anchors are used, and no page title starts with its number (digit then punctuation).
  const example = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'example-project', 'project.json'), 'utf8'));
  const exItems = example.pages.flatMap((p) => p.items);
  R.exampleUsesAnchors = exItems.some((i) => i.anchor === 'br') && exItems.some((i) => i.anchor === 'bl');
  R.exampleTitlesNoPageNumber = example.pages.every((p) => !/^\s*\d+[^\w\s]/.test(p.title));

  R.errors = errors.length ? errors : 'none';
  console.log(JSON.stringify(R, null, 2));
  const failed = Object.entries(R).filter(([, v]) => v === false).map(([k]) => k);
  console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL CHECKS PASSED');
  await browser.close();
  srv.stop();
  process.exit(failed.length || errors.length ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
