// Page card layout: page toolbar at the top acts on the selected page and is disabled with none;
// non-selected cards are dimmed; trash and drag handle sit in the title row; drag via the handle reorders;
// the folder line scrolls away. Run: node pagebar.js
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, sleep } = require('./harness');

const PORT = 8771;

(async () => {
  const srv = await startServer(PORT);
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404|409/.test(m.text())) errors.push('console: ' + m.text()); });
  let acceptDialog = true;
  page.on('dialog', (d) => (acceptDialog ? d.accept() : d.dismiss()));

  const R = {};
  const disk = () => JSON.parse(fs.readFileSync(path.join(srv.cwd, 'bar-flyer', 'project.json'), 'utf8'));
  const idle = () => sleep(900); // autosave runs 500 ms after the last edit
  const card = (i) => page.locator('.card').nth(i);
  const titles = () => page.$$eval('.card .pagehead input', (els) => els.map((e) => e.value));
  const tool = (label) => page.locator('#pagebar button', { hasText: label });
  const opacities = () => page.$$eval('.card', (els) => els.map((e) => parseFloat(getComputedStyle(e).opacity)));
  const toolEnabled = () => page.$$eval('#pagebar button', (els) => els.map((e) => !e.disabled));
  const select = (i) => card(i).locator('.pagehead input').click(); // pointer down on a card selects it
  const near = (a, b) => Math.abs(a - b) < 1.5;

  const created = await raw(PORT, 'POST', '/api/projects', { body: JSON.stringify({ title: 'Bar Flyer' }) });
  R.created = created.status === 201;
  await page.goto(srv.url);
  await page.locator('#list li button').first().click();
  await page.waitForSelector('.card');

  // (1) Toolbar sits above the page grid and is enabled while page 1 is selected on open.
  const topOf = (sel) => page.evaluate((s) => document.querySelector(s).getBoundingClientRect().top, sel);
  R.toolbarAboveGrid = (await topOf('#pagebar')) < (await topOf('#grid'));
  R.toolbarEnabledWithPage = (await toolEnabled()).every(Boolean);

  // Two pages added from the toolbar: each goes after the selected page and becomes the selection.
  await tool('+ Page').click();
  await tool('+ Page').click();
  await idle();
  R.addPageFromToolbar = JSON.stringify(await titles()) === JSON.stringify(['Page 1', 'Page 2', 'Page 3'])
    && disk().pages.length === 3;

  // (2) Non-selected cards are dimmed (0.6), the selected card is not.
  R.dimNonSelected = JSON.stringify(await opacities()) === JSON.stringify([0.6, 0.6, 1]);
  await select(1);
  R.dimFollowsSelection = JSON.stringify(await opacities()) === JSON.stringify([0.6, 1, 0.6]);

  // (3) Duplicate acts on the selected page only: copy goes right after it, other pages keep their ids.
  const idsBefore = disk().pages.map((p) => p.id);
  await tool('Duplicate').click();
  await idle();
  const afterDup = disk().pages;
  R.duplicateActsOnSelected = JSON.stringify(afterDup.map((p) => p.title))
    === JSON.stringify(['Page 1', 'Page 2', 'Page 2 (copy)', 'Page 3'])
    && afterDup[0].id === idsBefore[0] && afterDup[1].id === idsBefore[1] && afterDup[3].id === idsBefore[2];

  // The copy is now selected: Move left moves it, the original stays put.
  await tool('Move left').click();
  await idle();
  R.moveLeftActsOnSelected = JSON.stringify(await titles()) === JSON.stringify(['Page 1', 'Page 2 (copy)', 'Page 2', 'Page 3']);
  await tool('Move right').click();
  await idle();
  R.moveRightActsOnSelected = JSON.stringify(disk().pages.map((p) => p.title))
    === JSON.stringify(['Page 1', 'Page 2', 'Page 2 (copy)', 'Page 3']);

  // (4) With no page selected (click the empty grid background) only '+ Page' is enabled; the rest are disabled.
  const g = await page.locator('#grid').boundingBox();
  await page.mouse.click(g.x + 4, g.y + 4);
  R.noSelectionNoCardSel = (await page.locator('.card.sel').count()) === 0;
  const enabledLabels = () => page.$$eval('#pagebar button', (els) => els.filter((e) => !e.disabled).map((e) => e.textContent.trim()));
  R.onlyAddPageEnabledWithNone = JSON.stringify(await enabledLabels()) === JSON.stringify(['+ Page']);
  R.allDimmedWithNone = (await opacities()).every((o) => o === 0.6);
  await tool('Duplicate').click({ force: true }); // a disabled button takes no click
  await idle();
  R.disabledDoesNothing = disk().pages.length === 4;

  // (5) Trash in the title row: deleting asks first. Dismissing keeps the page, accepting removes it.
  R.trashInTitleRow = await page.evaluate(() => {
    const c = document.querySelector('.card');
    const row = c.querySelector('.pagehead');
    const handle = c.querySelector('.pagehead .handle').getBoundingClientRect();
    const input = c.querySelector('.pagehead input').getBoundingClientRect();
    const trash = c.querySelector('.pagehead [aria-label="Delete page"]').getBoundingClientRect();
    const mid = (r) => r.top + r.height / 2;
    const near = (a, b) => Math.abs(a - b) < 2;
    return !!row && handle.right <= input.left && trash.left >= input.right
      && near(mid(handle), mid(input)) && near(mid(trash), mid(input));
  });
  R.handleIsHandSymbol = (await card(0).locator('.handle svg[aria-label="Drag to reorder"]').count()) === 1;
  R.trashIsSvgIcon = (await card(3).locator('[aria-label="Delete page"] svg').count()) === 1;
  acceptDialog = false;
  await card(3).locator('[aria-label="Delete page"]').click();
  await idle();
  R.trashDismissKeeps = (await titles()).length === 4;
  acceptDialog = true;
  await card(3).locator('[aria-label="Delete page"]').click();
  await idle();
  R.trashAccepted = JSON.stringify(disk().pages.map((p) => p.title)) === JSON.stringify(['Page 1', 'Page 2', 'Page 2 (copy)']);

  // (6) Drag by the handle reorders: Page 1 dragged onto the last card moves to the end.
  await card(0).locator('.handle').dragTo(card(2));
  await idle();
  R.dragHandleReorders = JSON.stringify(disk().pages.map((p) => p.title)) === JSON.stringify(['Page 2', 'Page 2 (copy)', 'Page 1']);

  // (8) '+ Page' with no selection appends at the end and selects the new page; with a selection it goes after it.
  const g2 = await page.locator('#grid').boundingBox();
  await page.mouse.click(g2.x + 4, g2.y + 4);
  await tool('+ Page').click();
  await idle();
  R.addPageNoSelectionAppends = JSON.stringify(await titles()) === JSON.stringify(['Page 2', 'Page 2 (copy)', 'Page 1', 'Page 4'])
    && JSON.stringify(disk().pages.map((p) => p.title)) === JSON.stringify(['Page 2', 'Page 2 (copy)', 'Page 1', 'Page 4']);
  R.addPageNoSelectionSelectsNew = await card(3).evaluate((c) => c.classList.contains('sel'));
  await select(0);
  await tool('+ Page').click();
  await idle();
  R.addPageAfterSelected = JSON.stringify(await titles()) === JSON.stringify(['Page 2', 'Page 5', 'Page 2 (copy)', 'Page 1', 'Page 4'])
    && await card(1).evaluate((c) => c.classList.contains('sel'));

  // (7) The folder line scrolls away: hidden once scrolled down, visible at the top. The toolbar and
  // header keep their existing behaviour (the header stays sticky, the folder line does not).
  await page.setViewportSize({ width: 400, height: 600 });
  await page.evaluate(() => window.scrollTo(0, 0));
  R.pageScrolls = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await sleep(100);
  R.folderHiddenWhenScrolled = (await page.evaluate(() => document.querySelector('#base').getBoundingClientRect().bottom)) <= 0;
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(100);
  R.folderVisibleAtTop = await page.evaluate(() => {
    const r = document.querySelector('#base').getBoundingClientRect();
    return r.top >= 0 && r.bottom > 0 && document.querySelector('#base').textContent.startsWith('Projects folder:');
  });

  R.pageErrors = errors.length ? errors : 'none';
  R.serverStderr = srv.stderr().includes('Traceback') ? 'TRACEBACK' : 'no tracebacks';
  console.log(JSON.stringify(R, null, 2));
  const failed = Object.entries(R).filter(([, v]) => v === false).map(([k]) => k);
  console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL CHECKS PASSED');
  await browser.close();
  srv.stop();
  process.exit(failed.length || errors.length || R.serverStderr !== 'no tracebacks' ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
