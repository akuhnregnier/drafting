// Text alignment: L / R buttons set align, rendered in edit and preview, undo/redo, copy/paste,
// external edits, and a missing align stays missing after an unrelated save. Run: node align.js
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, sleep } = require('./harness');

const PORT = 8778;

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
  const dir = path.join(srv.cwd, 'align-flyer');
  const projFile = path.join(dir, 'project.json');
  const disk = () => JSON.parse(fs.readFileSync(projFile, 'utf8'));
  const idle = () => sleep(900); // autosave runs 500 ms after the last edit
  // Agent-style write: temp file in the same folder, then rename over the target.
  const agentWrite = (obj) => {
    const tmp = path.join(dir, '.agent.tmp');
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
    fs.renameSync(tmp, projFile);
  };
  const item = (i) => page.locator('.card .item').nth(i);
  const btn = (i, side) => item(i).locator(`.fs button[title="Align ${side}"]`);
  const clickBtn = async (i, side) => { await item(i).hover(); await btn(i, side).click(); await idle(); };
  const textAlign = (sel) => page.locator(sel).evaluate((e) => getComputedStyle(e).textAlign);
  const undo = async () => { await page.click('#undo'); await idle(); };
  const redo = async () => { await page.click('#redo'); await idle(); };

  // Setup: a project with an item without align (t1) and one with align right (t2).
  await raw(PORT, 'POST', '/api/projects', { body: JSON.stringify({ title: 'Align Flyer' }) });
  agentWrite({
    title: 'Align Flyer', version: 1,
    pages: [{ id: 'pa', title: 'Front', items: [
      { id: 't1', type: 'text', text: 'Plain', fontSize: 12, x: 8, y: 10, w: 84, h: 14 },
      { id: 't2', type: 'text', text: 'Kept', fontSize: 12, align: 'right', x: 8, y: 40, w: 84, h: 14 },
    ] }],
  });
  await page.goto(srv.url);
  await page.locator('#list li button').first().click();
  await page.waitForSelector('.card .item');
  await idle();

  // (1) Missing align renders left; an unrelated UI save writes nothing for it and keeps align right on t2.
  R.missingRendersLeft = (await textAlign('.card .item .txt >> nth=0')) === 'left';
  R.existingRightRendered = (await textAlign('.card .item .txt >> nth=1')) === 'right';
  await page.fill('#title', 'Align Flyer 2');
  await idle();
  R.unrelatedSaveWrote = disk().title === 'Align Flyer 2';
  R.missingStaysMissing = !('align' in disk().pages[0].items[0]);
  R.existingUntouched = disk().pages[0].items[1].align === 'right';

  // (2) Click R: align right on disk and in the render; the pressed state moves to R.
  await clickBtn(0, 'right');
  R.rightOnDisk = disk().pages[0].items[0].align === 'right';
  R.rightRendered = (await textAlign('.card .item .txt >> nth=0')) === 'right';
  R.rightPressed = (await btn(0, 'right').getAttribute('aria-pressed')) === 'true'
    && (await btn(0, 'left').getAttribute('aria-pressed')) === 'false';

  // (3) Click L back: align left on disk and in the render.
  await clickBtn(0, 'left');
  R.leftOnDisk = disk().pages[0].items[0].align === 'left';
  R.leftRendered = (await textAlign('.card .item .txt >> nth=0')) === 'left';

  // (4) Undo and redo: one step per click. Steps were: title, R, L.
  await undo();
  R.undoToRight = disk().pages[0].items[0].align === 'right';
  await undo();
  R.undoToMissing = !('align' in disk().pages[0].items[0]) && disk().title === 'Align Flyer 2';
  await undo();
  R.undoToTitleBefore = disk().title === 'Align Flyer';
  await redo();
  R.redoToTitle = disk().title === 'Align Flyer 2' && !('align' in disk().pages[0].items[0]);
  await redo();
  R.redoToRight = disk().pages[0].items[0].align === 'right';
  await redo();
  R.redoToLeft = disk().pages[0].items[0].align === 'left';

  // (5) Copy and paste keep align: t1 is set to right, copied (selected by its grip) and pasted.
  await clickBtn(0, 'right');
  await item(0).locator('.grip').click();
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
  const pasted = disk().pages[0].items[2];
  R.pasteOnDisk = disk().pages[0].items.length === 3 && !!pasted && pasted.align === 'right' && pasted.id !== 't1';
  R.pasteRendered = (await textAlign('.card .item .txt >> nth=2')) === 'right';

  // (6) Preview shows the same alignment, read-only.
  await page.click('#preview');
  await sleep(200);
  R.previewRight = (await textAlign('#grid .txt >> nth=0')) === 'right';
  R.previewKept = (await textAlign('#grid .txt >> nth=1')) === 'right';
  await page.click('#preview'); // back to Edit
  await page.waitForSelector('.card .item');

  // (7) External edit to align updates within 1 s (poll is 500 ms). Clicks above left focus on a button, so the edit is not held back.
  await page.evaluate(() => document.activeElement?.blur());
  const next = disk();
  next.pages[0].items[0].align = 'left';
  const t0 = Date.now();
  agentWrite(next);
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.card .item .txt')).textAlign === 'left', null, { timeout: 3000 });
  R.externalWithin1s = Date.now() - t0 < 1000;
  await idle();
  R.externalKeptOnDisk = disk().pages[0].items[0].align === 'left';

  R.errors = errors.length ? errors : 'none';
  console.log(JSON.stringify(R, null, 2));
  const failed = Object.entries(R).filter(([k, v]) => v === false).map(([k]) => k);
  console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL CHECKS PASSED');
  await browser.close();
  srv.stop();
  process.exit(failed.length || errors.length ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
