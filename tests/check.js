// End-to-end: real server.py in a temp dir, real Chrome. Run: node check.js
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, writePng, sleep } = require('./harness');

const PORT = 8766;
(async () => {
  const srv = await startServer(PORT);
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('dialog', (d) => (d.type() === 'prompt' ? d.accept('Summer Flyer') : d.accept()));
  const dir = (name) => path.join(srv.cwd, name);
  const disk = (name) => JSON.parse(fs.readFileSync(path.join(dir(name), 'project.json'), 'utf8'));
  const R = {};
  const wait = (ms = 900) => sleep(ms);

  await page.goto(srv.url);
  await page.waitForSelector('#list', { state: 'attached' });
  R.emptyList = (await page.locator('#list li').count()) === 0;

  await page.click('#new');
  await page.waitForSelector('#app:not([hidden])');
  R.dirCreated = fs.existsSync(dir('summer-flyer'));
  R.filesCreated = ['CLAUDE.md', 'project.json', 'images'].every((f) => fs.existsSync(path.join(dir('summer-flyer'), f)));
  R.exampleClaudeIsTemplate = fs.readFileSync(path.join(__dirname, '..', 'example-project', 'CLAUDE.md'), 'utf8')
    === fs.readFileSync(path.join(__dirname, '..', 'CLAUDE.template.md'), 'utf8');
  R.claudeIsTemplate = fs.readFileSync(path.join(dir('summer-flyer'), 'CLAUDE.md'), 'utf8')
    === fs.readFileSync(path.join(__dirname, '..', 'CLAUDE.template.md'), 'utf8');

  await page.locator('.card').nth(0).locator('button', { hasText: '+Text' }).click();
  await wait(200);
  await page.keyboard.type('Hello flyer');
  await wait();
  R.textOnDisk = disk('summer-flyer').pages[0].items[0].text === 'Hello flyer';

  await page.locator('.card').nth(0).locator('.item').first().hover();
  await page.locator('.card').nth(0).locator('.fs button', { hasText: 'A+' }).click();
  await wait();
  R.aPlusOnDisk = disk('summer-flyer').pages[0].items[0].fontSize === 14;

  await page.locator('.card').nth(0).locator('button', { hasText: '+Image' }).click();
  await page.setInputFiles('#imgfile', writePng(srv.cwd));
  await wait(1200);
  const imgItem = disk('summer-flyer').pages[0].items.find((i) => i.type === 'image');
  R.imageItemOnDisk = !!imgItem && fs.existsSync(path.join(dir('summer-flyer'), imgItem.src));

  await page.reload();
  await page.waitForSelector('#list li');
  R.listedAfterReload = (await page.textContent('#list')).includes('Summer Flyer');
  await page.click('#list button');
  await page.waitForSelector('#app:not([hidden])');
  await page.waitForFunction(() => document.querySelector('.item img')?.naturalWidth > 0);
  R.textReopened = (await page.textContent('.item .txt')) === 'Hello flyer';
  R.imageReopened = await page.evaluate(() => document.querySelector('.item img').naturalWidth > 0);

  // Second project with the same title gets a de-duplicated folder
  await page.click('#projects');
  await page.waitForSelector('#start:not([hidden])');
  await page.click('#new');
  await page.waitForSelector('#app:not([hidden])');
  R.dedupDir = fs.existsSync(dir('summer-flyer-2'));

  // Traversal and validation must be rejected with 4xx
  fs.mkdirSync(path.join(srv.cwd, 'junk'));
  const bad = {
    encodedSlashDotDot: await raw(PORT, 'GET', '/api/project/..%2F..%2Fetc'),
    dotDot: await raw(PORT, 'GET', '/api/project/../../etc/passwd'),
    dotDotEncoded: await raw(PORT, 'GET', '/api/project/%2e%2e'),
    imageTraversal: await raw(PORT, 'PUT', '/api/project/summer-flyer/images/..%2F..%2Fx.png', { body: 'x', type: 'image/png' }),
    imageBadExt: await raw(PORT, 'PUT', '/api/project/summer-flyer/images/a.exe', { body: 'x', type: 'image/png' }),
    postTextPlain: await raw(PORT, 'POST', '/api/projects', { body: '{"title":"x"}', type: 'text/plain' }),
    projectNoJsonDir: await raw(PORT, 'GET', '/api/project/junk'),
  };
  R.traversalStatus = Object.fromEntries(Object.entries(bad).map(([k, v]) => [k, v.status]));
  R.traversalRejected = Object.values(bad).every((v) => v.status >= 400 && v.status < 500);
  R.noWriteOutside = !fs.existsSync(path.join(path.dirname(srv.cwd), 'x.png'));
  R.listSkipsNonProjects = !JSON.parse((await raw(PORT, 'GET', '/api/projects')).body).some((p) => p.dir === 'junk');

  R.errors = errors.length ? errors : 'none';
  R.serverStderr = srv.stderr().includes('Traceback') ? srv.stderr() : 'no tracebacks';
  console.log(JSON.stringify(R, null, 2));
  const failed = Object.entries(R).filter(([k, v]) => v === false).map(([k]) => k);
  console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL CHECKS PASSED');
  await browser.close();
  srv.stop();
  process.exit(failed.length || errors.length || /Traceback/.test(srv.stderr()) ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(1); });
