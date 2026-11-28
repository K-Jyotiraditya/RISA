// Export the standalone 3-slide strategy deck (deck/) to PDF with headless Edge/Chrome.
// Usage: npm run slides:pdf  [-- <deck url> <out.pdf>]
// With no URL it starts the deck's own Vite server, prints, and shuts it down; the
// command center does not need to be running.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(process.argv[3] ?? join(root, 'deliverables/Strategy-3-slides.pdf'));
const candidates = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];
const browser = candidates.find((p) => existsSync(p));
if (!browser) throw new Error('No Edge/Chrome found; run `npm run deck`, open the page and use Print → Save as PDF instead.');

let server = null;
let url = process.argv[2];
if (!url) {
  const { createServer } = await import('vite');
  server = await createServer({ configFile: join(root, 'deck/vite.config.ts'), logLevel: 'error' });
  await server.listen();
  url = `${server.resolvedUrls.local[0]}?print=1`;
}

try {
  mkdirSync(dirname(out), { recursive: true });
  const started = Date.now();
  execFileSync(
    browser,
    [
      '--headless=new',
      `--user-data-dir=${mkdtempSync(join(tmpdir(), 'slides-pdf-'))}`, // separate profile so a running browser can't swallow the job
      '--disable-gpu',
      '--no-pdf-header-footer',
      '--virtual-time-budget=15000',
      '--run-all-compositor-stages-before-draw',
      `--print-to-pdf=${out}`,
      url,
    ],
    { stdio: 'inherit' },
  );
  // The browser can finish writing after its launcher exits: wait for a fresh file whose size has settled.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let lastSize = -1;
  let done = false;
  for (let i = 0; i < 60 && !done; i++) {
    if (existsSync(out)) {
      const st = statSync(out);
      if (st.mtimeMs >= started - 1000 && st.size > 0 && st.size === lastSize) {
        console.log('wrote', out, `${Math.round(st.size / 1024)} KB`);
        done = true;
        break;
      }
      lastSize = st.mtimeMs >= started - 1000 ? st.size : -1;
    }
    await sleep(500);
  }
  if (!done) throw new Error('The PDF was not written within 30 seconds.');
} finally {
  if (server) await server.close();
}
