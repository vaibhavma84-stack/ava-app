// Reading the SIRE 2.0 Question Library into questions and checklist lines.
//
// The questions are OCIMF's and are not shipped with the app. They come off
// the copy the user loads, a PDF or pasted text, and are kept word for word:
// nothing is rewritten, only cut into lines so each can be ticked and noted.
//
// The input is a list of pages, each a list of lines:
//   { text, gap, first }
// gap   -- a blank space above the line wider than the usual line spacing
// first -- the text of the first run on the line, when it came from a PDF, so
//          a heading set in its own run can be told from a sentence that
//          merely begins with the same word.
//
// Everything here is plain functions on plain data, so it runs under Node for
// the tests as well as on the phone.

// The parts of a question, in the order the Question Library sets them out.
// A heading is recognised only at the start of a line, and only once in a
// question: a second "Publications" is text.
export const SECTIONS = [
  { key: 'short', label: 'Short Question', re: /^short question\b/i, single: true },
  { key: 'vessel', label: 'Vessel Types', re: /^vessel types?\b/i, single: true },
  { key: 'roviq', label: 'ROVIQ Sequence', re: /^roviq (sequence|section)s?\b/i, single: true },
  { key: 'publications', label: 'Publications', re: /^publications\b/i },
  { key: 'objective', label: 'Objective', re: /^objectives?\b/i },
  { key: 'guidance', label: 'Industry Guidance', re: /^industry guidance\b/i },
  { key: 'tmsa', label: 'TMSA KPI', re: /^tmsa\b(\s+kpis?\b)?/i },
  { key: 'iir', label: 'Inspection Guidance', re: /^(iir|inspection|inspector) guidance\b/i },
  { key: 'actions', label: 'Suggested Inspector Actions', re: /^suggested inspector actions?\b/i },
  { key: 'evidence', label: 'Expected Evidence', re: /^expected evidence\b/i },
  { key: 'negative', label: 'Potential Grounds for a Negative Observation', re: /^potential grounds? for (an? )?negative observations?\b/i }
];

export const SECTION_BY_KEY = Object.fromEntries(SECTIONS.map((s) => [s.key, s]));

// The chapters of the two parts. Part 1 is the vessel's documentation, crew and
// safety; Part 2 is cargo, mooring, machinery and the rest.
export function partOf(chapter) {
  const n = Number(chapter);
  if (n >= 8) return 2;
  return 1;
}

const QUESTION = /^(\d{1,2})\.(\d{1,2})\.(\d{1,2})\.?\s+(\S.*)$/;
const SUBHEAD = /^(\d{1,2})\.(\d{1,2})\.?\s+([A-Z].{1,90})$/;
const CHAPTER = /^chapter\s+(\d{1,2})\.?\s*[-–—:.]?\s*(.*)$/i;
const CONTENTS_LINE = /(\.\s?){3,}\s*\d+\s*$|\s{2,}\d+\s*$/;
const BULLET = /^([•▪●◦■□‣⁃∙·*]|[-–](?=\s)|o(?=\s+[A-Z]))\s*/;
const NUMBERED = /^(\(?[a-z0-9]{1,3}[.)])\s+\S/i;
const PAGE_ONLY = /^(page\s+)?\d+(\s+of\s+\d+)?$/i;

const clean = (s) => String(s || '').replace(/­/g, '').replace(/[ \t ]+/g, ' ').trim();
const shape = (s) => clean(s).toLowerCase().replace(/\d+/g, '#');

/**
 * Lines that repeat at the top or bottom of most pages: the running header,
 * the copyright line, the page number. They are layout, not the question.
 */
export function stripFurniture(pages) {
  if (pages.length < 5) return pages.map((p) => p.filter((l) => !PAGE_ONLY.test(clean(l.text))));
  const seen = new Map();
  for (const page of pages) {
    const edge = new Set([...page.slice(0, 3), ...page.slice(-3)].map((l) => shape(l.text)));
    for (const s of edge) seen.set(s, (seen.get(s) || 0) + 1);
  }
  const limit = Math.max(3, pages.length * 0.4);
  return pages.map((page) => page.filter((l, i) => {
    const t = clean(l.text);
    if (!t) return false;
    const atEdge = i < 3 || i >= page.length - 3;
    if (atEdge && PAGE_ONLY.test(t)) return false;
    return !(atEdge && seen.get(shape(t)) >= limit);
  }));
}

