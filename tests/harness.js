// Shared helpers: start server.py in a temp projects dir, raw HTTP, headless Chrome.
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright-core');

const SERVER = path.join(__dirname, '..', 'server.py');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const CQW = (25.4 / 72) / 148; // pt -> fraction of A5 page width

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startServer(port) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'drafting-proj-'));
  let stderr = '';
  const proc = spawn('python3', ['-I', SERVER, String(port)], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stderr.on('data', (d) => { stderr += d; });
  for (let i = 0; i < 100; i++) {
    try { await raw(port, 'GET', '/'); break; } catch { await sleep(50); }
  }
  return { cwd, port, url: `http://127.0.0.1:${port}/`, stop: () => proc.kill(), stderr: () => stderr };
}

// Raw request with the path sent exactly as given (no client-side normalisation).
function raw(port, method, reqPath, { body, type } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { Host: `127.0.0.1:${port}` };
    if (body !== undefined) { headers['Content-Type'] = type || 'application/json'; headers['Content-Length'] = Buffer.byteLength(body); }
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

async function launch() {
  return chromium.launch({ executablePath: CHROME, headless: true });
}

function writePng(dir) {
  const p = path.join(dir, 'pixel.png');
  fs.writeFileSync(p, PNG);
  return p;
}

module.exports = { PNG, startServer, raw, launch, writePng, sleep, CQW };
