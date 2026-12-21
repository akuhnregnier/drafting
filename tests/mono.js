// Monochrome UI: every visible colour outside the user's page images is greyscale (r==g==b), in edit and
// preview, with a selected page and item, a visible page-count warning, focus on a button and a text box,
// and an error state. The page-count warning (#warnPages) is the one exception: it must stay red.
// No emoji in the UI text. Run: node mono.js
const fs = require('fs');
const path = require('path');
const { startServer, raw, launch, sleep, writePng } = require('./harness');

const PORT = 8777;
const EMOJI = /\p{Extended_Pictographic}/u;

// Two pages: the warning shows (2 % 4 != 0). Page 1 has a text box and an image.
const fixture = {
  title: 'Mono',
  version: 1,
  pages: [
    {
      id: 'm1',
      title: 'Front',
      items: [
        { id: 'mt', type: 'text', text: 'Hello', fontSize: 12, x: 8, y: 8, w: 84, h: 14 },
        { id: 'mi', type: 'image', src: 'images/pixel.png', x: 10, y: 30, w: 50, h: 30 },
      ],
    },
    { id: 'm2', title: 'Back', items: [] },
  ],
};

// Runs in the page. Collects the colour properties of every visible element except the page images and the exempt selector.
// Returns the number of non-transparent colours checked and the ones that are not greyscale.
function collectColours(exempt) {
  const props = ['color', 'background-color', 'border-top-color', 'border-right-color', 'border-bottom-color',
    'border-left-color', 'outline-color', 'fill', 'stroke'];
  const bad = [];
  let checked = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (el.tagName === 'IMG' || el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue;
    if (el.closest(exempt)) continue; // the red page-count warning
    if (el.getClientRects().length === 0) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden') continue;
    for (const p of props) {
      const v = cs.getPropertyValue(p);
      if (!v || v === 'none') continue;
      const m = v.match(/rgba?\(([^)]*)\)/);
      if (!m) { bad.push(`${el.tagName} ${p} unparsed: ${v}`); continue; }
      const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      const [r, g, b] = parts;
      const a = parts.length > 3 ? parts[3] : 1;
      if (a === 0) continue; // fully transparent: no colour is seen
      checked++;
      if (!(r === g && g === b)) bad.push(`${el.tagName}.${el.getAttribute('class') || ''} ${p} ${v}`);
    }
  }
  return { checked, bad };
}

// Runs in the page. Text of the UI chrome (outside page content) plus input values and title/aria labels.
function uiText() {
  const out = [];
  const visible = (el) => el.getClientRects().length > 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const parent = n.parentElement;
    if (!parent || parent.closest('.page, script, style') || !visible(parent)) continue;
    out.push(n.textContent);
  }
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('.page') || !visible(el)) continue;
    if (el.matches('input, textarea')) out.push(el.value);
    for (const a of ['title', 'aria-label']) if (el.getAttribute(a)) out.push(el.getAttribute(a));
  }
  return out.join('\n');
}

