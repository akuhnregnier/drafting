// Arrow keys e2e: nudge the selected text box or image (0.5% per press, Shift 5%), visual direction
// for each anchor, anchors and image sources unchanged, one undo step per burst, typing and inputs
// left native, ignored in Preview and with only a page selected, persisted on disk. Run: node arrows.js
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, sleep, writePng } = require('./harness');

const PORT = 8781;
const near = (a, b) => Math.abs(a - b) <= 1; // pixels

// Items sit apart from each other, so a grip click always hits the item it names.
const FIXTURE = {
  title: 'Arrow Flyer',
  version: 1,
  pages: [{
    id: 'pa',
    title: 'Front',
    items: [
      { id: 'tl', type: 'text', text: 'hello world', fontSize: 12, x: 5.126, y: 5, w: 25, h: 8 }, // no anchor field
      { id: 'tr', type: 'text', text: 'tr', fontSize: 12, anchor: 'tr', x: 5, y: 5, w: 25, h: 8 },
      { id: 'bl', type: 'text', text: 'bl', fontSize: 12, anchor: 'bl', x: 5, y: 5, w: 25, h: 8 },
      { id: 'br', type: 'text', text: 'br', fontSize: 12, anchor: 'br', x: 5, y: 5, w: 25, h: 8 },
      { id: 'itl', type: 'image', src: 'images/pixel.png', x: 5, y: 35, w: 20, h: 10 },
      { id: 'ibr', type: 'image', src: 'images/pixel.png', anchor: 'br', x: 5, y: 35, w: 20, h: 10 },
    ],
  }],
};

// Where an item must be on the page: x and y are insets from its anchor corner (missing = tl).
const expected = (pb, it) => {
  const a = it.anchor || 'tl';
  const w = (it.w / 100) * pb.width, h = (it.h / 100) * pb.height;
  const L = a[1] === 'r' ? pb.x + pb.width - (it.x / 100) * pb.width - w : pb.x + (it.x / 100) * pb.width;
  const T = a[0] === 'b' ? pb.y + pb.height - (it.y / 100) * pb.height - h : pb.y + (it.y / 100) * pb.height;
  return { L, T, w, h };
};
const fitsRect = (b, r) => !!b && near(b.x, r.L) && near(b.y, r.T) && near(b.width, r.w) && near(b.height, r.h);

