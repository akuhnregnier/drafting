// Preview e2e: read-only booklet layout (1-5 pages), no editing affordances, live update, back to Edit.
// Real server.py in a temp dir, real Chrome. Run: node preview.js
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, sleep, writePng } = require('./harness');

const PORT = 8772;
const A5 = 148 / 210;

// Expected booklet rows: [left, right]; null is the blank slot.
const EXPECT = {
  1: [[null, 'P1']],
  2: [[null, 'P1'], ['P2', null]],
  3: [[null, 'P1'], ['P2', 'P3']],
  4: [[null, 'P1'], ['P2', 'P3'], ['P4', null]],
  5: [[null, 'P1'], ['P2', 'P3'], ['P4', 'P5']],
};

const projectFor = (n) => ({
  title: 'Preview ' + n,
  version: 1,
  pages: Array.from({ length: n }, (_, i) => ({
    id: 'p' + (i + 1),
    title: 'P' + (i + 1),
    items: i === 0
      ? [
        { id: 'hello', type: 'text', text: 'Hello', fontSize: 12, x: 8, y: 8, w: 84, h: 14 },
        { id: 'pic', type: 'image', src: 'images/pixel.png', x: 10, y: 30, w: 50, h: 30 },
      ]
      : [{ id: 't' + (i + 1), type: 'text', text: 'Text ' + (i + 1), fontSize: 12, x: 8, y: 8, w: 84, h: 14 }],
  })),
});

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
  const setupProject = (n) => {
    // Created through the API, then its files are replaced with the fixture before the page opens it.
    return raw(PORT, 'POST', '/api/projects', { body: JSON.stringify({ title: 'Preview ' + n }) }).then((res) => {
      if (res.status !== 201) throw new Error('create failed: ' + res.status);
      const dir = JSON.parse(res.body).dir;
      const d = path.join(srv.cwd, dir);
      fs.mkdirSync(path.join(d, 'images'), { recursive: true });
      writePng(path.join(d, 'images'));
      fs.writeFileSync(path.join(d, 'project.json'), JSON.stringify(projectFor(n), null, 2));
      return dir;
    });
  };
  const openDir = async (dir) => {
    await page.goto(srv.url);
    await page.locator('#list li', { hasText: dir }).locator('button').click();
    await page.waitForSelector('.card');
    await sleep(700); // the first poll must not rewrite the file
  };
  const togglePreview = () => page.click('#preview');

  const dirs = {};
  for (const n of [1, 2, 3, 4, 5]) dirs[n] = await setupProject(n);
  const dirPath = (n) => path.join(srv.cwd, dirs[n]);
  const diskN = (n) => JSON.parse(fs.readFileSync(path.join(dirPath(n), 'project.json'), 'utf8'));
  const agentWriteN = (n, obj) => {
    const tmp = path.join(dirPath(n), '.agent.tmp');
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
    fs.renameSync(tmp, path.join(dirPath(n), 'project.json'));
  };

  // (1) Layout for 1..5 pages: which page sits left/right in each row, adjacency, aspect, titles.
  for (const n of [1, 2, 3, 4, 5]) {
    await openDir(dirs[n]);
    await togglePreview();
    await page.waitForSelector('#grid .spread');
    const rows = await page.$$eval('#grid .spread', (els) => els.map((row) => [...row.children].map((leaf) => {
      const pg = leaf.querySelector('.page');
      return pg ? leaf.querySelector('.ptitle').textContent : null;
    })));
    R['layout' + n + 'Positions'] = JSON.stringify(rows) === JSON.stringify(EXPECT[n]);
    const geo = await page.$$eval('#grid .spread', (els) => els.map((row) => {
      const [l, r] = [...row.children].map((leaf) => leaf.getBoundingClientRect());
      const pg = (leaf) => leaf.querySelector('.page, .slot').getBoundingClientRect();
      const [lp, rp] = [...row.children].map((leaf) => pg(leaf));
      return {
        adjacent: Math.abs(l.right - r.left) < 1,
        sameTop: Math.abs(l.top - r.top) < 1,
        sameWidth: Math.abs(lp.width - rp.width) < 1,
        ratio: Math.min(lp.width / lp.height, rp.width / rp.height),
        titleAbove: [...row.children].every((leaf) => {
          const t = leaf.querySelector('.ptitle').getBoundingClientRect();
          const p = leaf.querySelector('.page, .slot').getBoundingClientRect();
          return t.bottom <= p.top + 0.5;
        }),
      };
    }));
    R['layout' + n + 'Adjacent'] = geo.every((g) => g.adjacent && g.sameTop && g.sameWidth);
    R['layout' + n + 'A5Ratio'] = geo.every((g) => Math.abs(g.ratio - A5) < 0.005);
    R['layout' + n + 'TitlesAbove'] = geo.every((g) => g.titleAbove);
    R['layout' + n + 'BlankIsEmpty'] = await page.$$eval('#grid .slot', (els) => els.every((s) => s.textContent === '' && s.children.length === 0));
    // Image and text items are drawn in the preview too.
    if (n === 1) {
      R.layout1ItemsRendered = (await page.locator('#grid .leaf .txt').allInnerTexts()).includes('Hello') &&
        (await page.locator('#grid .leaf .item img').count()) === 1;
    }
  }

  // (2) Read-only, on a 3-page project: no editing affordances, drag and keys change nothing.
  await openDir(dirs[3]);
  await togglePreview();
  await page.waitForSelector('#grid .item');
  R.readonlyNoContentEditable = (await page.locator('#grid [contenteditable]').count()) === 0;
  R.readonlyNoGripOrHandles = (await page.locator('#grid .grip, #grid .rs, #grid .fs, #grid .handle').count()) === 0;
  R.readonlyNoDraggable = (await page.locator('#grid [draggable="true"]').count()) === 0;
  R.readonlyNoTabStops = (await page.locator('#grid .item[tabindex]').count()) === 0;
  R.readonlyPagebarHidden = !(await page.locator('#pagebar').isVisible());
  R.readonlyUndoDisabled = await page.locator('#undo').isDisabled();
  const beforeDrag = JSON.stringify(diskN(3));
  const item = page.locator('#grid .leaf .item').nth(0);
  const box = await item.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 40, { steps: 8 });
  await page.mouse.up();
  await item.click();
  await page.keyboard.press('Delete');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('ControlOrMeta+v');
  await page.keyboard.press('ControlOrMeta+z');
  await sleep(900); // autosave would run 500 ms after any edit
  R.readonlyDragKeysIgnored = JSON.stringify(diskN(3)) === beforeDrag;
  R.readonlyItemCountUnchanged = (await page.locator('#grid .leaf .item').count()) === 4; // 2 on page 1, one each on 2 and 3

  // (3) Live update: an external project.json edit shows in the preview within 1 s.
  await openDir(dirs[3]);
  await togglePreview();
  await page.waitForSelector('#grid .leaf .txt');
  const cur = diskN(3);
  cur.pages[1].items[0].text = 'Agent says hi';
  const t0 = Date.now();
  agentWriteN(3, cur);
  try {
    await page.waitForFunction(() => [...document.querySelectorAll('#grid .leaf .txt')]
      .some((t) => t.textContent === 'Agent says hi'), null, { timeout: 3000 });
    R.liveUpdateMs = Date.now() - t0;
    R.liveUpdateWithin1s = R.liveUpdateMs < 1000;
  } catch { R.liveUpdateWithin1s = false; }
  R.liveStillPreview = (await page.textContent('#preview')) === 'Edit' && (await page.locator('#grid .spread').count()) === 2;

  // (4) Back to Edit: the editor returns with the same project and is editable again.
  await togglePreview();
  await page.waitForSelector('#grid .card');
  R.editRestoredLabel = (await page.textContent('#preview')) === 'Preview';
  R.editRestoredCards = (await page.locator('#grid .card').count()) === 3;
  R.editRestoredNoSpread = (await page.locator('#grid .spread').count()) === 0;
  R.editRestoredEditable = (await page.locator('#grid .card [contenteditable]').count()) >= 1;
  R.editRestoredPagebar = await page.locator('#pagebar').isVisible();
  R.editRestoredShowsLiveText = (await page.locator('#grid .card .txt').allInnerTexts()).includes('Agent says hi');
  R.editRestoredTitleEditable = !(await page.locator('#title').evaluate((el) => el.readOnly));

  R.pageErrors = errors.length ? errors : 'none';
  R.serverStderr = srv.stderr().includes('Traceback') ? 'TRACEBACK' : 'no tracebacks';
  console.log(JSON.stringify(R, null, 2));
  const failed = Object.entries(R).filter(([k, v]) => v === false).map(([k]) => k);
  if (R.pageErrors !== 'none' || R.serverStderr !== 'no tracebacks') failed.push('errors');
  console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL CHECKS PASSED');
  await browser.close();
  srv.stop();
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
