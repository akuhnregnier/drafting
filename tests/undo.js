// Undo/redo e2e: real server.py in a temp dir, real Chrome. Run: node undo.js
// Each check compares project.json on disk before and after an action, so a step is only
// counted when the undo or redo is really saved.
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, sleep } = require('./harness');

const PORT = 8772;

(async () => {
  const srv = await startServer(PORT);
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  const conflicts = []; // 409 answers: undo and redo must never trigger the stale-version path
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404|409/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('response', (r) => { if (r.status() === 409) conflicts.push(r.url()); });
  page.on('dialog', (d) => d.accept());

  const R = {};
  const projFile = path.join(srv.cwd, 'undo-flyer', 'project.json');
  const disk = () => JSON.parse(fs.readFileSync(projFile, 'utf8'));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const titles = () => disk().pages.map((p) => p.title);
  const idle = () => sleep(900); // autosave runs 500 ms after the last edit
  const card = (i) => page.locator('.card').nth(i);
  const grip = (c) => card(c).locator('.item .grip').first();
  const tool = (label) => page.locator('#pagebar button', { hasText: label });
  const undoBtn = page.locator('#undo');
  const redoBtn = page.locator('#redo');
  const select = (i) => card(i).locator('.pagehead input').click(); // pointer down on a card selects it
  const blur = () => page.evaluate(() => document.activeElement && document.activeElement.blur());
  const undoKey = async () => { await blur(); await page.keyboard.press('ControlOrMeta+z'); };
  const redoKey = async () => { await blur(); await page.keyboard.press('ControlOrMeta+Shift+z'); };
  // Agent-style write: temp file in the same folder, then rename over the target.
  const agentWrite = (obj) => {
    const tmp = path.join(srv.cwd, 'undo-flyer', '.agent.tmp');
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
    fs.renameSync(tmp, projFile);
  };

  // One action, then undo and redo: each must land exactly on the saved state before/after it.
  async function roundTrip(name, action, undoVia = 'key', redoVia = 'button') {
    await idle();
    const s0 = disk();
    await action();
    await blur();
    await idle();
    const s1 = disk();
    R[name + 'Changed'] = !same(s0, s1);
    if (undoVia === 'key') await undoKey(); else await undoBtn.click();
    await idle();
    R[name + 'Undo'] = same(disk(), s0);
    if (redoVia === 'key') await redoKey(); else await redoBtn.click();
    await idle();
    R[name + 'Redo'] = same(disk(), s1);
  }

  const created = await raw(PORT, 'POST', '/api/projects', { body: JSON.stringify({ title: 'Undo Flyer' }) });
  R.created = created.status === 201;
  await page.goto(srv.url);
  await page.locator('#list li button').first().click();
  await page.waitForSelector('.card');

  // (1) Add text: a step like any other. Undo empties the history, so Undo is then disabled.
  await idle();
  const beforeAdd = disk();
  await tool('+Text').click();
  await blur();
  await idle();
  R.addChanged = disk().pages[0].items.length === 1;
  await undoBtn.click();
  await idle();
  R.addUndo = same(disk(), beforeAdd);
  R.undoDisabledWhenEmpty = await undoBtn.isDisabled();
  R.redoEnabledAfterUndo = !(await redoBtn.isDisabled());
  await redoKey();
  await idle();
  R.addRedo = disk().pages[0].items.length === 1 && disk().pages[0].items[0].text === 'Text';

  // (2) Font size: A+ is one step, undone with the button and redone with the keyboard.
  await roundTrip('fontSize', async () => {
    await card(0).locator('.item').first().hover();
    await card(0).locator('.item').first().locator('[aria-label="Larger text"]').click();
  }, 'button', 'key');
  R.fontSizeIsLarger = disk().pages[0].items[0].fontSize === 14;

  // (3) Move: one drag over many pointer moves is one step, so one undo restores the exact pre-drag position.
  await roundTrip('dragCoalesced', async () => {
    const g = await grip(0).boundingBox();
    const x = g.x + g.width / 2, y = g.y + g.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 80, y + 50, { steps: 20 });
    await page.mouse.up();
  });

  // (4) Delete item: Delete key on the selected item.
  await roundTrip('deleteItem', async () => {
    await grip(0).click();
    await page.keyboard.press('Delete');
  });
  R.deleteEmptied = disk().pages[0].items.length === 0;

  // (5) Typing burst: a whole typed word is one step, recorded when the text box loses focus.
  await tool('+Text').click();
  await idle();
  const beforeTyping = disk();
  await page.keyboard.type('hello world');
  await blur();
  await idle();
  R.typingRecorded = disk().pages[0].items[0].text === 'hello world';
  await undoKey();
  await idle();
  R.typingUndoOneStep = same(disk(), beforeTyping);
  await redoKey();
  await idle();
  R.typingRedo = disk().pages[0].items[0].text === 'hello world';

  // (6) Redo is cleared by a new action.
  await undoBtn.click();
  await idle();
  R.redoAvailableBeforeNewAction = !(await redoBtn.isDisabled());
  await tool('+Text').click();
  await blur();
  await idle();
  R.redoClearedByNewAction = await redoBtn.isDisabled();

  // (7) Page reorder (Move right on the selected page) and page delete (trash in the title row).
  await tool('+ Page').click(); // after the selected page: ['Page 1', 'Page 2']
  await idle();
  R.setupTwoPages = JSON.stringify(titles()) === JSON.stringify(['Page 1', 'Page 2']);
  await select(0);
  await roundTrip('pageReorder', async () => { await tool('Move right').click(); });
  await select(0);
  await roundTrip('pageDelete', async () => { await card(0).locator('[aria-label="Delete page"]').click(); }, 'button', 'key');

  // (8) External agent edit: adopted as a step, so undo returns to the state before the agent wrote.
  await idle();
  const preAgent = disk();
  const agentDoc = JSON.parse(JSON.stringify(preAgent));
  agentDoc.pages[0].items.push({ id: 'agent1', type: 'text', text: 'AGENT', fontSize: 12, x: 5, y: 5, w: 50, h: 10 });
  agentWrite(agentDoc);
  await page.waitForFunction(() => [...document.querySelectorAll('.txt')].some((e) => e.innerText === 'AGENT'), null, { timeout: 4000 });
  await idle();
  R.agentShown = disk().pages[0].items.some((i) => i.id === 'agent1');
  await undoKey();
  await idle();
  R.agentUndoRestoresPreAgentOnDisk = same(disk(), preAgent);
  R.agentUndoRestoresPreAgentRendered = (await page.locator('.txt', { hasText: 'AGENT' }).count()) === 0;

  // (9) Keyboard: Ctrl+Y redoes, Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z redoes.
  await blur();
  await page.keyboard.press('Control+y');
  await idle();
  R.ctrlYRedo = disk().pages[0].items.some((i) => i.id === 'agent1');
  await page.keyboard.press('ControlOrMeta+z');
  await idle();
  R.ctrlZUndo = same(disk(), preAgent);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await idle();
  R.ctrlShiftZRedo = disk().pages[0].items.some((i) => i.id === 'agent1');

  // (10) Inside a text box Ctrl/Cmd+Z is native text undo: the project step (the agent item) must stay.
  // Click the right side of the box: the A-/A+/L/R strip sits at its bottom left and would take a centre click.
  const agentBox = await page.locator('.txt', { hasText: 'AGENT' }).boundingBox();
  await page.mouse.click(agentBox.x + agentBox.width - 6, agentBox.y + agentBox.height / 2);
  await page.keyboard.type('q');
  await page.keyboard.press('ControlOrMeta+z');
  await blur();
  await idle();
  R.nativeUndoInBoxLeavesProject = disk().pages[0].items.some((i) => i.id === 'agent1');

  R.noConflicts409 = conflicts.length === 0;
  R.pageErrors = errors.length ? errors : 'none';
  R.serverStderr = srv.stderr().includes('Traceback') ? 'TRACEBACK' : 'no tracebacks';
  console.log(JSON.stringify(R, null, 2));
  const failed = Object.entries(R).filter(([, v]) => v === false).map(([k]) => k);
  console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL CHECKS PASSED');
  await browser.close();
  srv.stop();
  process.exit(failed.length || errors.length || R.serverStderr !== 'no tracebacks' ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
