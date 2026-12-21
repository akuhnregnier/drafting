// Double-click: empty page area makes a text box at that point (focused, caret in it);
// double-click on an existing text box only edits it. Run: node dblclick.js
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, sleep } = require('./harness');

const PORT = 8770;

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
  const disk = () => JSON.parse(fs.readFileSync(path.join(srv.cwd, 'dbl-flyer', 'project.json'), 'utf8'));
  const items = () => disk().pages[0].items;
  const idle = () => sleep(900); // autosave runs 500 ms after the last edit
  const card = () => page.locator('.card').nth(0);
  const near = (a, b) => Math.abs(a - b) < 1.5;

  const created = await raw(PORT, 'POST', '/api/projects', { body: JSON.stringify({ title: 'Dbl Flyer' }) });
  R.created = created.status === 201;
  await page.goto(srv.url);
  await page.locator('#list li button').first().click();
  await page.waitForSelector('.card');

  // (1) Double-click on empty page at (50%, 30%): a text box centred there.
  const box = await card().locator('.page').boundingBox();
  const at = (x, y) => ({ x: box.width * (x / 100), y: box.height * (y / 100) });
  await card().locator('.page').dblclick({ position: at(50, 30) });
  await idle();
  const made = items()[0];
  R.dblclickMakesBox = items().length === 1 && !!made && made.type === 'text' && made.text === ''
    && made.fontSize === 12 && near(made.x + made.w / 2, 50) && near(made.y + made.h / 2, 30);

  // (2) The new box is selected and focused, with the caret inside it, ready to type.
  R.dblclickFocusAndSelect = await page.evaluate((id) => {
    const txt = document.activeElement;
    const sel = window.getSelection();
    return !!txt && txt.classList.contains('txt') && txt.closest(`.item[data-id="${id}"]`) !== null
      && document.querySelector('.item.sel')?.dataset.id === id
      && sel.toString() === '' && txt.contains(sel.anchorNode); // nothing selected, caret inside the box
  }, made?.id ?? null);
  await page.keyboard.type('New');
  await idle();
  R.dblclickTypeGoesIn = items()[0]?.text === 'New';

  // (3) Double-click on the existing text box edits it: no new box is added.
  const countBefore = items().length;
  await card().locator('.item .txt').first().dblclick();
  await idle();
  R.dblclickOnBoxNoNew = items().length === countBefore;

  R.pageErrors = errors.length ? errors : 'none';
  R.serverStderr = srv.stderr().includes('Traceback') ? 'TRACEBACK' : 'no tracebacks';
  console.log(JSON.stringify(R, null, 2));
  const failed = Object.entries(R).filter(([, v]) => v === false).map(([k]) => k);
  console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL CHECKS PASSED');
  await browser.close();
  srv.stop();
  process.exit(failed.length || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
