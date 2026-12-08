// Reading the user's copy of the Question Library PDF, on the phone.
// PDF.js is the copy the Library already ships in ../vendor, so this works
// with no connection.

import { linesFromRuns } from './parse.js';

let pdfjs = null;

async function lib() {
  if (pdfjs) return pdfjs;
  // Older WebKit lacks built-ins PDF.js assumes; install them before it loads.
  await import('../../vendor/polyfills.mjs');
  pdfjs = await import('../../vendor/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../../vendor/pdf.worker.wrapper.mjs', import.meta.url).href;
  return pdfjs;
}

/** Pages of lines, ready for parseLibrary. Throws with a readable message. */
export async function pdfPages(file, onProgress) {
  const pdf = await lib();
  const data = new Uint8Array(await file.arrayBuffer());
  let doc;
  try {
    doc = await pdf.getDocument({ data }).promise;
  } catch (ex) {
    if (/password/i.test(String(ex?.message)) || ex?.name === 'PasswordException') {
      throw new Error('This PDF is password protected. Open it once, save an unprotected copy, and load that.');
    }
    throw new Error(`Could not read this PDF: ${ex?.message || ex}`);
  }
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    pages.push(linesFromRuns(content.items));
    page.cleanup();
    onProgress?.(n, doc.numPages);
  }
  await (doc.destroy ? doc.destroy() : doc.cleanup?.());
  const chars = pages.reduce((s, p) => s + p.reduce((t, l) => t + l.text.length, 0), 0);
  if (chars < 50) throw new Error('This PDF has no text to read: it is probably a scan. Load the PDF as published by OCIMF instead.');
  return pages;
}