function headingOf(line, used) {
  const text = clean(line.text);
  for (const s of SECTIONS) {
    if (used.has(s.key)) continue;
    const m = text.match(s.re);
    if (!m) continue;
    let rest = text.slice(m[0].length);
    const colon = /^\s*:/.test(rest);
    rest = rest.replace(/^\s*:?\s*/, '');
    // A heading alone on its line, or with a colon, or set in a run of its own
    // (the label column of a table). Otherwise it is a sentence that starts
    // with the same word, and stays text.
    const ownRun = line.first && clean(line.first).replace(/:$/, '').length <= m[0].length + 1;
    if (!rest || colon || ownRun) return { section: s, rest };
  }
  return null;
}

/** Join wrapped lines into the items of one section. */
function itemsOf(lines, single) {
  if (single) {
    const t = joinAll(lines.map((l) => l.text));
    return t ? [t] : [];
  }
  const items = [];
  let cur = null;
  const flush = () => { if (cur && clean(cur)) items.push(clean(cur)); cur = null; };
  for (const line of lines) {
    let t = clean(line.text);
    if (!t) { flush(); continue; }
    const bullet = BULLET.test(t);
    if (bullet) t = t.replace(BULLET, '');
    const startsNew = cur === null || bullet || line.gap || NUMBERED.test(t)
      || (line.pageStart && /[.:;?]$/.test(cur) && /^[A-Z(]/.test(t));
    if (startsNew) { flush(); cur = t; } else cur = joinTwo(cur, t);
  }
  flush();
  return items;
}

function joinTwo(a, b) {
  // A word broken at the end of a line: "ship-" + "to-ship".
  if (/[A-Za-z]-$/.test(a) && /^[a-z]/.test(b)) return a + b;
  return `${a} ${b}`;
}

function joinAll(texts) {
  return texts.map(clean).filter(Boolean).reduce((a, b) => (a ? joinTwo(a, b) : b), '');
}

/**
 * Pages of lines in, questions out:
 *   { ref, chapter, part, chapterTitle, sectionTitle, question, title,
 *     sections: [{ key, label, items: [text] }] }
 * plus a count of what was skipped, for the import screen to show.
 */
export function parseLibrary(rawPages) {
  const pages = stripFurniture(rawPages);
  const flat = [];
  pages.forEach((page) => page.forEach((line, i) => flat.push({ ...line, pageStart: i === 0 })));

  const found = [];
  const chapterTitles = {};
  let subTitle = '';
  let q = null;
  let sec = null;

  const close = () => {
    if (!q) return;
    found.push(finish(q, chapterTitles));
    q = null; sec = null;
  };

  for (const line of flat) {
    const text = clean(line.text);
    if (!text) continue;

    const ch = text.match(CHAPTER);
    if (ch && text.length < 100 && !CONTENTS_LINE.test(text)) {
      close();
      if (ch[2]) chapterTitles[Number(ch[1])] = clean(ch[2]);
      subTitle = '';
      continue;
    }

    const m = text.match(QUESTION);
    if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) {
      if (CONTENTS_LINE.test(text)) { close(); continue; }
      close();
      q = {
        ref: `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}`,
        chapter: Number(m[1]),
        sectionTitle: subTitle.startsWith(`${Number(m[1])}.${Number(m[2])} `) ? subTitle : '',
        head: [m[4]],
        used: new Set(),
        sections: []
      };
      continue;
    }

    const sub = text.match(SUBHEAD);
    if (sub && Number(sub[1]) <= 12 && !/[.;:,]$/.test(text) && text.split(' ').length <= 14) {
      // "2.1 Policies" between questions names the questions that follow; in
      // the contents it is passed over.
      if (!CONTENTS_LINE.test(text)) {
        close();
        subTitle = `${Number(sub[1])}.${Number(sub[2])} ${clean(sub[3])}`;
      }
      continue;
    }

    if (!q) continue;

    const h = headingOf(line, q.used);
    if (h) {
      q.used.add(h.section.key);
      sec = { key: h.section.key, label: h.section.label, single: !!h.section.single, lines: [] };
      q.sections.push(sec);
      if (h.rest) sec.lines.push({ text: h.rest });
      continue;
    }

    if (sec) sec.lines.push(line);
    else q.head.push(text);
  }
  close();

  // The contents pages name each question too, with next to nothing under
  // it. Where a number turns up twice, the fuller one is the question.
  const byRef = new Map();
  for (const x of found) {
    const had = byRef.get(x.ref);
    if (!had || weight(x) > weight(had)) byRef.set(x.ref, x);
  }
  const questions = [...byRef.values()].filter((x) => x.sections.length > 0);
  questions.sort((a, b) => compareRef(a.ref, b.ref));
  return { questions, skipped: found.length - questions.length };
}

