// Booklet layout: edit grid slots (two columns when wide, one column in page order when narrow),
// centring in both modes, the page-count warning, drag reorder in the two-column grid, and the
// empty state. Real server.py in a temp dir, real Chrome. Run: node booklet.js
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, sleep } = require('./harness');

const PORT = 8773;
const WIDE = 1400;   // two cards fit
const MID = 600;     // two cards fit (2 x 260 + 16 gap + 2 x 3 side padding = 542)
const NARROW = 480;  // one column
const CARD_W = 260;
const GAP = 16;

// Plan: page 1 on the right of row 1 (left blank); then (2 left, 3 right), (4 left, 5 right).
// Entries are [title, row, side] in page order.
const EXPECT = {
  1: [['P1', 1, 'R']],
  2: [['P1', 1, 'R'], ['P2', 2, 'L']],
  3: [['P1', 1, 'R'], ['P2', 2, 'L'], ['P3', 2, 'R']],
  4: [['P1', 1, 'R'], ['P2', 2, 'L'], ['P3', 2, 'R'], ['P4', 3, 'L']],
  5: [['P1', 1, 'R'], ['P2', 2, 'L'], ['P3', 2, 'R'], ['P4', 3, 'L'], ['P5', 3, 'R']],
};

const pagesFor = (n) => Array.from({ length: n }, (_, i) => ({ id: 'p' + (i + 1), title: 'P' + (i + 1), items: [] }));

