// Current-page indicator and goto: the header input shows the LHS page of the topmost row under the sticky
// header (one column: the topmost card). Enter scrolls the row of a page to the top, under the header; out of
// range clamps, anything else restores. Keys in the input never reach the editor. Wide (two columns) and
// narrow (one column), edit and preview. Real server.py in a temp dir, real Chrome. Run: node goto.js
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, sleep } = require('./harness');

const PORT = 8780;
const WIDE = 1400;   // two columns fit
const NARROW = 480;  // one column
const HEIGHT = 900;
const N = 13;

// Indicator after a goto to each page: the LHS page of the target row (wide), or the page itself (narrow).
const SHOWN = {
  wide: { 1: '1', 6: '6', 7: '6', 13: '12', 99: '12' },
  narrow: { 1: '1', 6: '6', 7: '7', 13: '13', 99: '13' },
};

let counter = 0;
const pagesFor = (n) => Array.from({ length: n }, (_, i) => ({ id: 'g' + (i + 1), title: 'P' + (i + 1), items: [] }));

async function scenario(srv, browser, errors, R, wide, preview) {
  const L = wide ? 'wide' : 'narrow';
  const M = preview ? 'preview' : 'edit';
  const tag = `${L}-${M}-`;
  const exp = SHOWN[L];
  const ctx = await browser.newContext({ viewport: { width: wide ? WIDE : NARROW, height: HEIGHT } });
  const page = await ctx.newPage();
  let dialogs = 0;
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404|409/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('dialog', (d) => { dialogs++; d.accept(); });

  const res = await raw(PORT, 'POST', '/api/projects', { body: JSON.stringify({ title: 'Goto ' + (++counter) }) });
  if (res.status !== 201) throw new Error('create failed: ' + res.status);
  const dir = JSON.parse(res.body).dir;
  const diskPath = path.join(srv.cwd, dir, 'project.json');
  fs.writeFileSync(diskPath, JSON.stringify({ title: dir, version: 1, pages: pagesFor(N) }, null, 2));
  const diskPages = () => JSON.parse(fs.readFileSync(diskPath, 'utf8')).pages.length;

  await page.goto(srv.url);
  await page.locator('#list li', { hasText: dir }).locator('button').click();
  await page.waitForSelector('#grid .card');
  await sleep(700); // first poll settles
  if (preview) {
    await page.click('#preview');
    await page.waitForSelector('#grid .leaf');
    await sleep(100);
  }

  const input = () => page.inputValue('#goto');
  const scrollY = () => page.evaluate(() => window.scrollY);
  // Distance from the header's bottom to the top of the row holding the page with this title (0 = at the top).
  const rowTop = (title) => page.evaluate((t) => {
    const bottom = document.querySelector('header').getBoundingClientRect().bottom;
    const card = [...document.querySelectorAll('#grid .card')].find((c) => c.querySelector('.pagehead input').value === t);
    const leaf = [...document.querySelectorAll('#grid .leaf')].find((l) => l.querySelector('.ptitle').textContent === t);
    const row = (card || leaf).closest('.card, .spread');
    return Math.round(row.getBoundingClientRect().top - bottom);
  }, title);
  // Independent expectation from the DOM: the LHS page number of the topmost row below the header.
  const domIndicator = () => page.evaluate(() => {
    const h = document.querySelector('header').getBoundingClientRect().bottom;
    const grid = document.querySelector('#grid');
    const num = (el) => el?.querySelector('.pnum')?.textContent ?? '1';
    let rows;
    if (grid.querySelector('.leaf')) {
      rows = [...grid.children].map((s) => ({ el: s, lhs: num(s.children[0]) }));
    } else if (grid.classList.contains('two')) {
      const byRow = new Map();
      for (const c of grid.children) {
        if (!byRow.has(c.style.gridRow)) byRow.set(c.style.gridRow, { el: c, lhs: '1' });
        if (c.style.gridColumn === '1') byRow.get(c.style.gridRow).lhs = num(c);
      }
      rows = [...byRow.values()];
    } else {
      rows = [...grid.children].map((c) => ({ el: c, lhs: num(c) }));
    }
    const top = rows.find((r) => r.el.getBoundingClientRect().bottom > h) ?? rows[rows.length - 1];
    return top.lhs;
  });
  const goto = async (v) => {
    await page.fill('#goto', String(v));
    await page.press('#goto', 'Enter');
    await sleep(60);
  };
  const activeIsInput = () => page.evaluate(() => document.activeElement.id === 'goto');

  // Initial: the first page is shown, with the total.
  R[tag + 'init'] = (await input()) === '1' && (await page.textContent('#pageTotal')).trim() === '/ 13';

  // Row (6,7) in wide (7 is its RHS page); the card of 7 in narrow.
  await goto(7);
  R[tag + 'goto7'] = Math.abs(await rowTop('P7')) <= 2 && (wide ? Math.abs(await rowTop('P6')) <= 2 : true)
    && (await input()) === exp['7'];
  const y7 = await scrollY();

  await goto(6);
  R[tag + 'goto6'] = Math.abs(await rowTop('P6')) <= 2 && (await input()) === exp['6'] && (!wide || (await scrollY()) === y7);

  await goto(1);
  R[tag + 'goto1'] = Math.abs(await rowTop('P1')) <= 2 && (await input()) === exp['1'];

  await goto(13);
  R[tag + 'goto13'] = Math.abs(await rowTop('P13')) <= 2 && (await input()) === exp['13'];
  const y13 = await scrollY();

  await goto(99);
  R[tag + 'clamp99'] = (await scrollY()) === y13 && (await input()) === exp['99'];

  // Not a whole number: the shown page comes back and nothing scrolls.
  await goto(7);
  const shown7 = await input();
  const yBefore = await scrollY();
  await page.fill('#goto', '');
  await page.keyboard.type('abc');
  await page.keyboard.press('Enter');
  await sleep(60);
  R[tag + 'abcRestores'] = (await input()) === shown7 && (await scrollY()) === yBefore;

  // Escape restores and leaves the input; blur (click on the header background) restores too.
  await page.fill('#goto', '3');
  await page.keyboard.press('Escape');
  R[tag + 'escape'] = (await input()) === shown7 && !(await activeIsInput()) && (await scrollY()) === yBefore;
  await page.fill('#goto', '3');
  await page.mouse.click(2, 2);
  R[tag + 'blur'] = (await input()) === shown7 && !(await activeIsInput()) && (await scrollY()) === yBefore;

  // Manual scroll: the row of 9 is moved to just under the header, so 9 (narrow) or row (8,9) (wide) is topmost.
  const d = (await rowTop('P9')) - 4;
  await page.evaluate((by) => window.scrollBy(0, by), d);
  await sleep(150);
  R[tag + 'scrollUpdates'] = (await input()) === (wide ? '8' : '9') && String(await domIndicator()) === (await input());

  // Delete and Backspace in the input: no page is deleted, nothing else changes.
  const dialogsBefore = dialogs;
  const selBefore = preview ? 0 : await page.$$eval('#grid .card.sel', (c) => c.length);
  await page.click('#goto');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Delete');
  await sleep(700);
  const selAfter = preview ? 0 : await page.$$eval('#grid .card.sel', (c) => c.length);
  R[tag + 'deleteKeysInert'] = diskPages() === N && dialogs === dialogsBefore && selBefore === selAfter;
  await page.keyboard.press('Escape');
  await sleep(60);

  // Zoom keeps the indicator in step with the rows on screen.
  await page.click('#zoomIn');
  await sleep(150);
  R[tag + 'zoomIn'] = String(await domIndicator()) === (await input());
  await page.click('#zoomOut');
  await sleep(150);
  R[tag + 'zoomOut'] = String(await domIndicator()) === (await input());

  if (!preview) {
    // Select page 9 (click in its card padding) and delete it with the Delete key: the indicator follows.
    const box = await page.locator('#grid .card').nth(8).boundingBox();
    await page.mouse.click(box.x + 3, box.y + 3);
    await page.keyboard.press('Delete');
    await sleep(700);
    R[tag + 'deleteUpdates'] = diskPages() === N - 1 && String(await domIndicator()) === (await input());

    // Reorder: select page 5 (card 4) and move it right.
    const b5 = await page.locator('#grid .card').nth(4).boundingBox();
    await page.mouse.click(b5.x + 3, b5.y + 3);
    await page.click('#rightPage');
    await sleep(150);
    R[tag + 'reorderUpdates'] = String(await domIndicator()) === (await input());

    // Add a page after the selected one.
    await page.click('#addPage');
    await sleep(150);
    R[tag + 'addUpdates'] = String(await domIndicator()) === (await input()) && (await page.textContent('#pageTotal')).trim() === '/ 13';
  }
  await ctx.close();
}

(async () => {
  const srv = await startServer(PORT);
  const browser = await launch();
  const errors = [];
  const R = {};
  let code = 2;
  try {
    for (const wide of [true, false]) {
      for (const preview of [false, true]) await scenario(srv, browser, errors, R, wide, preview);
    }
    console.log(JSON.stringify(R, null, 2));
    if (errors.length) console.log('Errors:\n  ' + errors.join('\n  '));
    const failed = Object.entries(R).filter(([, v]) => v !== true).map(([k]) => k);
    console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL CHECKS PASSED');
    code = failed.length || errors.length ? 1 : 0;
  } catch (e) {
    console.error(e);
  } finally {
    await browser.close();
    srv.stop();
  }
  process.exit(code);
})();
