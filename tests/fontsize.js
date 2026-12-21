// Font size: default 12pt, A+ persists to disk, legacy item without fontSize reads as 12. Run: node fontsize.js
const fs = require('fs');
const path = require('path');
const { startServer, launch, sleep, CQW } = require('./harness');

const PORT = 8767;
(async () => {
  const srv = await startServer(PORT);
  const browser = await launch();
  const errors = [];
  const R = {};
  const newPage = async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push('console: ' + m.text()); });
    page.on('dialog', (d) => (d.type() === 'prompt' ? d.accept('Font Test') : d.accept()));
    await page.goto(srv.url);
    await page.waitForSelector('#list', { state: 'attached' });
    return page;
  };
  const fsPx = (page) => page.evaluate(() => {
    const txt = document.querySelector('.item .txt');
    return { px: parseFloat(getComputedStyle(txt).fontSize), pageW: document.querySelector('.page').getBoundingClientRect().width };
  });
  const pt = async (page, want) => {
    const m = await fsPx(page);
    return Math.abs(m.px - m.pageW * want * CQW) < 0.5;
  };
  const diskItem = (name) => JSON.parse(fs.readFileSync(path.join(srv.cwd, name, 'project.json'), 'utf8')).pages[0].items[0];

  // A: new project, +Text defaults to 12, A+ goes to 14 and persists across reopen
  let page = await newPage();
  await page.click('#new');
  await page.waitForSelector('#app:not([hidden])');
  await page.locator('.card').nth(0).locator('button', { hasText: '+Text' }).click();
  await sleep(900);
  R.newTextDefault = diskItem('font-test').fontSize === 12 && await pt(page, 12);
  await page.locator('.card').nth(0).locator('.item').first().hover();
  await page.locator('.card').nth(0).locator('.fs button', { hasText: 'A+' }).click();
  await sleep(900);
  R.aPlusOnDisk = diskItem('font-test').fontSize === 14;
  R.aPlusRender = await pt(page, 14);
  await page.reload();
  await page.waitForSelector('#list button');
  await page.click('#list button');
  await page.waitForSelector('#app:not([hidden])');
  R.aPlusAfterReopen = await pt(page, 14);
  await page.context().close();

  // B: legacy project.json (no fontSize) reads as 12
  const legacy = {
    title: 'Legacy', version: 1,
    pages: [{ id: 'pa', title: 'Old', items: [{ id: 'ta', type: 'text', text: 'Old text', x: 8, y: 10, w: 84, h: 14 }] }],
  };
  fs.mkdirSync(path.join(srv.cwd, 'legacy'));
  fs.writeFileSync(path.join(srv.cwd, 'legacy', 'project.json'), JSON.stringify(legacy));
  page = await newPage();
  await page.locator('#list li', { hasText: 'Legacy' }).locator('button').click();
  await page.waitForSelector('#app:not([hidden])');
  await sleep(300);
  R.legacyDefault12 = await pt(page, 12);
  await page.context().close();

  R.pageErrors = errors.length ? errors : 'none';
  console.log(JSON.stringify(R, null, 2));
  const failed = Object.entries(R).filter(([k, v]) => v === false).map(([k]) => k);
  console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL CHECKS PASSED');
  await browser.close();
  srv.stop();
  process.exit(failed.length || errors.length ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