(async () => {
  const srv = await startServer(PORT);
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: WIDE, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404|409/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('dialog', (d) => d.accept());

  const R = {};
  let counter = 0;
  const makeProject = async (pages) => {
    const res = await raw(PORT, 'POST', '/api/projects', { body: JSON.stringify({ title: 'Booklet ' + (++counter) }) });
    if (res.status !== 201) throw new Error('create failed: ' + res.status);
    const dir = JSON.parse(res.body).dir;
    fs.writeFileSync(path.join(srv.cwd, dir, 'project.json'), JSON.stringify({ title: dir, version: 1, pages }, null, 2));
    return dir;
  };
  const diskJson = (dir) => JSON.parse(fs.readFileSync(path.join(srv.cwd, dir, 'project.json'), 'utf8'));
  const agentWrite = (dir, obj) => {
    const d = path.join(srv.cwd, dir);
    const tmp = path.join(d, '.agent.tmp');
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
    fs.renameSync(tmp, path.join(d, 'project.json'));
  };
  const openDir = async (dir) => {
    await page.goto(srv.url);
    await page.locator('#list li', { hasText: dir }).locator('button').click();
    await page.waitForSelector('.card');
    await sleep(700); // the first poll must not rewrite the file
  };
  const setWidth = async (w) => { await page.setViewportSize({ width: w, height: 900 }); await sleep(100); };
  const mid = () => page.evaluate(() => document.documentElement.clientWidth / 2);

  // Edit cards in DOM (page) order. Row = index of the card's top among distinct tops; side = card centre vs middle.
  const editCards = async () => {
    const cards = await page.$$eval('#grid .card', (cs) => cs.map((c) => {
      const r = c.getBoundingClientRect();
      return { title: c.querySelector('.pagehead input').value, top: Math.round(r.top), left: r.left, w: r.width, cx: (r.left + r.right) / 2 };
    }));
    const tops = [...new Set(cards.map((c) => c.top))].sort((a, b) => a - b);
    const m = await mid();
    return cards.map((c) => ({ ...c, row: tops.indexOf(c.top) + 1, side: c.cx > m ? 'R' : 'L' }));
  };
  const positions = (cards) => cards.map((c) => [c.title, c.row, c.side]);
  // Two-column block from the measured card boxes (border and padding included), blank slots included:
  // with no page on the left, the left column is one card and gap to the left of the right column.
  const blockCentre = (cards) => {
    const right = cards.filter((c) => c.side === 'R');
    const left = cards.filter((c) => c.side === 'L');
    const rLeft = Math.min(...right.map((c) => c.left));
    const rRight = Math.max(...right.map((c) => c.left + c.w));
    const lLeft = left.length ? Math.min(...left.map((c) => c.left)) : rLeft - (CARD_W + GAP);
    return (lLeft + rRight) / 2;
  };
  const previewCentres = () => page.$$eval('#grid .spread', (rows) => rows.map((row) => {
    const ls = [...row.children];
    const l = ls[0].getBoundingClientRect();
    const r = ls[ls.length - 1].getBoundingClientRect();
    return (l.left + r.right) / 2;
  }));
  const warnState = () => page.$eval('#warnPages', (w) => ({ shown: !w.hidden, text: w.textContent }));
  // The warning updates live: poll for up to 4 s until the condition holds.
  const waitWarn = async (ok) => {
    let s = await warnState();
    for (let i = 0; i < 40 && !ok(s); i++) { await sleep(100); s = await warnState(); }
    return s;
  };

  // (1) Edit grid: wide viewport positions for 1..5 pages, both widths centred, narrow = one column in order.
  for (const n of [1, 2, 3, 4, 5]) {
    await openDir(await makeProject(pagesFor(n)));
    await setWidth(WIDE);
    const wide = await editCards();
    R[`edit${n}WidePositions`] = JSON.stringify(positions(wide)) === JSON.stringify(EXPECT[n]);
    R[`edit${n}WideCentred`] = Math.abs(blockCentre(wide) - (await mid())) <= 3;
    await setWidth(MID);
    const midCards = await editCards();
    R[`edit${n}MidPositions`] = JSON.stringify(positions(midCards)) === JSON.stringify(EXPECT[n]);
    R[`edit${n}MidCentred`] = Math.abs(blockCentre(midCards) - (await mid())) <= 3;
    await setWidth(NARROW);
    const narrow = await editCards();
    const sameLeft = narrow.every((c) => Math.abs(c.left - narrow[0].left) < 1);
    const inOrder = narrow.every((c, i) => c.title === 'P' + (i + 1) && (i === 0 || c.top > narrow[i - 1].top));
    const m = await mid();
    const centred = narrow.every((c) => Math.abs(c.cx - m) <= 2);
    R[`edit${n}NarrowOneColumnInOrder`] = sameLeft && inOrder;
    R[`edit${n}NarrowCentred`] = centred;
  }
  await setWidth(WIDE);

  // (1b) Side padding is 3px: at the width where two cards just fill the window (2 x 260 + 16 gap + 2 x 3),
  // the left card edge is about 3px from the viewport left.
  await openDir(await makeProject(pagesFor(2)));
  await setWidth(2 * CARD_W + GAP + 6);
  R.twoFillLeftEdge3px = Math.abs(Math.min(...(await editCards()).map((c) => c.left)) - 3) <= 1;
  await setWidth(WIDE);

  // (2) Preview: the booklet block is centred at every width, and does not overflow when narrow.
  for (const n of [1, 3, 4]) {
    await openDir(await makeProject(pagesFor(n)));
    await page.click('#preview');
    await page.waitForSelector('#grid .spread');
    for (const [name, w] of [['Wide', WIDE], ['Mid', MID], ['Narrow', NARROW]]) {
      await setWidth(w);
      const m = await mid();
      R[`preview${n}${name}Centred`] = (await previewCentres()).every((c) => Math.abs(c - m) <= 3);
    }
    R[`preview${n}NarrowNoOverflow`] = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    await page.click('#preview'); // back to Edit
    await setWidth(WIDE);
  }

  // (3) Warning line: shown for 1,2,3,5,6 pages, hidden for 4 and 8; above the page toolbar.
  for (const n of [1, 2, 3, 4, 5, 6, 8]) {
    await openDir(await makeProject(pagesFor(n)));
    const s = await warnState();
    const missing = (4 - (n % 4)) % 4;
    R[`warn${n}MatchesCount`] = s.shown === (missing > 0);
    if (missing) R[`warn${n}Text`] = s.text.includes(`${n} page${n === 1 ? '' : 's'}:`) && s.text.includes(`add ${missing} more`);
    if (n === 3) {
      const top = (sel) => page.evaluate((q) => document.querySelector(q).getBoundingClientRect().top, sel);
      R.warnAbovePagebar = (await top('#warnPages')) <= (await top('#pagebar'));
      await page.click('#preview');
      R.warnShowsInPreview = (await warnState()).shown === true;
      await page.click('#preview');
    }
  }

  // (4) Warning follows edits live: add page, delete page, agent edit (in edit and preview).
  await openDir(await makeProject(pagesFor(3)));
  R.liveStartShown = (await warnState()).shown === true;
  await page.click('#addPage');
  R.liveAddPageHides = (await waitWarn((s) => !s.shown)).shown === false;
  await page.locator('#grid .card').nth(0).locator('button[aria-label="Delete page"]').click();
  R.liveDeletePageShows = (await waitWarn((s) => s.shown)).shown === true;
  const agentDir = await makeProject(pagesFor(3)); // separate project for the agent check
  await openDir(agentDir);
  const cur = diskJson(agentDir);
  cur.pages = pagesFor(5);
  agentWrite(agentDir, cur);
  const five = await waitWarn((s) => s.shown && s.text.includes('add 3 more'));
  R.liveAgentToFiveShows = five.shown && five.text.includes('add 3 more');
  await page.click('#preview');
  const fivePreview = await waitWarn((s) => s.shown && s.text.includes('add 3 more'));
  R.liveAgentInPreview = fivePreview.shown && fivePreview.text.includes('add 3 more');
  const four = pagesFor(4);
  const cur4 = diskJson(agentDir);
  cur4.pages = four;
  agentWrite(agentDir, cur4);
  R.liveAgentToFourHidesInPreview = (await waitWarn((s) => !s.shown)).shown === false;
  await page.click('#preview');

  // (5) Drag reorder by the handle in the two-column grid persists to project.json and re-lays out.
  const dragDir = await makeProject(pagesFor(3));
  await openDir(dragDir);
  await setWidth(WIDE);
  await page.locator('#grid .card').nth(2).locator('.handle').dragTo(page.locator('#grid .card').nth(0));
  await sleep(900); // autosave runs 500 ms after the move
  const dragged = await editCards();
  R.dragLayoutAfterMove = JSON.stringify(positions(dragged)) === JSON.stringify([['P3', 1, 'R'], ['P1', 2, 'L'], ['P2', 2, 'R']]);
  R.dragPersisted = JSON.stringify(diskJson(dragDir).pages.map((p) => p.title)) === JSON.stringify(['P3', 'P1', 'P2']);

  // (6) Empty state: a project file with no pages opens with one page, and '+ Page' still works.
  const emptyDir = await makeProject([]);
  await openDir(emptyDir);
  R.emptyOpensWithOnePage = (await page.locator('#grid .card').count()) === 1;
  await page.click('#addPage');
  await sleep(900);
  R.emptyAddPageWorks = (await page.locator('#grid .card').count()) === 2 && diskJson(emptyDir).pages.length === 2;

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
