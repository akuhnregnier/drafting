// Page numbers: each page shows its position in project.pages, from 1, in the card title row (edit)
// and above the page (preview). Derived at render time, never stored; follows drag reorder, delete,
// and external edits of project.json within 1 s. The number is outside the page area and not zoomed.
// Real server.py in a temp dir, real Chrome. Run: node pagenum.js
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, sleep } = require('./harness');

const PORT = 8776;
const WIDE = 1400; // two columns fit, so edit uses the booklet grid

let counter = 0;
const pagesFor = (n) => Array.from({ length: n }, (_, i) => ({ id: 'p' + (i + 1), title: 'P' + (i + 1), items: [] }));

async function run(srv, browser) {
  const errors = [];
  const R = {};
  const ctx = await browser.newContext({ viewport: { width: WIDE, height: 1400 } }); // every card on screen
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404|409/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('dialog', (d) => d.accept());

  const makeProject = async (pages) => {
    const res = await raw(PORT, 'POST', '/api/projects', { body: JSON.stringify({ title: 'Num ' + (++counter) }) });
    if (res.status !== 201) throw new Error('create failed: ' + res.status);
    const dir = JSON.parse(res.body).dir;
    fs.writeFileSync(path.join(srv.cwd, dir, 'project.json'), JSON.stringify({ title: dir, version: 1, pages }, null, 2));
    return dir;
  };
  const diskPath = (dir) => path.join(srv.cwd, dir, 'project.json');
  const disk = (dir) => JSON.parse(fs.readFileSync(diskPath(dir), 'utf8'));
  const openDir = async (dir) => {
    await page.goto(srv.url);
    await page.locator('#list li', { hasText: dir }).locator('button').click();
    await page.waitForSelector('.card');
    await sleep(700); // first poll and any defaults write-back settle
  };
  const card = (i) => page.locator('#grid .card').nth(i);
  // Edit mode: [number, title] per card, in page order (DOM order of the cards is page order).
  const editPairs = () => page.$$eval('#grid .card', (cs) =>
    cs.map((c) => [c.querySelector('.pnum').textContent, c.querySelector('.pagehead input').value]));
  // Preview: [number, title] per non-blank leaf (blank booklet slots have no number and no title).
  const previewPairs = () => page.$$eval('#grid .leaf', (ls) => ls
    .filter((l) => l.querySelector('.ptitle').textContent)
    .map((l) => [l.querySelector('.pnum').textContent, l.querySelector('.ptitle').textContent]));
  const expectPairs = (titles) => titles.map((t, i) => [String(i + 1), t]);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const togglePreview = async (on) => {
    await page.click('#preview');
    await page.waitForSelector(on ? '#grid .leaf' : '#grid .card');
    await sleep(100);
  };
  const waitEdit = async (titles, ms = 1000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (same(await editPairs(), expectPairs(titles))) return Date.now() - t0;
      await sleep(25);
    }
    return -1;
  };

  // (1) Numbers are 1..n for several page counts, in edit and preview.
  for (const n of [1, 3, 4, 7]) {
    const dir = await makeProject(pagesFor(n));
    await openDir(dir);
    const titles = pagesFor(n).map((p) => p.title);
    R[`edit${n}`] = same(await editPairs(), expectPairs(titles));
    await togglePreview(true);
    const pv = await previewPairs();
    R[`preview${n}`] = pv.length === n && titles.every((t, i) => pv.some(([num, tt]) => num === String(i + 1) && tt === t));
    await togglePreview(false);
  }

  // Remaining scenarios use a 4-page project.
  const dir = await makeProject(pagesFor(4));
  await openDir(dir);
  const titles = ['P1', 'P2', 'P3', 'P4'];

  // (2) Element placement: each number is outside the page area and outside any item, in edit and preview.
  const outside = () => page.$$eval('.pnum', (els) => els.length > 0 && els.every((e) => !e.closest('.page') && !e.closest('.item')));
  R.editNumberOutsidePage = await outside();
  await togglePreview(true);
  R.previewNumberOutsidePage = await outside();
  await togglePreview(false);

  // (3) Zoom does not scale the number: same computed font size before and after zoom in.
  const fontPx = () => page.$eval('#grid .pnum', (e) => getComputedStyle(e).fontSize);
  const before = await fontPx();
  await page.click('#zoomIn');
  await sleep(150);
  R.notZoomed = (await fontPx()) === before;
  await page.click('#zoomOut');
  await sleep(150);

  // (4) Drag reorder: P1 dragged onto the last card moves to position 4 and the numbers follow.
  // Real pointer drag by the handle (manual steps: dragTo does not start the HTML5 drag here).
  const handle = await card(0).locator('.handle').boundingBox();
  const target = await card(3).boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 30, handle.y + 30, { steps: 5 });
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 15 });
  await page.mouse.up();
  const dragTitles = ['P2', 'P3', 'P4', 'P1'];
  R.dragRenumbers = (await waitEdit(dragTitles, 2000)) >= 0;
  await sleep(700); // autosave
  R.dragOnDisk = disk(dir).pages.map((p) => p.title).join() === dragTitles.join();
  await togglePreview(true);
  R.dragPreview = (await previewPairs()).every(([num, t]) => dragTitles[Number(num) - 1] === t)
    && (await previewPairs()).length === 4;
  await togglePreview(false);

  // (5) Delete: removing the page at position 2 (P3) renumbers the rest.
  await card(1).locator('[aria-label="Delete page"]').click();
  const afterDelete = ['P2', 'P4', 'P1'];
  R.deleteRenumbers = (await waitEdit(afterDelete, 1000)) >= 0;
  await sleep(700);
  await togglePreview(true);
  R.deletePreview = (await previewPairs()).every(([num, t]) => afterDelete[Number(num) - 1] === t)
    && (await previewPairs()).length === 3;
  await togglePreview(false);

  // (6) External reorder of project.json (agent-style: temp file, then rename) renumbers within 1 s.
  const d = disk(dir);
  d.pages.reverse();
  const tmp = path.join(srv.cwd, dir, '.agent.tmp');
  fs.writeFileSync(tmp, JSON.stringify(d, null, 2));
  fs.renameSync(tmp, diskPath(dir));
  const ext = ['P1', 'P4', 'P2'];
  const ms = await waitEdit(ext, 1000);
  R.externalRenumbersWithin1s = ms >= 0;
  await sleep(700);
  await togglePreview(true);
  R.externalPreview = (await previewPairs()).every(([num, t]) => ext[Number(num) - 1] === t)
    && (await previewPairs()).length === 3;
  await togglePreview(false);

  // (7) project.json stores no page number: page objects have only their own fields.
  await sleep(700);
  const saved = disk(dir);
  const text = fs.readFileSync(diskPath(dir), 'utf8');
  R.noNumberField = saved.pages.every((p) => Object.keys(p).sort().join() === 'id,items,title')
    && !/"(number|pageNumber|pageNo|index|position)"/i.test(text);

  R.noPageErrors = errors.length === 0;
  return { R, errors };
}

(async () => {
  const srv = await startServer(PORT);
  const browser = await launch();
  let code = 2;
  try {
    const { R, errors } = await run(srv, browser);
    console.log(JSON.stringify(R, null, 2));
    if (errors.length) console.log('Errors:\n  ' + errors.join('\n  '));
    const failed = Object.entries(R).filter(([, v]) => v !== true).map(([k]) => k);
    console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL CHECKS PASSED');
    code = failed.length ? 1 : 0;
  } catch (e) {
    console.error(e);
  } finally {
    await browser.close();
    srv.stop();
  }
  process.exit(code);
})();
