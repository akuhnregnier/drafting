// Base folder e2e: the UI and API show the folder the server was started in. Run: node base.js
const fs = require('fs');
const { startServer, raw, launch } = require('./harness');

const PORT = 8769;

(async () => {
  const srv = await startServer(PORT);
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push('console: ' + m.text()); });

  const R = {};
  // Start dir as the server sees it (macOS tmpdir is a symlink, server resolves it).
  const startDir = fs.realpathSync(srv.cwd);

  const api = await raw(PORT, 'GET', '/api/base');
  R.apiStatus200 = api.status === 200;
  R.apiPathIsStartDir = R.apiStatus200 && JSON.parse(api.body).path === startDir;

  await page.goto(srv.url);
  await page.waitForSelector('#list', { state: 'attached' });
  await page.waitForFunction(() => document.querySelector('#base').textContent !== '');
  const shown = await page.textContent('#base');
  R.displayedPathIsStartDir = shown === 'Projects folder: ' + startDir;

  // Still shown once a project is open.
  page.on('dialog', (d) => d.accept('Base Check'));
  await page.click('#new');
  await page.waitForSelector('#app:not([hidden])');
  R.displayedInProject = (await page.textContent('#base')) === 'Projects folder: ' + startDir;

  R.pageErrors = errors.length ? errors : 'none';
  console.log(JSON.stringify(R, null, 2));
  const failed = Object.entries(R).filter(([k, v]) => v === false).map(([k]) => k);
  console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL CHECKS PASSED');
  await browser.close();
  srv.stop();
  process.exit(failed.length || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
