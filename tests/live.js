// Live sync e2e: real server.py in a temp dir, real Chrome. Run: node live.js
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, sleep } = require('./harness');

const PORT = 8768;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

(async () => {
  const srv = await startServer(PORT);
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  const puts = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404|409/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('response', (r) => { if (r.request().method() === 'PUT' && r.url().includes('/api/project/')) puts.push(r.status()); });
  page.on('dialog', (d) => d.accept());

  const R = {};
  const projFile = path.join(srv.cwd, 'live-flyer', 'project.json');
  const disk = () => JSON.parse(fs.readFileSync(projFile, 'utf8'));
  // Agent-style write: temp file in the same folder, then rename over the target.
  const agentWrite = (obj) => {
    const tmp = path.join(srv.cwd, 'live-flyer', '.agent.tmp');
    fs.writeFileSync(tmp, typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2));
    fs.renameSync(tmp, projFile);
  };
  const pageTitles = () => page.$$eval('.card .pagehead input', (els) => els.map((e) => e.value));

  // Setup: create a project through the server API and open it in the browser.
  const created = await raw(PORT, 'POST', '/api/projects', { body: JSON.stringify({ title: 'Live Flyer' }) });
  R.created = created.status === 201;
  await page.goto(srv.url);
  await page.locator('#list li button').first().click();
  await page.waitForSelector('.card');
  await sleep(700);
  R.opened = (await pageTitles()).length === 1;

  // (1) External page with only title + text renders fast, unknown fields survive, defaults get saved back.
  const base = disk();
  const withExternal = {
    ...base,
    pages: [...base.pages, { title: 'X', note: 'keep me', items: [{ type: 'text', text: 'hi' }] }],
  };
  let t0 = Date.now();
  agentWrite(withExternal);
  await page.waitForFunction(() => [...document.querySelectorAll('.card .pagehead input')].some((e) => e.value === 'X'), null, { timeout: 3000 });
  R.t1RenderMs = Date.now() - t0;
  R.t1Renders = R.t1RenderMs < 1000;
  await sleep(1300);
  const afterSave = disk();
  const xPage = afterSave.pages.find((p) => p.title === 'X');
  const xItem = xPage && xPage.items[0];
  R.t1Kept = !!xPage;
  R.t1Defaults = !!xPage && typeof xPage.id === 'string' && !!xPage.id &&
    !!xItem && typeof xItem.id === 'string' && xItem.id.length > 0 && xItem.fontSize === 12 &&
    xItem.x === 10 && xItem.y === 10 && xItem.w === 60 && xItem.h === 15 && xItem.text === 'hi';
  R.t1UnknownKept = !!xPage && xPage.note === 'keep me';
  R.t1Visible = (await pageTitles()).includes('X');

  // (2) External image dropped into images/ and referenced: renders within 1 s.
  fs.writeFileSync(path.join(srv.cwd, 'live-flyer', 'images', 'ext-pixel.png'), PNG);
  const cur = disk();
  cur.pages[0].items.push({ type: 'image', src: 'images/ext-pixel.png', x: 10, y: 10, w: 50, h: 30 });
  t0 = Date.now();
  agentWrite(cur);
  try {
    await page.waitForFunction(() => [...document.querySelectorAll('.item img')].some((i) =>
      i.src.includes('ext-pixel.png') && i.complete && i.naturalWidth > 0), null, { timeout: 3000 });
    R.t2RenderMs = Date.now() - t0;
    R.t2Renders = R.t2RenderMs < 1000;
  } catch { R.t2Renders = false; }

  // (5) Item being edited is not re-rendered while focused; external version lands after blur.
  const txt = page.locator('.item .txt').first();
  await txt.click();
  await page.keyboard.type('draft');
  await page.evaluate(() => { document.querySelector('.item .txt').__mark = 'same-node'; });
  const cur5 = disk();
  cur5.pages.push({ id: 'zz999', title: 'Focus test', items: [] });
  agentWrite(cur5);
  await sleep(1300);
  R.t5NotRerendered = await page.evaluate(() => document.querySelector('.item .txt').__mark === 'same-node');
  R.t5StillFocused = await page.evaluate(() => document.activeElement.classList.contains('txt'));
  R.t5Deferred = !(await pageTitles()).includes('Focus test');
  await page.locator('#folder').click(); // blur
  await page.waitForFunction(() => [...document.querySelectorAll('.card .pagehead input')].some((e) => e.value === 'Focus test'), null, { timeout: 2000 }).catch(() => {});
  R.t5AdoptedAfterBlur = (await pageTitles()).includes('Focus test');
  await sleep(300);

  // (3) Stale save: poll is held on the old version, browser saves, server answers 409, external version shows.
  const before = disk();
  const staleVersion = await (await fetch(`${srv.url}api/project/live-flyer/version`)).json();
  await page.route('**/api/project/live-flyer/version', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(staleVersion) }));
  const withExt3 = { ...before, pages: [...before.pages, { id: 'ext3', title: 'Ext3', items: [] }] };
  agentWrite(withExt3);
  await page.locator('.item .txt').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' LOCAL');
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('Changed on disk'), null, { timeout: 4000 }).catch(() => {});
  R.t3Got409 = puts.includes(409);
  await page.unroute('**/api/project/live-flyer/version');
  await page.locator('#folder').click(); // blur so the external version can be adopted
  await page.waitForFunction(() => [...document.querySelectorAll('.card .pagehead input')].some((e) => e.value === 'Ext3'), null, { timeout: 2000 }).catch(() => {});
  await sleep(300);
  R.t3ShowsExternal = (await pageTitles()).includes('Ext3');
  R.t3LocalEditDropped = !(await page.locator('.item .txt').allInnerTexts()).some((t) => t.includes('LOCAL'));

  // (4) Invalid JSON is ignored (no crash), then valid JSON recovers.
  agentWrite('{"title": "Broken", "pages": [{"id": "x", "tit');
  await sleep(1200);
  R.t4NoCrash = (await pageTitles()).includes('Ext3') && (await page.locator('.card').count()) >= 2;
  R.t4StillOpen = await page.locator('#app').isVisible();
  const good = { ...withExt3, title: 'Live Flyer', pages: [...withExt3.pages, { title: 'Fixed', items: [] }] };
  agentWrite(good);
  await page.waitForFunction(() => [...document.querySelectorAll('.card .pagehead input')].some((e) => e.value === 'Fixed'), null, { timeout: 2000 }).catch(() => {});
  R.t4Recovers = (await pageTitles()).includes('Fixed');

  R.pageErrors = errors.length ? errors : 'none';
  R.serverStderr = srv.stderr().includes('Traceback') ? 'TRACEBACK' : 'no tracebacks';
  console.log(JSON.stringify(R, null, 2));
  const failed = Object.entries(R).filter(([k, v]) => v === false).map(([k]) => k);
  console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL CHECKS PASSED');
  await browser.close();
  srv.stop();
  process.exit(failed.length || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