(async () => {
  const srv = await startServer(PORT);
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  const conflicts = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404|409/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('response', (r) => { if (r.status() === 409) conflicts.push(r.url()); });
  page.on('dialog', (d) => d.accept());

  const R = {};
  const idle = () => sleep(900); // autosave runs 500 ms after the last edit
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const created = await raw(PORT, 'POST', '/api/projects', { body: JSON.stringify({ title: 'Arrow Flyer' }) });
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

  const until = async (fn, ms = 3000) => {
    const t = Date.now();
    while (Date.now() - t < ms) {
      try { if (fn()) return true; } catch { /* file mid-write: retry */ }
      await sleep(50);
    }
    return false;
  };
  const pageBox = async () => {
    const b = await page.locator('#grid .page').first().boundingBox();
    return { x: b.x + 1, y: b.y + 1, width: b.width - 2, height: b.height - 2 };
  };
  const boxOf = (id) => page.locator(`#grid .item[data-id="${id}"]`).boundingBox();
  const grip = (id) => page.locator(`#grid .item[data-id="${id}"] .grip`);
  const select = (id) => grip(id).click();
  const card = (i) => page.locator('.card').nth(i);
  const blur = () => page.evaluate(() => document.activeElement && document.activeElement.blur());
  // Presses a key and returns whether the page called preventDefault (read after the app's handler ran).
  const press = async (key) => { await page.keyboard.press(key); return page.evaluate(() => window.__dp); };
  const open = async () => {
    await page.locator('#list li', { hasText: dir }).locator('button').click();
    await page.waitForSelector('#grid .item');
  };

  await page.goto(srv.url);
  await open();
  await page.evaluate(() => window.addEventListener('keydown', (e) => { window.__dp = e.defaultPrevented; }));
  await idle();

  // (1) Each arrow and Shift on a tl item: exact values in project.json; the arrow keys are handled.
  await select('tl');
  const steps = [
    ['ArrowRight', 'x', 5.63], ['ArrowLeft', 'x', 5.13], ['ArrowDown', 'y', 5.5], ['ArrowUp', 'y', 5],
    ['Shift+ArrowRight', 'x', 10.13], ['Shift+ArrowLeft', 'x', 5.13], ['Shift+ArrowDown', 'y', 10], ['Shift+ArrowUp', 'y', 5],
  ];
  let firstX = null;
  for (const [key, field, want] of steps) {
    const dp = await press(key);
    const ok = await until(() => diskItem('tl')[field] === want);
    if (firstX === null) firstX = diskItem('tl').x;
    R[`tl:${key}`] = ok && dp === true;
  }
  R.tlRoundedTo2dp = firstX === 5.63; // 5.126 + 0.5 = 5.626 is stored rounded to 2 decimals
  R.tlNoAnchorFieldAdded = !('anchor' in diskItem('tl'));

  // (2) tr / bl / br / images: the item moves visually in the pressed direction, by 0.5% of the page,
  // and project.json gets the matching sign. The anchor and src are never changed.
  const DIRS = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
  for (const id of ['tr', 'bl', 'br', 'itl', 'ibr']) {
    await select(id);
    const anchorBefore = diskItem(id).anchor;
    const hadAnchorField = 'anchor' in diskItem(id);
    const srcBefore = diskItem(id).src;
    for (const [key, dir] of Object.entries(DIRS)) {
      const pb = await pageBox();
      const b0 = await boxOf(id);
      const d0 = diskItem(id);
      const dp = await press(key);
      await until(() => diskItem(id).x !== d0.x || diskItem(id).y !== d0.y);
      const b1 = await boxOf(id);
      const d1 = diskItem(id);
      const a = d0.anchor || 'tl';
      const visualOk = near(b1.x - b0.x, dir[0] * 0.005 * pb.width) && near(b1.y - b0.y, dir[1] * 0.005 * pb.height);
      const sx = a[1] === 'r' ? -1 : 1, sy = a[0] === 'b' ? -1 : 1;
      const diskOk = Math.abs(d1.x - d0.x - dir[0] * sx * 0.5) < 0.011 && Math.abs(d1.y - d0.y - dir[1] * sy * 0.5) < 0.011;
      R[`${id}:${key}:visual`] = dp === true && visualOk && diskOk;
    }
    R[`${id}:anchorUnchanged`] = diskItem(id).anchor === anchorBefore && ('anchor' in diskItem(id)) === hadAnchorField;
    R[`${id}:srcUnchanged`] = diskItem(id).src === srcBefore;
  }
  R.imageItemsMove = R['itl:ArrowRight:visual'] && R['ibr:ArrowRight:visual'];
  R.anchorsStillOnDisk = diskItem('tr').anchor === 'tr' && diskItem('bl').anchor === 'bl' && diskItem('br').anchor === 'br'
    && diskItem('ibr').anchor === 'br';

  // (3) Ten rapid presses are one undo step: undo returns to the state before the burst.
  await sleep(1100); // a step within COALESCE_MS of the last arrow step would merge into it
  await select('tl');
  await idle();
  const start = disk();
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowRight');
  R.burstMoved = await until(() => diskItem('tl').x === 10.13);
  await page.click('#undo');
  await idle();
  R.burstOneUndoRestoresStart = same(disk(), start);

  // (4) Typing in a text box: the item stays put, and the caret moves natively.
  await select('tl');
  await idle();
  const before = diskItem('tl');
  const txt = await page.locator('#grid .item[data-id="tl"] .txt').boundingBox();
  await page.mouse.click(txt.x + txt.width / 2, txt.y + txt.height / 2);
  await page.evaluate(() => {
    const el = document.querySelector('.item[data-id="tl"] .txt');
    el.focus();
    const r = document.createRange();
    r.setStart(el.firstChild, 0);
    r.collapse(true);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
  });
  const caretDp = [];
  for (let i = 0; i < 3; i++) caretDp.push(await press('ArrowRight'));
  R.caretMovedNatively = (await page.evaluate(() => getSelection().anchorOffset)) === 3;
  R.typingNotPrevented = caretDp.every((v) => v === false);
  await idle();
  R.typingItemStaysPut = diskItem('tl').x === before.x && diskItem('tl').y === before.y;
  await blur();

  // (5) The page-number box and the title are inputs: arrows there stay native and the item stays put.
  await select('tl');
  await idle();
  const inputBefore = diskItem('tl');
  await page.click('#goto');
  const gotoDp = await press('ArrowDown');
  await page.click('#title');
  const titleDp = await press('ArrowLeft');
  await idle();
  R.inputsIgnored = gotoDp === false && titleDp === false
    && diskItem('tl').x === inputBefore.x && diskItem('tl').y === inputBefore.y;
  await blur();

  // (6) Preview: arrows do nothing (positive control first: the same key moves the item in Edit).
  await select('tl');
  const x0 = diskItem('tl').x;
  await press('ArrowRight');
  R.controlMovesInEdit = await until(() => diskItem('tl').x !== x0);
  await idle();
  await page.click('#preview');
  await sleep(300);
  const previewStart = disk();
  const pvDp = [await press('ArrowRight'), await press('Shift+ArrowDown')];
  await idle();
  R.previewIgnored = same(disk(), previewStart) && pvDp.every((v) => v === false);
  await page.click('#preview'); // back to Edit
  await page.waitForSelector('#grid .grip');

  // (7) Only a page selected (no item): arrows are not handled, so they scroll as usual.
  await card(0).locator('.pagehead input').click();
  await blur();
  R.pageOnlyNoItemSelected = (await page.locator('#grid .item.sel').count()) === 0;
  await idle();
  const pageStart = disk();
  const pgDp = [await press('ArrowRight'), await press('ArrowDown')];
  await idle();
  R.pageOnlyIgnored = same(disk(), pageStart) && pgDp.every((v) => v === false);

  // (8) Persisted: after a reload the items render where project.json says they are.
  await idle();
  await page.reload();
  await open();
  await idle();
  const pb = await pageBox();
  R.persistedRendersTr = fitsRect(await boxOf('tr'), expected(pb, diskItem('tr')));
  R.persistedRendersIbr = fitsRect(await boxOf('ibr'), expected(pb, diskItem('ibr')));
  R.persistedRendersTl = fitsRect(await boxOf('tl'), expected(pb, diskItem('tl')));

  R.noConflicts409 = conflicts.length === 0;
  R.pageErrors = errors.length ? errors : 'none';
  R.serverStderr = srv.stderr().includes('Traceback') ? 'TRACEBACK' : 'no tracebacks';
  console.log(JSON.stringify(R, null, 2));
  const failed = Object.entries(R).filter(([, v]) => v === false).map(([k]) => k);
  console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL CHECKS PASSED');
  await browser.close();
  srv.stop();
  process.exit(failed.length || errors.length || R.serverStderr !== 'no tracebacks' ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