function weight(q) {
  return q.sections.reduce((n, s) => n + s.items.join(' ').length, 0) + q.question.length;
}

function finish(q, chapterTitles) {
  const sections = q.sections
    .map((s) => ({ key: s.key, label: s.label, items: itemsOf(s.lines, s.single) }))
    .filter((s) => s.items.length);
  const question = joinAll(q.head);
  const short = sections.find((s) => s.key === 'short');
  return {
    ref: q.ref,
    chapter: q.chapter,
    part: partOf(q.chapter),
    chapterTitle: chapterTitles[q.chapter] || '',
    sectionTitle: q.sectionTitle || '',
    question,
    title: short ? short.items[0] : question,
    sections
  };
}

export function compareRef(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

/** Pasted text: one line per line, a blank line is a gap, no page breaks. */
export function pagesFromText(text) {
  const lines = [];
  let gap = false;
  for (const raw of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    if (!raw.trim()) { gap = true; continue; }
    lines.push({ text: raw, gap });
    gap = false;
  }
  return [lines];
}

/**
 * Lines from the runs PDF.js gives for one page. Runs on the same baseline are
 * one line; a space is put between two runs only where there is room for one
 * and neither already has it.
 */
export function linesFromRuns(items) {
  const runs = items
    .filter((i) => i && typeof i.str === 'string' && i.transform)
    .map((i) => ({
      str: i.str,
      x: i.transform[4],
      y: i.transform[5],
      w: i.width || 0,
      h: Math.abs(i.height || i.transform[3] || 10)
    }))
    .filter((r) => r.str.length);
  runs.sort((a, b) => (b.y - a.y) || (a.x - b.x));

  const rows = [];
  for (const r of runs) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row.y - r.y) <= Math.max(2, r.h * 0.35)) row.runs.push(r);
    else rows.push({ y: r.y, h: r.h, runs: [r] });
  }

  const spacings = [];
  for (let i = 1; i < rows.length; i++) spacings.push(rows[i - 1].y - rows[i].y);
  const usual = median(spacings.filter((s) => s > 0)) || 12;

  return rows.map((row, i) => {
    row.runs.sort((a, b) => a.x - b.x);
    let text = '';
    let end = null;
    for (const r of row.runs) {
      const room = end !== null && r.x - end > r.h * 0.15;
      if (text && room && !/\s$/.test(text) && !/^\s/.test(r.str)) text += ' ';
      text += r.str;
      end = r.x + r.w;
    }
    const above = i ? rows[i - 1].y - row.y : 0;
    return { text, gap: i > 0 && above > usual * 1.45, first: row.runs[0].str };
  });
}

function median(xs) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
}

/** A short, stable name for a line's text, so a note stays with its line. */
export function lineHash(text) {
  const s = String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/** Every checkable line of a question, with the key its tick and note sit under. */
export function linesOf(q) {
  const out = [{ key: `${q.ref}#question#${lineHash(q.question)}`, section: 'question', text: q.question }];
  for (const s of q.sections) {
    s.items.forEach((text, i) => {
      // Two lines can read the same (a repeated bullet); the second is told
      // apart by its place.
      const base = `${q.ref}#${s.key}#${lineHash(text)}`;
      const dup = s.items.slice(0, i).some((t) => lineHash(t) === lineHash(text));
      out.push({ key: dup ? `${base}~${i}` : base, section: s.key, text });
    });
  }
  return out;
}
