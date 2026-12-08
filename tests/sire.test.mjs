// SIRE 2.0 app: the parser on its own, then the app end to end in Chromium.
//
// The sample below is invented. It is laid out the way the Question Library
// is -- numbered questions, then headings such as Short Question and Expected
// Evidence -- but none of its words are OCIMF's: the real questions are never
// kept in this repository.

import { chromium, devices } from 'playwright';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseLibrary, pagesFromText, linesOf, linesFromRuns, stripFurniture } from '../sire/js/parse.js';
import { PDFDocument } from '../vendor/pdf-lib.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 8093;
const BASE = `http://localhost:${PORT}/sire/`;

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

const SAMPLE = `Table of Contents
2.1.1. Sample record question ................ 12
8.1.1. Sample valve question ................. 40
Chapter 2. Sample Documents
2.1 Sample Topic
2.1.1. Was the sample record kept up to date
and signed by the responsible officer?
Short Question
Sample record kept and signed.
Vessel Types
Oil, Chemical, LPG, LNG
ROVIQ Sequence
Documentation
Publications
Sample Guide, Third Edition.
Objective
To confirm the sample record is in order.
Expected Evidence
• The sample record for the last
twelve months.
• The signed sample-
log.
Potential Grounds for a Negative Observation
• The record was not kept.
• The record was not signed.
2.1.2. Was the second sample in place?
Short Question
Second sample in place.
Vessel Types
Oil, Chemical
Expected Evidence
• The second sample.
Chapter 8. Sample Cargo
8.1.1. Does the sample valve work?
Short Question: Sample valve works.
Vessel Types
LPG, LNG
Suggested Inspector Actions
1. Ask to see the sample valve.
2. Watch it operate.
Expected Evidence
Publications about valves kept in the office.`;

// ── parser ──────────────────────────────────────────────────────────────────
console.log('parser');
{
  const r = parseLibrary(pagesFromText(SAMPLE));
  const refs = r.questions.map((q) => q.ref);
  check('finds each question once, not the contents entries', refs.join() === '2.1.1,2.1.2,8.1.1', refs.join());
  const q = r.questions[0];
  check('joins a question that wraps', q.question === 'Was the sample record kept up to date and signed by the responsible officer?', q.question);
  check('title is the short question', q.title === 'Sample record kept and signed.');
  check('chapter and topic titles', q.chapterTitle === 'Sample Documents' && q.sectionTitle === '2.1 Sample Topic', `${q.chapterTitle} / ${q.sectionTitle}`);
  const ev = q.sections.find((s) => s.key === 'evidence');
  check('bullets become lines, wrapped text joined', ev.items.length === 2 && ev.items[0] === 'The sample record for the last twelve months.', JSON.stringify(ev.items));
  check('a word broken at a line end is joined', ev.items[1] === 'The signed sample-log.', ev.items[1]);
  check('negative observation grounds kept', q.sections.find((s) => s.key === 'negative').items.length === 2);
  const v = r.questions[2];
  check('part 2 from chapter 8', v.part === 2 && v.chapterTitle === 'Sample Cargo');
  check('topic does not carry into the next chapter', v.sectionTitle === '', v.sectionTitle);
  check('heading with a colon on one line', v.title === 'Sample valve works.', v.title);
  check('numbered lines are separate', v.sections.find((s) => s.key === 'actions').items.length === 2);
  check('a sentence starting "Publications" stays text',
    v.sections.find((s) => s.key === 'evidence')?.items[0] === 'Publications about valves kept in the office.' && !v.sections.some((s) => s.key === 'publications'));
  const lines = linesOf(q);
  check('every line has its own key', new Set(lines.map((l) => l.key)).size === lines.length && lines.length === 10, String(lines.length));
  const again = linesOf(parseLibrary(pagesFromText(SAMPLE)).questions[0]);
  check('keys are stable across reads', again.map((l) => l.key).join() === lines.map((l) => l.key).join());

  const runs = linesFromRuns([
    { str: 'Expected', transform: [1, 0, 0, 10, 50, 700], width: 40, height: 10 },
    { str: 'Evidence', transform: [1, 0, 0, 10, 95, 700], width: 40, height: 10 },
    { str: 'First line', transform: [1, 0, 0, 10, 50, 688], width: 40, height: 10 },
    { str: 'After a gap', transform: [1, 0, 0, 10, 50, 650], width: 40, height: 10 }
  ]);
  check('PDF runs on one baseline make one line', runs[0].text === 'Expected Evidence' && runs.length === 3, JSON.stringify(runs));
  check('a wide gap is marked', runs[2].gap === true && runs[1].gap === false);

  const pages = Array.from({ length: 6 }, (_, i) => [{ text: 'OCIMF SIRE 2.0 Question Library' }, ...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((w) => ({ text: `Body ${w} on page ${'pqrstu'[i]}` })), { text: `Page ${i + 1}` }]);
  const stripped = stripFurniture(pages);
  check('running header and page numbers dropped', stripped.every((p) => p.length === 7 && p.every((l) => l.text.startsWith('Body'))), JSON.stringify(stripped[0]));
}

// ── app ─────────────────────────────────────────────────────────────────────
console.log('app');

