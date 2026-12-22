// Zoom keeps the view's centre: the page at the centre of the visible area (below the sticky header, the
// viewport's horizontal centre) stays the same page, at the same place on it, through every + and − step,
// across the 2-column / 1-column switch, after 6 in and 6 out (no drift), at the top and at the last page.
// Edit and Preview, widths 1400 and 700. Real server.py in a temp dir, real Chrome. Run: node zoomcentre.js
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, sleep } = require('./harness');

const PORT = 8795;
const N = 30;
const TOL = 0.15; // of the card height (vertical), and of the card width in one column (horizontal)

let counter = 0;
const pagesFor = (n) => Array.from({ length: n }, (_, i) => ({ id: 'z' + (i + 1), title: 'P' + (i + 1), items: [] }));

// Reads the centre of the visible area and the card at it, the same way for both views. A point in a gap between
// cards takes the nearest card; a tie (within 2px) goes to the earlier card in the page order (left in a row).
const PROBE = () => {
  const grid = document.querySelector('#grid');
  const line = document.querySelector('header').offsetHeight;
  const vx = document.documentElement.clientWidth / 2;
  const vy = (line + document.documentElement.clientHeight) / 2;
  const preview = grid.classList.contains('preview');
  const els = [...grid.querySelectorAll(preview ? '.leaf[data-id]' : '.card')];
  const titleOf = (el) => (preview ? el.querySelector('.ptitle').textContent : el.querySelector('.pagehead input').value);
  const numOf = (el) => Number(el.querySelector('.pnum').textContent);
  let best = null;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    const dx = vx < r.left ? r.left - vx : vx > r.right ? vx - r.right : 0;
    const dy = vy < r.top ? r.top - vy : vy > r.bottom ? vy - r.bottom : 0;
    const d = Math.hypot(dx, dy);
    if (!best || d < best.d - 2) best = { d, el, r };
  }
  const spread = grid.querySelector('.spread');
  const two = preview ? !!spread && spread.children.length === 2 : grid.classList.contains('two');
  // Topmost row below the header: its LHS page number (row 1 is page 1 alone).
  const top = els.find((el) => el.getBoundingClientRect().bottom > line);
  const topN = top ? numOf(top) : 1;
  const lhs = !two ? topN : topN === 1 ? 1 : topN % 2 === 1 ? topN - 1 : topN;
  return {
    title: titleOf(best.el), n: numOf(best.el), two, lhs: String(lhs),
    cx: (best.r.left + best.r.right) / 2, cy: (best.r.top + best.r.bottom) / 2,
    w: best.r.width, h: best.r.height, vx, vy, scrollY: window.scrollY, scrollX: window.scrollX,
    input: document.querySelector('#goto').value,
  };
};

// Puts the card (or leaf) of the page with this title so its centre is at the visible centre.
const CENTRE_ON = (title) => {
  const preview = document.querySelector('#grid').classList.contains('preview');
  const el = preview
    ? [...document.querySelectorAll('#grid .leaf[data-id]')].find((l) => l.querySelector('.ptitle').textContent === title)
    : [...document.querySelectorAll('#grid .card')].find((c) => c.querySelector('.pagehead input').value === title);
  const r = el.getBoundingClientRect();
  const line = document.querySelector('header').offsetHeight;
  const vy = (line + document.documentElement.clientHeight) / 2;
  window.scrollBy(0, r.top + r.height / 2 - vy);
};

