// Export the 3-slide strategy deck to PDF with headless Edge/Chrome.
// Usage: start the app (npm run dev), then: node scripts/export_slides_pdf.mjs [url] [out]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dirname, resolve } from 'node:path';

const url = process.argv[2] ?? 'http://localhost:5173/#/strategy?print=1';
const out = resolve(process.argv[3] ?? 'deliverables/Strategy-3-slides.pdf');
const candidates = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];
const browser = candidates.find((p) => existsSync(p));
if (!browser) throw new Error('No Edge/Chrome found; open the Strategy view and use Print → Save as PDF instead.');
mkdirSync(dirname(out), { recursive: true });
execFileSync(browser, [
  '--headless=new',
  `--user-data-dir=${mkdtempSync(join(tmpdir(), 'slides-pdf-'))}`, // separate profile so a running browser can't swallow the job
  '--disable-gpu',
  '--no-pdf-header-footer',
  '--virtual-time-budget=15000',
  '--run-all-compositor-stages-before-draw',
  `--print-to-pdf=${out}`,
  url,
], { stdio: 'inherit' });
if (!existsSync(out)) throw new Error('PDF was not written');
console.log('wrote', out);