async function makePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont('Helvetica');
  const lines = SAMPLE.replace(/•/g, '-').split('\n');
  let page = null;
  let y = 0;
  lines.forEach((line) => {
    if (!page || y < 60) { page = doc.addPage([595, 842]); y = 790; }
    page.drawText(line, { x: 50, y, size: 10, font });
    y -= 14;
  });
  const file = path.join(os.tmpdir(), `sire-sample-${process.pid}.pdf`);
  fs.writeFileSync(file, await doc.save());
  return file;
}

const server = spawn('python3', ['-m', 'http.server', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(BASE);
  await page.waitForSelector('#app:not([hidden])');
  check('starts empty, asking for the Question Library', await page.getByText('Load the Question Library').first().isVisible());

  // Load by PDF.
  const pdf = await makePdf();
  await page.click('text=Load the Question Library >> nth=-1');
  await page.setInputFiles('#pdfPicker', pdf);
  await page.waitForSelector('.okbox', { timeout: 20000 });
  check('PDF read on the page', /3 questions found/.test(await page.textContent('.okbox')), await page.textContent('.okbox'));
  await page.click('text=/Save 3 questions/');
  await page.waitForSelector('.card');
  check('home shows both parts', (await page.textContent('#body')).includes('Part 1') && (await page.textContent('#body')).includes('Part 2'));

  // Tick a line and write a note.
  await page.goto(`${BASE}#/q/2.1.1`);
  await page.waitForSelector('.line');
  const ev = page.locator('.sec-evidence .line').first();
  await ev.locator('input[type=checkbox]').check();
  await ev.locator('.pen').click();
  await ev.locator('textarea').fill('Record in the ship office, signed by the C/O.');
  await page.locator('.qbar input[type=checkbox]').check();
  await page.waitForTimeout(600);

  await page.reload();
  await page.waitForSelector('.line');
  const ev2 = page.locator('.sec-evidence .line').first();
  check('tick kept after reload', await ev2.locator('input[type=checkbox]').isChecked());
  check('note kept after reload', (await ev2.locator('textarea').inputValue()) === 'Record in the ship office, signed by the C/O.');
  check('ready kept after reload', await page.locator('.qbar input[type=checkbox]').isChecked());
  check('progress counted', /1\/10 ticked/.test(await page.textContent('.qbar')), await page.textContent('.qbar'));

  // A newer edition rewords a line: the note moves to "earlier edition".
  await page.goto(`${BASE}#/load`);
  await page.click('text=Paste text instead');
  await page.fill('.paste', SAMPLE.replace('for the last\ntwelve months.', 'for the last\nsix months.'));
  await page.click('text=Read the text');
  await page.click('text=/Save 3 questions/');
  await page.waitForSelector('.card');
  await page.goto(`${BASE}#/q/2.1.1`);
  await page.waitForSelector('.line');
  check('reworded line keeps its note under an earlier edition', (await page.textContent('.sec-orphan')).includes('Record in the ship office'));
  check('unchanged lines keep their ticks', await page.locator('.qbar input[type=checkbox]').isChecked());

  // Vessel type filter.
  await page.goto(`${BASE}#/settings`);
  await page.selectOption('.form select', 'LPG');
  await page.goto(`${BASE}#/part/1`);
  await page.waitForSelector('.qrow');
  const rows = await page.locator('.qrow .q-ref').allTextContents();
  check('vessel type hides questions not for it', rows.join() === '2.1.1', rows.join());

  // Search finds notes too.
  await page.fill('#search', 'ship office');
  await page.waitForTimeout(400);
  check('search finds a note', (await page.locator('.qrow .q-ref').allTextContents()).join() === '2.1.1');
  await page.fill('#search', '');

  // An inspection.
  await page.goto(`${BASE}#/inspections`);
  await page.click('text=+ New inspection');
  await page.waitForSelector('.addrow');
  await page.fill('.form input[type=text] >> nth=1', 'Fujairah');
  await page.fill('.addrow input', '8.1.1');
  await page.click('.addrow button');
  await page.waitForSelector('.irow');
  await page.selectOption('.irow-sel select >> nth=0', 'Negative observation');
  await page.selectOption('.irow-sel select >> nth=1', 'Hardware');
  await page.locator('.irow textarea').first().fill('Sample valve seized.');
  await page.waitForTimeout(600);
  await page.reload();
  await page.waitForSelector('.irow');
  check('inspection kept', (await page.locator('.irow-sel select >> nth=1').inputValue()) === 'Hardware'
    && /1<\/strong> negative|1 negative/.test(await page.textContent('.summary')), await page.textContent('.summary'));

  // Offline: the shell comes from the service worker.
  await page.goto(BASE);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector('#app:not([hidden])');
  check('opens with no connection', await page.locator('.card').first().isVisible());
  await ctx.setOffline(false);

  check('no page errors', errors.length === 0, errors.join('; '));
  if (process.argv.includes('--shots')) {
    fs.mkdirSync(path.join(ROOT, 'tests/screens'), { recursive: true });
    for (const [name, hash] of [['home', '#/'], ['part', '#/part/1'], ['question', '#/q/2.1.1'], ['inspections', '#/inspections']]) {
      await page.goto(BASE + hash);
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(ROOT, `tests/screens/sire-${name}.png`) });
    }
  }
  fs.rmSync(pdf, { force: true });
} finally {
  await browser.close();
  server.kill();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