(async () => {
  const srv = await startServer(PORT);
  const browser = await launch();
  const errors = [];
  const R = {};
  const detail = {};
  let code = 2;
  try {
    const newPage = async (width) => {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
      page.on('console', (m) => { if (m.type() === 'error' && !/404|409/.test(m.text())) errors.push('console: ' + m.text()); });
      page.on('dialog', (d) => d.accept());
      return { ctx, page };
    };
    const makeProject = async () => {
      const res = await raw(PORT, 'POST', '/api/projects', { body: JSON.stringify({ title: 'Centre ' + (++counter) }) });
      if (res.status !== 201) throw new Error('create failed: ' + res.status);
      const dir = JSON.parse(res.body).dir;
      fs.writeFileSync(path.join(srv.cwd, dir, 'project.json'), JSON.stringify({ title: dir, version: 1, pages: pagesFor(N) }, null, 2));
      return dir;
    };
    const openDir = async (page, dir) => {
      await page.goto(srv.url);
      await page.locator('#list li', { hasText: dir }).locator('button').click();
      await page.waitForSelector('#grid .card');
      await sleep(400); // the first poll must not rewrite the file
    };
    const setPreview = async (page, on) => {
      const isPreview = await page.evaluate(() => document.querySelector('#grid').classList.contains('preview'));
      if (isPreview !== on) {
        await page.click('#preview');
        await page.waitForSelector(on ? '#grid .leaf[data-id]' : '#grid .card');
      }
    };

    // Checks one state: the page at the centre, its centre within TOL of the visible centre, the indicator.
    const expectCentre = async (page, label, title, { horizontal = true } = {}) => {
      const s = await page.evaluate(PROBE);
      const vertical = Math.abs(s.cy - s.vy) <= TOL * s.h;
      const side = !horizontal || s.two || Math.abs(s.cx - s.vx) <= TOL * s.w;
      const ok = s.title === title && vertical && side && s.input === s.lhs;
      R[label] = ok;
      if (!ok) detail[label] = s;
      return s;
    };
    const click = (page, dir) => page.click(dir > 0 ? '#zoomIn' : '#zoomOut');

    for (const width of [1400, 700]) {
      for (const preview of [false, true]) {
        const tag = `${width}-${preview ? 'preview' : 'edit'}`;
        const { ctx, page } = await newPage(width);
        const dir = await makeProject();
        await openDir(page, dir);
        await setPreview(page, preview);
        await page.evaluate(CENTRE_ON, 'P12');
        await sleep(50);
        const start = await page.evaluate(() => window.scrollY);

        // Middle: 3 in, 3 out (crosses to one column at 700), each step.
        for (let k = 1; k <= 3; k++) { await click(page, 1); await expectCentre(page, `${tag}-mid-in${k}`, 'P12'); }
        for (let k = 1; k <= 3; k++) { await click(page, -1); await expectCentre(page, `${tag}-mid-out${k}`, 'P12'); }

        // 6 in, 6 out: no drift, back at the start place.
        for (let k = 1; k <= 6; k++) { await click(page, 1); await expectCentre(page, `${tag}-six-in${k}`, 'P12'); }
        for (let k = 1; k <= 6; k++) { await click(page, -1); await expectCentre(page, `${tag}-six-out${k}`, 'P12'); }
        const back = await page.evaluate(() => window.scrollY);
        R[`${tag}-noDrift`] = Math.abs(back - start) <= 3;
        if (!R[`${tag}-noDrift`]) detail[`${tag}-noDrift`] = { start, back };

        // Up to the limit (1400 goes one column at step 10) and back down, each step.
        for (let k = 1; k <= 10; k++) { await click(page, 1); await expectCentre(page, `${tag}-max-in${k}`, 'P12'); }
        R[`${tag}-reachedLimit`] = await page.$eval('#zoomIn', (b) => b.disabled);
        for (let k = 1; k <= 10; k++) { await click(page, -1); await expectCentre(page, `${tag}-max-out${k}`, 'P12'); }
        await ctx.close();
      }
    }

    // Top of the document and last page, edit and preview, at 1400 and 700.
    for (const width of [1400, 700]) {
      for (const preview of [false, true]) {
        const tag = `${width}-${preview ? 'preview' : 'edit'}`;
        // Top: scroll 0 (clamped scroll is fine: zoom out may not be able to put the point at the centre).
        {
          const { ctx, page } = await newPage(width);
          const dir = await makeProject();
          await openDir(page, dir);
          await setPreview(page, preview);
          await page.evaluate(() => window.scrollTo(0, 0));
          await sleep(50);
          const s0 = await page.evaluate(PROBE);
          for (let k = 1; k <= 3; k++) {
            await click(page, 1);
            const s = await page.evaluate(PROBE);
            R[`${tag}-top-in${k}`] = s.title === s0.title && s.scrollY > 0;
          }
          for (let k = 1; k <= 3; k++) {
            await click(page, -1);
            const s = await page.evaluate(PROBE);
            // A clamped scroll at the top is the only allowed departure: the view must stay at the top.
            R[`${tag}-top-out${k}`] = s.title === s0.title || s.scrollY === 0;
          }
          R[`${tag}-topBackAtZero`] = (await page.evaluate(() => window.scrollY)) === 0;
          await ctx.close();
        }
        // Last page: goto 30 (room below), centre it, then zoom in and out.
        {
          const { ctx, page } = await newPage(width);
          const dir = await makeProject();
          await openDir(page, dir);
          await setPreview(page, preview);
          await page.fill('#goto', String(N));
          await page.press('#goto', 'Enter');
          await sleep(60);
          await page.evaluate(CENTRE_ON, 'P30');
          await sleep(50);
          for (let k = 1; k <= 3; k++) { await click(page, 1); await expectCentre(page, `${tag}-last-in${k}`, 'P30'); }
          for (let k = 1; k <= 3; k++) { await click(page, -1); await expectCentre(page, `${tag}-last-out${k}`, 'P30'); }
          await ctx.close();
        }
      }
    }

    // A stored zoom does not scroll on load: the view opens at the top with the zoom applied.
    {
      const { ctx, page } = await newPage(1400);
      const dir = await makeProject();
      await page.goto(srv.url);
      await page.evaluate(() => localStorage.setItem('drafting.zoomStep', '4'));
      await openDir(page, dir);
      R.storedZoomNoScroll = (await page.evaluate(() => window.scrollY)) === 0
        && Math.abs((await page.$eval('#grid .page', (e) => e.getBoundingClientRect().width)) - 242 * 1.25 ** 2) <= 1;
      await ctx.close();
    }

    R.pageErrors = errors.length ? errors : 'none';
    R.serverStderr = srv.stderr().includes('Traceback') ? 'TRACEBACK' : 'no tracebacks';
    console.log(JSON.stringify(R, null, 2));
    if (Object.keys(detail).length) console.log('Details: ' + JSON.stringify(detail, null, 2));
    const failed = Object.entries(R).filter(([, v]) => v === false).map(([k]) => k);
    if (R.pageErrors !== 'none' || R.serverStderr !== 'no tracebacks') failed.push('errors');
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
