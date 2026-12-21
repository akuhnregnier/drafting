// Z-order e2e: items later in page.items are drawn on top, in edit and preview. The Z +, Z −,
// To front, To back buttons and Ctrl/Cmd+] / [ change the order in project.json; no-op at the ends;
// undo restores; external reorders re-render within 1 s. Real server.py in a temp dir, real Chrome.
// Run: node zorder.js
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, sleep } = require('./harness');

const PORT = 8774;
const text = (id, t, x, y) => ({ id, type: 'text', text: t, fontSize: 12, x, y, w: 60, h: 20 });
const BUTTONS = ['zBackward', 'zForward', 'zBack', 'zFront'];

async function run(srv, browser) {
  const errors = [];
  const R = {};   // check name -> true/false
  const bad = []; // step mismatches, shown when a step check fails

  const created = await raw(PORT, 'POST', '/api/projects', { body: JSON.stringify({ title: 'Z Order' }) });
  if (created.status !== 201) throw new Error('create failed: ' + created.status);
  const dir = JSON.parse(created.body).dir;
  const file = path.join(srv.cwd, dir, 'project.json');
  // Page 1: A and B overlap, B is later so B is on top. Page 2: three separate items X, Y, Z.
  fs.writeFileSync(file, JSON.stringify({ title: 'Z Order', version: 1, pages: [
    { id: 'p1', title: 'Overlap', items: [text('a', 'A', 10, 10), text('b', 'B', 20, 15)] },
    { id: 'p2', title: 'Order', items: [text('x', 'X', 10, 5), text('y', 'Y', 10, 40), text('z', 'Z', 10, 75)] },
  ] }, null, 2));

  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404|409/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('dialog', (d) => d.accept());

  const disk = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const order = (pid) => disk().pages.find((p) => p.id === pid).items.map((i) => i.id).join('');
  const waitOrder = async (pid, want, ms = 2000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms && order(pid) !== want) await sleep(50);
    return order(pid) === want;
  };
  const idle = () => sleep(700); // autosave runs 500 ms after the last change
  const buttonsDisabled = () => page.$$eval('#zBackward, #zForward, #zBack, #zFront', (bs) => bs.map((b) => b.disabled));
  const btn = (id) => page.click('#' + id);

  // Selects an item by clicking a point on its top grip strip that no other item covers.
  const selectItem = async (id) => {
    const pt = await page.evaluate((id) => {
      const box = document.querySelector(`.item[data-id="${id}"]`);
      const r = box.getBoundingClientRect();
      for (let fx = 0.1; fx <= 0.9; fx += 0.05) {
        const x = r.left + r.width * fx, y = r.top + 3;
        const hit = document.elementFromPoint(x, y);
        if (hit && hit.classList.contains('grip') && hit.parentElement === box) return { x, y };
      }
      return null;
    }, id);
    if (!pt) throw new Error('no visible grip for ' + id);
    await page.mouse.click(pt.x, pt.y);
  };
  // The id of the item on top at the centre of the A/B overlap (elementFromPoint = the real stacking).
  const overlapTop = () => page.evaluate(() => {
    const a = document.querySelector('.item[data-id="a"]').getBoundingClientRect();
    const b = document.querySelector('.item[data-id="b"]').getBoundingClientRect();
    const l = Math.max(a.left, b.left), r = Math.min(a.right, b.right);
    const t = Math.max(a.top, b.top), bo = Math.min(a.bottom, b.bottom);
    return document.elementFromPoint((l + r) / 2, (t + bo) / 2)?.closest('.item')?.dataset.id ?? null;
  });
  // Milliseconds until the overlap shows `want` on top, or -1 if it does not within `ms`.
  const timeToTop = async (want, ms = 1000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if ((await overlapTop()) === want) return Date.now() - t0;
      await sleep(20);
    }
    return -1;
  };
  // Agent-style external write: temp file in the same folder, then rename over project.json.
  const agentReorder = (pid, ids) => {
    const d = disk();
    const p = d.pages.find((x) => x.id === pid);
    p.items = ids.map((id) => p.items.find((i) => i.id === id));
    const tmp = path.join(srv.cwd, dir, '.agent.tmp');
    fs.writeFileSync(tmp, JSON.stringify(d, null, 2));
    fs.renameSync(tmp, file);
  };

  await page.goto(srv.url);
  await page.locator('#list li', { hasText: dir }).locator('button').click();
  await page.waitForSelector('#grid .card');
  await sleep(400);

  // (1) Stacking follows array order: B (later) is on top of A at their overlap.
  R.initialTopIsB = (await overlapTop()) === 'b';
  R.disabledWithoutSelection = (await buttonsDisabled()).every(Boolean);

  // Selecting does not reorder: A is selected and still under B.
  await selectItem('a');
  R.selectDoesNotReorder = (await overlapTop()) === 'b' && order('p1') === 'ab';
  R.enabledWithSelection = (await buttonsDisabled()).every((d) => !d);

  // Clicking the empty grid background clears the selection, which disables the buttons again.
  const g = await page.locator('#grid').boundingBox();
  await page.mouse.click(g.x + 4, g.y + 4);
  R.disabledAfterClear = (await buttonsDisabled()).every(Boolean);
  await selectItem('a');

  // (2) To front on A: A moves to the end and the stacking follows. Already at the front: no change.
  await btn('zFront');
  R.frontOnDisk = await waitOrder('p1', 'ba');
  R.frontStacking = (await overlapTop()) === 'a';
  await btn('zFront');
  await idle();
  R.frontAtLimitNoop = order('p1') === 'ba';
  // To back, then Z − at the bottom: no change.
  await btn('zBack');
  R.backOnDisk = await waitOrder('p1', 'ab');
  R.backStacking = (await overlapTop()) === 'b';
  await btn('zBackward');
  await idle();
  R.backwardAtLimitNoop = order('p1') === 'ab';

  // (3) Preview: same stacking, buttons disabled. Back to the editor afterwards.
  await page.click('#preview');
  await page.waitForSelector('#grid .spread');
  R.previewTopIsB = (await overlapTop()) === 'b';
  R.previewButtonsDisabled = (await buttonsDisabled()).every(Boolean);
  await page.click('#preview');
  await page.waitForSelector('#grid .card');
  await selectItem('a');

  // (4) Buttons on page 2: each row is the item to select, the button, and the order after it.
  const buttonSteps = [
    ['x', 'zBackward', 'xyz'], // already at the bottom
    ['x', 'zForward', 'yxz'],
    ['x', 'zForward', 'yzx'],
    ['x', 'zForward', 'yzx'], // already at the top
    ['x', 'zBack', 'xyz'],
    ['y', 'zFront', 'xzy'],
    ['y', 'zFront', 'xzy'], // already at the top
    ['y', 'zBackward', 'xyz'],
    ['y', 'zBack', 'yxz'],
  ];
  for (const [id, b, want] of buttonSteps) {
    await selectItem(id);
    await btn(b);
    await idle();
    if (order('p2') !== want) bad.push(`${id} ${b}: want ${want}, got ${order('p2')}`);
  }
  R.buttonSteps = !bad.length;

  // (5) Keyboard: Ctrl/Cmd+] and [ step one; with Shift they go to the front or back.
  const keySteps = [
    ['x', 'Control+BracketRight', 'yzx'],
    ['x', 'Control+BracketLeft', 'yxz'],
    ['x', 'Control+Shift+BracketRight', 'yzx'],
    ['x', 'Control+Shift+BracketLeft', 'xyz'],
    ['y', 'Meta+BracketRight', 'xzy'],
  ];
  const badKeys = bad.length;
  for (const [id, k, want] of keySteps) {
    await selectItem(id);
    await page.keyboard.press(k);
    await idle();
    if (order('p2') !== want) bad.push(`${id} ${k}: want ${want}, got ${order('p2')}`);
  }
  R.keySteps = bad.length === badKeys;
  // While typing in a text box the shortcut is ignored and the box keeps its native keys.
  await page.locator('.item[data-id="y"] .txt').click();
  await page.keyboard.press('Control+BracketRight');
  await idle();
  R.typingIgnored = order('p2') === 'xzy';
  await page.keyboard.press('Escape');

  // (6) Undo and redo restore and reapply a reorder made with the shortcut.
  await selectItem('x');
  await page.keyboard.press('Control+BracketRight');
  R.keyMoved = await waitOrder('p2', 'zxy');
  await page.keyboard.press('Control+z');
  R.undoRestores = await waitOrder('p2', 'xzy');
  await page.keyboard.press('Control+Shift+z');
  R.redoReapplies = await waitOrder('p2', 'zxy');
  await page.keyboard.press('Control+z');
  await waitOrder('p2', 'xzy');

  // (7) External reorder (an agent edits project.json) re-renders the stacking within 1 s, in edit and preview.
  agentReorder('p1', ['b', 'a']);
  R.externalEditWithin1s = (await timeToTop('a')) >= 0;
  await page.click('#preview');
  await page.waitForSelector('#grid .spread');
  R.previewShowsExternal = (await overlapTop()) === 'a';
  agentReorder('p1', ['a', 'b']);
  R.previewLiveWithin1s = (await timeToTop('b')) >= 0;
  await page.click('#preview');
  await page.waitForSelector('#grid .card');

  // (8) A new text box is appended, so it is drawn over the items it overlaps.
  await selectItem('a');
  await btn('addText');
  const t0 = Date.now();
  while (Date.now() - t0 < 2000 && disk().pages[0].items.length < 3) await sleep(50);
  await idle();
  const added = disk().pages[0].items.at(-1);
  R.newItemLast = !!added && !['a', 'b'].includes(added.id);
  R.newItemOnTop = await page.evaluate((id) => {
    const r = document.querySelector(`.item[data-id="${id}"]`).getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.item')?.dataset.id === id;
  }, added.id);
  await page.keyboard.press('Escape');

  // The DOM order of each page matches project.json.
  const domOrder = await page.evaluate(() => [...document.querySelectorAll('.card')].map((c) =>
    [...c.querySelectorAll('.item')].map((i) => i.dataset.id).join('')));
  R.domMatchesArray = JSON.stringify(domOrder) === JSON.stringify([order('p1'), order('p2')]);

  R.noPageErrors = errors.length === 0;
  return { R, bad, errors };
}

(async () => {
  const srv = await startServer(PORT);
  const browser = await launch();
  let code = 2;
  try {
    const { R, bad, errors } = await run(srv, browser);
    console.log(JSON.stringify(R, null, 2));
    if (bad.length) console.log('Mismatches:\n  ' + bad.join('\n  '));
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
