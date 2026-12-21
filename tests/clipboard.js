// Clipboard and drag and drop: copy, cut, paste and drop of items, pages, images and text.
// Synthetic events carry real DataTransfer objects. Run: node clipboard.js
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, sleep, PNG } = require('./harness');

const PORT = 8769;
const CLIP = 'application/x-drafting+json';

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
  const dir = path.join(srv.cwd, 'clip-flyer');
  const disk = () => JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8'));
  const items = () => disk().pages[0].items;
  const idle = () => sleep(900); // autosave runs 500 ms after the last edit
  const card = () => page.locator('.card').nth(0);
  const item = (i) => card().locator('.item').nth(i);
  const itemWithText = (t) => card().locator('.item', { has: page.locator('.txt', { hasText: t }) });

  // Real selection: click the item's grip (selects the item, not its text), or the page's Drag handle.
  const selectItem = (locator) => locator.locator('.grip').click();
  const selectPageCard = async () => {
    await card().locator('.handle').click();
    await page.evaluate(() => document.activeElement?.blur());
  };

  // Synthetic clipboard events on the page. Copy and cut return the DataTransfer that was filled.
  const copyEvent = (type = 'copy') => page.evaluateHandle((t) => {
    const d = new DataTransfer();
    document.body.dispatchEvent(new ClipboardEvent(t, { clipboardData: d, bubbles: true, cancelable: true }));
    return d;
  }, type);
  // inText: paste into the focused text box (native); otherwise paste with nothing focused.
  const pasteEvent = (dt, inText = false) => page.evaluate(([d, useText]) => {
    if (!useText) document.activeElement?.blur();
    const target = useText ? document.activeElement : document.body;
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
  }, [dt, inText]);
  const textDt = (text) => page.evaluateHandle((t) => {
    const d = new DataTransfer();
    d.setData('text/plain', t);
    return d;
  }, text);
  const fileDt = () => page.evaluateHandle((b64) => {
    const d = new DataTransfer();
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    d.items.add(new File([bytes], 'pixel.png', { type: 'image/png' }));
    return d;
  }, PNG.toString('base64'));
  // Drop on the page of card 0 at a point given in percent of the page.
  const drop = (dt, px, py) => page.evaluate(([d, x, y]) => {
    const pg = document.querySelector('.card .page');
    const r = pg.getBoundingClientRect();
    pg.dispatchEvent(new DragEvent('drop', {
      dataTransfer: d, bubbles: true, cancelable: true,
      clientX: r.left + (x / 100) * r.width, clientY: r.top + (y / 100) * r.height,
    }));
  }, [dt, px, py]);
  const near = (a, b) => Math.abs(a - b) < 1.5;

  // Setup: create a project through the API and open it in the browser.
  const created = await raw(PORT, 'POST', '/api/projects', { body: JSON.stringify({ title: 'Clip Flyer' }) });
  R.created = created.status === 201;
  await page.goto(srv.url);
  await page.locator('#list li button').first().click();
  await page.waitForSelector('.card');

  // (1) Text box with a non-default size, so the copy has something to keep.
  await page.locator('#pagebar button', { hasText: '+Text' }).click();
  await page.keyboard.type('Hello');
  await card().locator('.item').first().hover();
  await card().locator('.fs button', { hasText: 'A+' }).click();
  await idle();
  R.textBoxReady = items().length === 1 && items()[0].text === 'Hello' && items()[0].fontSize === 14;

  // (2) Copy text box, paste: second text box with the same text and fontSize.
  await selectItem(item(0));
  const copied = await copyEvent();
  R.copyCarriesItem = await copied.evaluate((d) => JSON.parse(d.getData('application/x-drafting+json')).item.text === 'Hello');
  await pasteEvent(copied);
  await idle();
  R.textPasteMakesBox = items().length === 2 && items()[1].type === 'text' && items()[1].text === 'Hello'
    && items()[1].fontSize === 14 && items()[1].id !== items()[0].id;

  // (3) Paste an image file: image item on the page and the file in images/.
  await pasteEvent(await fileDt());
  await idle();
  const pastedImg = items()[2];
  R.imagePasteItem = items().length === 3 && !!pastedImg && pastedImg.type === 'image';
  R.imagePasteFile = !!pastedImg && fs.existsSync(path.join(dir, pastedImg.src));

  // (4) Copy the image item, paste: duplicate that points at the same file.
  await selectItem(item(2));
  await pasteEvent(await copyEvent());
  await idle();
  R.imageCopyPaste = items().length === 4 && items()[3].type === 'image'
    && items()[3].src === pastedImg.src && items()[3].id !== pastedImg.id;

  // (5) Plain text paste makes a text box.
  await pasteEvent(await textDt('Plain words'));
  await idle();
  R.plainTextPaste = items().length === 5 && items()[4].type === 'text' && items()[4].text === 'Plain words';

  // (6) Image file dropped at (40, 60) percent: centred near that point.
  await drop(await fileDt(), 40, 60);
  await idle();
  const dropImg = items()[5];
  R.imageDropPlaced = !!dropImg && dropImg.type === 'image'
    && near(dropImg.x + dropImg.w / 2, 40) && near(dropImg.y + dropImg.h / 2, 60);
  R.imageDropFile = !!dropImg && fs.existsSync(path.join(dir, dropImg.src));

  // (7) Dropped text at (50, 80) percent becomes a text box centred there.
  await drop(await textDt('Dropped note'), 50, 80);
  await idle();
  const note = items()[6];
  R.textDropPlaced = !!note && note.type === 'text' && note.text === 'Dropped note'
    && near(note.x + note.w / 2, 50) && near(note.y + note.h / 2, 80);

  // (8) Paste while editing inside a text box stays native: the text changes, no item is added.
  const countBefore = items().length;
  await itemWithText('Dropped note').locator('.txt').click();
  await page.keyboard.press('End');
  await pasteEvent(await textDt('XYZ'), true);
  await idle();
  R.pasteWhileEditingNative = items().length === countBefore
    && items().some((i) => i.text === 'Dropped noteXYZ');

  // (9) Cut the plain text box: removed from the page, and its copy is on the clipboard.
  await selectItem(itemWithText('Plain words'));
  const cut = await copyEvent('cut');
  await idle();
  R.cutRemovesAndCopies = !items().some((i) => i.text === 'Plain words')
    && await cut.evaluate((d) => JSON.parse(d.getData('application/x-drafting+json')).item.text === 'Plain words');

  // (10) Delete removes the selected item.
  const before = items().length;
  await selectItem(itemWithText('Dropped noteXYZ'));
  await page.keyboard.press('Delete');
  await idle();
  R.deleteRemovesSelected = items().length === before - 1 && !items().some((i) => i.text === 'Dropped noteXYZ');

  // (12) Selection and keys. A grip click selects the item and moves focus to it, not into its text.
  // Delete and Backspace act on that selection. Inside a text box they stay native, and Escape leaves
  // the text with the item still selected.
  const beforeSel = items().length;
  await selectItem(item(4));
  R.gripSelectFocusesItem = await page.evaluate(() => {
    const a = document.activeElement;
    return a.classList.contains('item') && a === document.querySelector('.item.sel');
  });
  const selectedId = items()[4].id;
  await page.keyboard.press('Backspace');
  await idle();
  R.backspaceRemovesSelected = items().length === beforeSel - 1 && !items().some((i) => i.id === selectedId);

  const pb = await card().locator('.page').boundingBox();
  await card().locator('.page').dblclick({ position: { x: pb.width * 0.5, y: pb.height * 0.9 } });
  await page.keyboard.type('Edit me');
  await idle();
  const editing = items().length;
  await page.keyboard.press('Backspace');
  await idle();
  R.backspaceInTextIsNative = items().length === editing && items().some((i) => i.text === 'Edit m');

  const boxId = items().at(-1).id;
  await page.keyboard.press('Escape');
  R.escapeKeepsSelection = await page.evaluate((id) => {
    const a = document.activeElement;
    return a.classList.contains('item') && a.dataset.id === id && document.querySelector('.item.sel')?.dataset.id === id;
  }, boxId);
  await page.keyboard.press('Delete');
  await idle();
  R.deleteAfterEscapeRemoves = items().length === editing - 1 && !items().some((i) => i.id === boxId);

  // (11) Copy a whole page, paste: a new page after it, with fresh page and item ids.
  await selectPageCard();
  await pasteEvent(await copyEvent());
  await idle();
  const pages = disk().pages;
  R.pagePaste = pages.length === 2 && pages[1].id !== pages[0].id
    && pages[1].items.length === pages[0].items.length && pages[1].items.length > 0
    && pages[1].items.every((it, i) => it.id !== pages[0].items[i].id);

  R.pageErrors = errors.length ? errors : 'none';
  R.serverStderr = srv.stderr().includes('Traceback') ? 'TRACEBACK' : 'no tracebacks';
  console.log(JSON.stringify(R, null, 2));
  const failed = Object.entries(R).filter(([, v]) => v === false).map(([k]) => k);
  console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL CHECKS PASSED');
  await browser.close();
  srv.stop();
  process.exit(failed.length || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
