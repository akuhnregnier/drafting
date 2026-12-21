// Zoom: the + and − buttons scale the pages only (one step is x1.118, so two steps make x1.25; 0.5 to
// 3, default 1, kept in localStorage; a value stored by the old x1.25 version is snapped to a step).
// Edit and Preview both follow it. At most two columns at any zoom; one column only when two cards
// do not fit. Real server.py in a temp dir, real Chrome. Run: node zoom.js
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, sleep, CQW } = require('./harness');

const PORT = 8775;
const WIDE = 1400;
const MID = 600;
const NARROW = 480;
const PAGE = 242;   // page width at zoom 1 (border included); the cards add 18px that does not zoom
const GAP = 16;
const EXPECT3 = [['P1', 1, 'R'], ['P2', 2, 'L'], ['P3', 2, 'R']]; // booklet slots for 3 pages

let srv = null;
let browser = null;
(async () => {
  srv = await startServer(PORT);
  browser = await launch();
  const errors = [];
  const R = {};
  let counter = 0;

  const newPage = async (width = WIDE) => {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/404|409/.test(m.text())) errors.push('console: ' + m.text()); });
    page.on('dialog', (d) => d.accept());
    return page;
  };
  const makeProject = async (pages) => {
    const res = await raw(PORT, 'POST', '/api/projects', { body: JSON.stringify({ title: 'Zoom ' + (++counter) }) });
    if (res.status !== 201) throw new Error('create failed: ' + res.status);
    const dir = JSON.parse(res.body).dir;
    fs.writeFileSync(path.join(srv.cwd, dir, 'project.json'), JSON.stringify({ title: dir, version: 1, pages }, null, 2));
    return dir;
  };
  const diskText = (dir) => fs.readFileSync(path.join(srv.cwd, dir, 'project.json'), 'utf8');
  const openDir = async (page, dir) => {
    await page.goto(srv.url);
    await page.locator('#list li', { hasText: dir }).locator('button').click();
    await page.waitForSelector('#grid .card');
    await sleep(400); // the first poll must not rewrite the file
  };
  const pagesFor = (n) => Array.from({ length: n }, (_, i) => ({ id: 'p' + (i + 1), title: 'P' + (i + 1), items: [] }));
  const isDisabled = (page, sel) => page.$eval(sel, (b) => b.disabled);
  const pageWidth = (page) => page.$eval('#grid .page', (e) => e.getBoundingClientRect().width);
  const mid = (page) => page.evaluate(() => document.documentElement.clientWidth / 2);
  const chromeSizes = (page) => page.$$eval('header button, #title', (els) => els.map((e) => {
    const r = e.getBoundingClientRect();
    return [r.width, r.height];
  }));
  // Edit cards in DOM (page) order, with the row (index among distinct tops) and side (card centre vs middle).
  const editPositions = async (page) => {
    const cards = await page.$$eval('#grid .card', (cs) => cs.map((c) => {
      const r = c.getBoundingClientRect();
      return { title: c.querySelector('.pagehead input').value, top: Math.round(r.top), left: r.left, right: r.right };
    }));
    const m = await mid(page);
    const tops = [...new Set(cards.map((c) => c.top))].sort((a, b) => a - b);
    return cards.map((c) => ({ ...c, row: tops.indexOf(c.top) + 1, side: (c.left + c.right) / 2 > m ? 'R' : 'L' }));
  };
  const positions = (cards) => cards.map((c) => [c.title, c.row, c.side]);
  // Block centre of the two-column grid, from the card boxes; a blank left slot is one card and a gap wide.
  const blockCentre = (cards) => {
    const right = cards.filter((c) => c.side === 'R');
    const left = cards.filter((c) => c.side === 'L');
    const w = right[0].right - right[0].left;
    const rLeft = Math.min(...right.map((c) => c.left));
    const rRight = Math.max(...right.map((c) => c.right));
    const lLeft = left.length ? Math.min(...left.map((c) => c.left)) : rLeft - (w + GAP);
    return (lLeft + rRight) / 2;
  };
  // Preview rows: titles of the leaves in each row (a blank leaf has no title), and the centre of each row.
  const previewRows = (page) => page.$$eval('#grid .spread', (rows) => rows.map((row) => {
    const kids = [...row.children];
    const l = kids[0].getBoundingClientRect();
    const r = kids[kids.length - 1].getBoundingClientRect();
    return { titles: kids.map((k) => k.querySelector('.ptitle').textContent), cx: (l.left + r.right) / 2 };
  }));
  const textFont = (page) => page.evaluate(() => ({
    px: parseFloat(getComputedStyle(document.querySelector('#grid .txt')).fontSize),
    pw: document.querySelector('#grid .page').clientWidth,
  }));

  // (1) Default, steps up to 3 and down to 0.5 (wide, 3 pages). Buttons clamp at the limits.
  // One step is x1.25^(1/2): 10 presses up from 1 reach 3 (the limit), 17 presses down reach 0.5.
  let page = await newPage();
  let dir = await makeProject(pagesFor(3));
  await openDir(page, dir);
  const before = diskText(dir);
  R.defaultWidth = Math.abs((await pageWidth(page)) - PAGE) <= 1;
  R.defaultButtonsEnabled = !(await isDisabled(page, '#zoomIn')) && !(await isDisabled(page, '#zoomOut'));
  const chrome1 = await chromeSizes(page);

  const up = [await pageWidth(page)];
  for (let i = 0; i < 20 && !(await isDisabled(page, '#zoomIn')); i++) {
    await page.click('#zoomIn');
    up.push(await pageWidth(page));
  }
  R.upStepsRoot125 = up.every((w, i) => Math.abs(w - PAGE * Math.min(3, 1.25 ** (i / 2))) <= 1);
  R.upClampsAt3 = up.length === 11 && Math.abs(up.at(-1) - 3 * PAGE) <= 1 && (await isDisabled(page, '#zoomIn'));
  const cardAt3 = await page.$eval('#grid .card', (c) => c.getBoundingClientRect().width);
  R.cardChromeFixed = Math.abs(cardAt3 - (await pageWidth(page)) - 18) <= 1; // only the page zooms; the card adds 18px
  R.chromeUnchangedAt3 = JSON.stringify(await chromeSizes(page)) === JSON.stringify(chrome1);

  const down = [await pageWidth(page)];
  for (let i = 0; i < 20 && !(await isDisabled(page, '#zoomOut')); i++) {
    await page.click('#zoomOut');
    down.push(await pageWidth(page));
  }
  // From 3 (step 10) down: each press is 1.25^(-1/2) until the limit at 0.5 (step -7).
  R.downStepsRoot125 = down.length === 18 && down.every((w, i) => Math.abs(w - PAGE * Math.min(3, Math.max(0.5, 1.25 ** ((10 - i) / 2)))) <= 1);
  R.downClampsAtHalf = Math.abs(down.at(-1) - PAGE / 2) <= 1 && (await isDisabled(page, '#zoomOut'));
  R.chromeUnchangedAtHalf = JSON.stringify(await chromeSizes(page)) === JSON.stringify(chrome1);
  R.zoomNotSavedToProject = diskText(dir) === before; // zoom is a view setting, not project.json

  // (2) At 0.5 on a wide window: still two columns, page 1 on the right of row 1, and the block is centred.
  let cards = await editPositions(page);
  R.halfWideTwoColumns = JSON.stringify(positions(cards)) === JSON.stringify(EXPECT3);
  R.halfWideCentred = Math.abs(blockCentre(cards) - (await mid(page))) <= 4;
  await page.click('#preview');
  await page.waitForSelector('#grid .spread');
  const halfRows = await previewRows(page);
  R.halfPreviewTwoColumns = JSON.stringify(halfRows.map((r) => r.titles)) === JSON.stringify([['', 'P1'], ['P2', 'P3']]);
  const m1 = await mid(page);
  R.halfPreviewCentred = halfRows.every((r) => Math.abs(r.cx - m1) <= 4);
  await page.click('#preview');
  await page.waitForSelector('#grid .card');

  // (3) Text scales with the page: the same share of the page width at every zoom, and the font grows by x1.25 (two steps).
  await page.close();
  const textDir = await makeProject([{ id: 'a', title: 'T', items: [{ id: 't', type: 'text', text: 'Hello', fontSize: 12, x: 8, y: 30, w: 84, h: 14 }] }]);
  page = await newPage();
  await openDir(page, textDir);
  const t1 = await textFont(page);
  R.textShareOfPage = Math.abs(t1.px - t1.pw * 12 * CQW) < 0.5;
  await page.click('#zoomIn');
  await page.click('#zoomIn');
  const t125 = await textFont(page);
  R.textGrowsX125 = Math.abs(t125.px / t1.px - 1.25) < 0.01 && Math.abs(t125.px - t125.pw * 12 * CQW) < 0.5;
  for (let i = 0; i < 4; i++) await page.click('#zoomOut');
  const tHalf = await textFont(page);
  // Two steps up then four steps down is 0.8 of the zoom-1 size.
  R.textShrinksWithHalf = Math.abs(tHalf.px / t1.px - 0.8) < 0.01 && Math.abs(tHalf.px - tHalf.pw * 12 * CQW) < 0.5;
  await page.click('#zoomIn');
  await page.click('#preview');
  await page.waitForSelector('#grid .spread');
  const tPrev = await textFont(page);
  R.textScalesInPreview = Math.abs(tPrev.px - tPrev.pw * 12 * CQW) < 0.5;
  await page.click('#preview');
  await page.waitForSelector('#grid .card');
  await page.close();

  // (4) Zoomed to about 2 (6 steps) on a wide window: two columns, centred in edit and preview.
  page = await newPage();
  await openDir(page, dir);
  for (let i = 0; i < 6; i++) await page.click('#zoomIn');
  cards = await editPositions(page);
  R.twoXTwoColumns = JSON.stringify(positions(cards)) === JSON.stringify(EXPECT3) && Math.abs((await pageWidth(page)) - PAGE * 1.25 ** 3) <= 1;
  R.twoXCentred = Math.abs(blockCentre(cards) - (await mid(page))) <= 4;
  await page.click('#preview');
  await page.waitForSelector('#grid .spread');
  const twoRows = await previewRows(page);
  const m2 = await mid(page);
  R.twoXPreviewCentred = twoRows.every((r) => Math.abs(r.cx - m2) <= 4);
  R.twoXPreviewTwoColumns = JSON.stringify(twoRows.map((r) => r.titles)) === JSON.stringify([['', 'P1'], ['P2', 'P3']]);
  await page.click('#preview');
  await page.waitForSelector('#grid .card');

  // (5) At 3 on a wide window two cards do not fit: one column in page order, in edit and preview.
  for (let i = 0; i < 10 && !(await isDisabled(page, '#zoomIn')); i++) await page.click('#zoomIn');
  cards = await editPositions(page);
  R.threeOneColumnInOrder = cards.map((c) => c.title).join() === 'P1,P2,P3'
    && cards.every((c, i) => Math.abs(c.left - cards[0].left) < 1 && (i === 0 || c.top > cards[i - 1].top));
  await page.click('#preview');
  await page.waitForSelector('#grid .spread');
  const oneRows = await previewRows(page);
  R.threePreviewOneColumn = JSON.stringify(oneRows.map((r) => r.titles)) === JSON.stringify([['P1'], ['P2'], ['P3']]);
  await page.click('#preview');
  await page.waitForSelector('#grid .card');
  await page.close();

  // (6) At 0.5 on a narrow window two cards still fit: two columns, page 1 on the right.
  page = await newPage(NARROW);
  await openDir(page, dir);
  for (let i = 0; i < 7; i++) await page.click('#zoomOut'); // 7 steps from 1 reach 0.5
  cards = await editPositions(page);
  R.halfNarrowTwoColumns = JSON.stringify(positions(cards)) === JSON.stringify(EXPECT3) && Math.abs((await pageWidth(page)) - PAGE / 2) <= 1;
  await page.close();

  // (7) At about 2 on a 600px window two cards do not fit: one column in page order.
  page = await newPage(MID);
  await openDir(page, dir);
  for (let i = 0; i < 6; i++) await page.click('#zoomIn');
  cards = await editPositions(page);
  R.twoXMidOneColumn = cards.map((c) => c.title).join() === 'P1,P2,P3' && cards.every((c, i) => i === 0 || c.top > cards[i - 1].top);
  await page.close();

  // (8) Zoom persists across reload; at the top limit the + stays disabled after reload.
  page = await newPage();
  await openDir(page, dir);
  for (let i = 0; i < 6; i++) await page.click('#zoomIn');
  const widthBefore = await pageWidth(page);
  R.persistStored = Number(await page.evaluate(() => localStorage.getItem('drafting.zoomStep'))) === 6;
  await page.reload();
  await openDir(page, dir);
  R.persistWidth = Math.abs((await pageWidth(page)) - widthBefore) <= 0.5;
  for (let i = 0; i < 10 && !(await isDisabled(page, '#zoomIn')); i++) await page.click('#zoomIn');
  await page.reload();
  await openDir(page, dir);
  R.persistLimitDisabled = (await isDisabled(page, '#zoomIn')) && Math.abs((await pageWidth(page)) - 3 * PAGE) <= 1;
  await page.close();

  // (9) A zoom saved by the old x1.25 version (drafting.zoom = 1.5625, two old steps) loads at that size
  // (the nearest step), and the old key is dropped once the new one is saved.
  page = await newPage();
  await page.goto(srv.url);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('drafting.zoom', '1.5625'); }); // as saved before the upgrade
  await openDir(page, dir);
  R.oldZoomMigrates = Math.abs((await pageWidth(page)) - PAGE * 1.5625) <= 1
    && (await page.evaluate(() => localStorage.getItem('drafting.zoom'))) === null;
  await page.close();

  R.pageErrors = errors.length ? errors : 'none';
  R.serverStderr = srv.stderr().includes('Traceback') ? 'TRACEBACK' : 'no tracebacks';
  console.log(JSON.stringify(R, null, 2));
  const failed = Object.entries(R).filter(([, v]) => v === false).map(([k]) => k);
  if (R.pageErrors !== 'none' || R.serverStderr !== 'no tracebacks') failed.push('errors');
  console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL CHECKS PASSED');
  await browser.close();
  srv.stop();
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); srv?.stop(); browser?.close(); process.exit(2); });