(async () => {
  const srv = await startServer(PORT);
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404|409|500/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('dialog', (d) => d.accept());

  const R = {};
  const colours = async (label, exempt = '#warnPages') => {
    const res = await page.evaluate(collectColours, exempt);
    R[label + 'Greyscale'] = res.bad.length === 0 && res.checked > 50;
    if (res.bad.length) R[label + 'Offenders'] = res.bad.slice(0, 10);
  };
  const noEmoji = async (label) => {
    R[label + 'NoEmoji'] = !EMOJI.test(await page.evaluate(uiText));
  };
  const focusVisible = (sel) => page.locator(sel).evaluate((el) => el.matches(':focus-visible'));

  // Project fixture, created through the API and its files replaced before the page opens it.
  const created = await raw(PORT, 'POST', '/api/projects', { body: JSON.stringify({ title: 'Mono' }) });
  const dir = JSON.parse(created.body).dir;
  const d = path.join(srv.cwd, dir);
  fs.mkdirSync(path.join(d, 'images'), { recursive: true });
  writePng(path.join(d, 'images'));
  fs.writeFileSync(path.join(d, 'project.json'), JSON.stringify(fixture, null, 2));
  await page.goto(srv.url);
  await page.locator('#list li', { hasText: dir }).locator('button').click();
  await page.waitForSelector('.card');

  // ---- Edit: selected page and item, warning visible ----
  await page.locator('.card').nth(0).locator('.item .grip').first().click();
  R.editPageSelected = (await page.locator('.card.sel').count()) === 1;
  R.editItemSelected = (await page.locator('.item.sel').count()) === 1;
  R.editWarningShown = await page.locator('#warnPages').isVisible();
  R.editWarningRed = await page.$eval('#warnPages', (w) => {
    const [r, g, b] = getComputedStyle(w).color.match(/\d+/g).map(Number);
    return r >= 150 && g < 60 && b < 60;
  });
  R.editHandIcon = (await page.locator('.card .handle svg[aria-label="Drag to reorder"]').count()) === 2;
  R.editTrashIcon = (await page.locator('.card button[aria-label="Delete page"] svg').count()) === 2;
  await colours('editSelected');
  await noEmoji('editSelected');

  // Focus on a button (keyboard-style focus, so the focus ring is the visible kind).
  await page.keyboard.press('Shift'); // a key press makes the next programmatic focus keyboard-style
  await page.locator('#zoomIn').focus();
  R.editButtonFocusVisible = await focusVisible('#zoomIn');
  const ring = await page.$eval('#zoomIn', (b) => {
    const cs = getComputedStyle(b);
    return cs.outlineStyle !== 'none' && cs.outlineWidth !== '0px';
  });
  R.editButtonRingShown = ring;
  await colours('editButtonFocus');

  // Focus on a text box: clicking it also selects its item and page.
  await page.locator('.item .txt').first().click();
  R.editTextBoxFocused = await page.evaluate(() => document.activeElement.classList.contains('txt'));
  R.editTextBoxRing = await page.$eval('.item .txt', (t) => getComputedStyle(t).outlineStyle === 'solid');
  await colours('editTextFocus');
  await noEmoji('editTextFocus');

  // ---- Error state: the next save fails with a server error, shown inverted in the header ----
  await page.route('**/api/project/**', (route) => (route.request().method() === 'PUT'
    ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'disk full' }) })
    : route.continue()));
  await page.locator('#title').fill('Mono 2');
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('Save failed'), null, { timeout: 4000 }).catch(() => {});
  R.errorShown = (await page.locator('#status').textContent()).includes('Save failed: disk full');
  R.errorInverted = await page.$eval('#status', (s) => s.classList.contains('bad') && getComputedStyle(s).backgroundColor === 'rgb(0, 0, 0)');
  await colours('editError');
  await noEmoji('editError');
  await page.unroute('**/api/project/**');

  // ---- Preview: same checks, selection still held in the model, warning still visible ----
  await page.locator('#preview').click();
  R.previewWarningShown = await page.locator('#warnPages').isVisible();
  R.previewWarningRed = await page.$eval('#warnPages', (w) => {
    const [r, g, b] = getComputedStyle(w).color.match(/\d+/g).map(Number);
    return r >= 150 && g < 60 && b < 60;
  });
  await colours('previewState');
  await noEmoji('previewState');
  await page.keyboard.press('Shift');
  await page.locator('#preview').focus();
  R.previewButtonFocusVisible = await focusVisible('#preview');
  await colours('previewButtonFocus');
  await page.locator('#title').focus(); // read-only title box in preview: a text box with focus
  R.previewTextFocused = await page.evaluate(() => document.activeElement.id === 'title');
  await colours('previewTextFocus');

  R.pageErrors = errors.length ? errors : 'none';
  R.serverStderr = srv.stderr().includes('Traceback') ? 'TRACEBACK' : 'no tracebacks';
  console.log(JSON.stringify(R, null, 2));
  const failed = Object.entries(R).filter(([, v]) => v === false).map(([k]) => k);
  console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL CHECKS PASSED');
  await browser.close();
  srv.stop();
  process.exit(failed.length || errors.length || R.serverStderr !== 'no tracebacks' ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
