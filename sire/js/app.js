// SIRE 2.0 — the Question Library as a checklist, and a log of inspections.
//
// The questions come off the user's own copy of the Question Library, read on
// the phone and kept word for word. Every line of a question -- the question
// itself, each piece of guidance, each item of expected evidence, each ground
// for a negative observation -- can be ticked and given a note.

import * as db from './db.js';
import { el, $, clear, toast, saveFile, growing, today, fmtDate } from './ui.js';
import { parseLibrary, pagesFromText, linesOf, compareRef, SECTION_BY_KEY } from './parse.js';

export const APP_VERSION = '2026.12.1';

const VESSEL_TYPES = ['Oil', 'Chemical', 'LPG', 'LNG'];
const OUTCOMES = ['No observation', 'Negative observation', 'Positive observation', 'Not asked'];
const CATEGORIES = ['Human', 'Process', 'Hardware'];

const state = {
  questions: [],
  byRef: new Map(),
  lines: new Map(),        // ref -> linesOf(q), worked out once
  marks: new Map(),
  inspections: [],
  settings: { vessel: '' },
  search: '',
  filter: 'all',
  pending: null            // questions read but not yet saved
};

// ── data ────────────────────────────────────────────────────────────────────

async function load() {
  const [questions, marks, inspections, settings] = await Promise.all([
    db.all('questions'), db.all('marks'), db.all('inspections'), db.get('meta', 'settings')
  ]);
  setQuestions(questions);
  state.marks = new Map(marks.map((m) => [m.key, m]));
  state.inspections = inspections.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  state.settings = { vessel: '', ...(settings?.value || {}) };
}

function setQuestions(questions) {
  state.questions = [...questions].sort((a, b) => compareRef(a.ref, b.ref));
  state.byRef = new Map(state.questions.map((q) => [q.ref, q]));
  state.lines = new Map(state.questions.map((q) => [q.ref, linesOf(q)]));
}

async function saveSettings() {
  await db.put('meta', { key: 'settings', value: state.settings });
}

function mark(key) {
  return state.marks.get(key) || { key, done: false, note: '' };
}

const pendingWrites = new Map();
function setMark(key, ref, text, change, { now = false } = {}) {
  const m = { ...mark(key), ref, text, ...change, at: Date.now() };
  state.marks.set(key, m);
  clearTimeout(pendingWrites.get(key));
  const write = () => {
    pendingWrites.delete(key);
    const cur = state.marks.get(key);
    return (!cur.done && !cur.note) ? db.del('marks', key) : db.put('marks', cur);
  };
  if (now) return write();
  pendingWrites.set(key, setTimeout(write, 350));
}

function appliesToVessel(q) {
  const v = state.settings.vessel;
  if (!v) return true;
  const s = q.sections.find((x) => x.key === 'vessel');
  if (!s) return true;
  return s.items.join(' ').toLowerCase().includes(v.toLowerCase());
}

function visibleQuestions(part) {
  return state.questions.filter((q) => (!part || q.part === part) && appliesToVessel(q));
}

function progress(q) {
  const lines = state.lines.get(q.ref) || [];
  const done = lines.filter((l) => mark(l.key).done).length;
  const noted = lines.some((l) => mark(l.key).note) || !!mark(`${q.ref}#note`).note;
  return { done, total: lines.length, ready: !!mark(`${q.ref}#ready`).done, noted };
}

function statusOf(p) {
  if (p.ready) return 'ready';
  if (p.done === 0) return 'todo';
  if (p.done >= p.total) return 'done';
  return 'part';
}

function sum(qs) {
  let done = 0, total = 0, ready = 0;
  for (const q of qs) {
    const p = progress(q);
    done += p.done; total += p.total; if (p.ready) ready++;
  }
  return { done, total, ready, count: qs.length };
}

// ── routing ─────────────────────────────────────────────────────────────────

function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  return { name: parts[0] || 'home', arg: parts[1] || '' };
}

function go(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

function parentOf(r) {
  if (r.name === 'q') {
    const q = state.byRef.get(r.arg);
    return q ? `#/part/${q.part}` : '#/';
  }
  if (r.name === 'insp') return '#/inspections';
  return '#/';
}

const TITLES = { home: 'SIRE 2.0', part: 'SIRE 2.0', q: 'Question', inspections: 'Inspections', insp: 'Inspection', settings: 'Settings', load: 'Load questions' };

function render() {
  const r = route();
  const body = clear($('#body'));
  $('#screenTitle').textContent = r.name === 'part' ? `Part ${r.arg}` : r.name === 'q' ? r.arg : (TITLES[r.name] || 'SIRE 2.0');
  $('#backBtn').hidden = r.name === 'home';
  $('#searchwrap').hidden = !(r.name === 'home' || r.name === 'part');
  const view = {
    home: renderHome, part: renderPart, q: renderQuestion, inspections: renderInspections,
    insp: renderInspection, settings: renderSettings, load: renderLoad
  }[r.name] || renderHome;
  view(body, r.arg);
  if (r.name !== 'q' || !state.keepScroll) body.scrollTop = 0;
  state.keepScroll = false;
}

// ── home ────────────────────────────────────────────────────────────────────

function bar(done, total) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return el('div', { class: 'bar', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 },
    [el('span', { style: `width:${pct}%` })]);
}

function renderHome(body) {
  if (state.search) return renderSearch(body, null);

  if (!state.questions.length) {
    body.append(el('div', { class: 'empty' }, [
      el('h2', { text: 'Load the Question Library' }),
      el('p', { text: 'Load your copy of the SIRE 2.0 Question Library, Part 1 and Part 2, as the PDF from OCIMF. It is read here on the phone, word for word, and every line of every question becomes a checklist line you can tick and write a note against.' }),
      el('p', { class: 'dim', text: 'Nothing is sent anywhere. The questions are OCIMF’s and stay on this phone.' }),
      el('button', { class: 'btn btn-primary btn-block', onclick: () => go('#/load') }, ['Load the Question Library'])
    ]));
  } else {
    for (const part of [1, 2]) {
      const qs = visibleQuestions(part);
      if (!qs.length && !state.questions.some((q) => q.part === part)) {
        body.append(el('button', { class: 'card card-muted', onclick: () => go('#/load') }, [
          el('div', { class: 'card-k', text: `Part ${part}` }),
          el('div', { class: 'card-t', text: part === 1 ? 'Not loaded — tap to load' : 'Not loaded — tap to load' })
        ]));
        continue;
      }
      const s = sum(qs);
      body.append(el('button', { class: 'card', onclick: () => go(`#/part/${part}`) }, [
        el('div', { class: 'card-k', text: `Part ${part}` }),
        el('div', { class: 'card-t', text: part === 1 ? 'Chapters 2–7' : 'Chapters 8–12' }),
        el('div', { class: 'card-sub', text: `${s.count} questions · ${s.ready} ready · ${s.done} of ${s.total} lines ticked` }),
        bar(s.done, s.total)
      ]));
    }
  }

  const last = state.inspections[0];
  body.append(el('button', { class: 'card', onclick: () => go('#/inspections') }, [
    el('div', { class: 'card-k', text: 'Inspections' }),
    el('div', { class: 'card-t', text: state.inspections.length ? `${state.inspections.length} logged` : 'None logged yet' }),
    last ? el('div', { class: 'card-sub', text: `Last: ${fmtDate(last.date)}${last.port ? ` · ${last.port}` : ''}` }) : null
  ]));

  if (state.settings.vessel) {
    body.append(el('p', { class: 'hint', text: `Showing the questions for ${state.settings.vessel} carriers. Change it in Settings.` }));
  }
}

// ── part: chapters, topics, questions ───────────────────────────────────────

const FILTERS = [
  ['all', 'All'], ['todo', 'Not started'], ['part', 'In progress'], ['done', 'All ticked'], ['ready', 'Ready'], ['noted', 'With notes']
];

function passes(q) {
  const p = progress(q);
  switch (state.filter) {
    case 'todo': return statusOf(p) === 'todo';
    case 'part': return statusOf(p) === 'part';
    case 'done': return p.done >= p.total && p.total > 0;
    case 'ready': return p.ready;
    case 'noted': return p.noted;
    default: return true;
  }
}

function renderPart(body, arg) {
  const part = Number(arg) === 2 ? 2 : 1;
  if (state.search) return renderSearch(body, part);
  const qs = visibleQuestions(part);
  if (!qs.length) {
    body.append(el('div', { class: 'empty' }, [
      el('p', { text: state.questions.some((q) => q.part === part) ? `No question of Part ${part} is for ${state.settings.vessel} carriers.` : `Part ${part} is not loaded yet.` }),
      el('button', { class: 'btn btn-primary', onclick: () => go('#/load') }, ['Load questions'])
    ]));
    return;
  }

  body.append(el('nav', { class: 'chips' }, FILTERS.map(([k, label]) =>
    el('button', { class: `chip${state.filter === k ? ' on' : ''}`, onclick: () => { state.filter = k; render(); } }, [label]))));

  const chapters = new Map();
  for (const q of qs) {
    if (!chapters.has(q.chapter)) chapters.set(q.chapter, []);
    chapters.get(q.chapter).push(q);
  }
  const open = JSON.parse(sessionStorage.getItem('sire-open') || '[]');
  let shown = 0;
  for (const [chapter, list] of chapters) {
    const s = sum(list);
    const pass = list.filter(passes);
    if (!pass.length) continue;
    const title = list.find((q) => q.chapterTitle)?.chapterTitle;
    const det = el('details', { class: 'chapter', open: open.includes(chapter) || state.filter !== 'all' || chapters.size === 1 }, [
      el('summary', {}, [
        el('span', { class: 'ch-n', text: `Chapter ${chapter}` }),
        title ? el('span', { class: 'ch-t', text: title }) : null,
        el('span', { class: 'ch-c mono', text: `${s.ready}/${s.count}` }),
        bar(s.done, s.total)
      ])
    ]);
    det.addEventListener('toggle', () => {
      const now = new Set(JSON.parse(sessionStorage.getItem('sire-open') || '[]'));
      if (det.open) now.add(chapter); else now.delete(chapter);
      sessionStorage.setItem('sire-open', JSON.stringify([...now]));
    });
    let topic = null;
    for (const q of pass) {
      if (q.sectionTitle && q.sectionTitle !== topic) {
        topic = q.sectionTitle;
        det.append(el('div', { class: 'topic', text: topic }));
      }
      det.append(questionRow(q));
      shown++;
    }
    body.append(det);
  }
  if (!shown) body.append(el('p', { class: 'hint', text: 'No question matches this filter.' }));
}

function questionRow(q, snippet) {
  const p = progress(q);
  const st = statusOf(p);
  return el('button', { class: `qrow st-${st}`, onclick: () => go(`#/q/${encodeURIComponent(q.ref)}`) }, [
    el('span', { class: 'q-ref mono', text: q.ref }),
    el('span', { class: 'q-main' }, [
      el('span', { class: 'q-title', text: q.title }),
      snippet ? el('span', { class: 'q-snip', text: snippet }) : null
    ]),
    el('span', { class: 'q-side' }, [
      p.noted ? el('span', { class: 'dot-note', title: 'Has notes', text: '✎' }) : null,
      p.ready ? el('span', { class: 'tag-ready', text: 'Ready' }) : el('span', { class: 'mono q-count', text: `${p.done}/${p.total}` })
    ])
  ]);
}

// ── search ──────────────────────────────────────────────────────────────────

function renderSearch(body, part) {
  const words = state.search.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = [];
  // Every note on a question, including those left on lines a newer edition reworded.
  const notes = new Map();
  for (const m of state.marks.values()) {
    if (m.note && m.ref) notes.set(m.ref, [...(notes.get(m.ref) || []), m.note]);
  }
  for (const q of visibleQuestions(part)) {
    const lines = state.lines.get(q.ref);
    const texts = [q.ref, q.title, q.sectionTitle, ...lines.map((l) => l.text), ...(notes.get(q.ref) || [])];
    const hay = texts.join('\n').toLowerCase();
    if (!words.every((w) => hay.includes(w))) continue;
    const where = texts.find((t) => t && t !== q.title && words.some((w) => String(t).toLowerCase().includes(w)));
    hits.push({ q, snippet: where && where !== q.ref ? clip(where, words[0]) : '' });
    if (hits.length >= 150) break;
  }
  body.append(el('p', { class: 'hint', text: hits.length ? `${hits.length}${hits.length >= 150 ? '+' : ''} question${hits.length === 1 ? '' : 's'}` : 'Nothing found.' }));
  for (const h of hits) body.append(questionRow(h.q, h.snippet));
}

function clip(text, word) {
  const s = String(text);
  const i = s.toLowerCase().indexOf(word);
  if (i < 0 || s.length < 120) return s.slice(0, 140);
  const from = Math.max(0, i - 40);
  return `${from ? '…' : ''}${s.slice(from, from + 130)}…`;
}

// ── one question ────────────────────────────────────────────────────────────

function renderQuestion(body, ref) {
  const q = state.byRef.get(ref);
  if (!q) { body.append(el('p', { class: 'hint', text: `No question ${ref}.` })); return; }
  const lines = state.lines.get(q.ref);

  const head = el('div', { class: 'qhead' }, [
    el('div', { class: 'q-crumbs', text: [`Part ${q.part}`, q.chapterTitle ? `Ch ${q.chapter} · ${q.chapterTitle}` : `Chapter ${q.chapter}`, q.sectionTitle].filter(Boolean).join('  ›  ') }),
    el('h2', { class: 'q-h', text: q.title })
  ]);
  body.append(head);

  // Ready, and a note for the question as a whole.
  const readyKey = `${q.ref}#ready`;
  const ready = el('label', { class: 'ready' }, [
    el('input', { type: 'checkbox', checked: mark(readyKey).done, onchange: (e) => { setMark(readyKey, q.ref, 'Ready', { done: e.target.checked }, { now: true }); updateCount(); } }),
    el('span', { text: 'Ready for inspection' })
  ]);
  const count = el('span', { class: 'mono q-count' });
  const updateCount = () => {
    const p = progress(q);
    count.textContent = `${p.done}/${p.total} ticked`;
  };
  updateCount();
  body.append(el('div', { class: 'qbar' }, [ready, count]));

  const noteKey = `${q.ref}#note`;
  body.append(el('div', { class: 'qnote' }, [
    el('div', { class: 'sec-h', text: 'My notes on this question' }),
    growing({ class: 'note', placeholder: 'How the ship meets this question, who answers it, where the evidence is…', 'data-k': noteKey },
      mark(noteKey).note, (v) => setMark(noteKey, q.ref, 'Question note', { note: v }))
  ]));

  // The question itself, then each part of it, line by line.
  const qLine = lines[0];
  body.append(el('section', { class: 'sec sec-question' }, [
    el('div', { class: 'sec-h', text: 'Question' }),
    lineRow(q, qLine, updateCount)
  ]));

  for (const s of q.sections) {
    const its = lines.filter((l) => l.section === s.key);
    const boxes = [];
    const sec = el('details', { class: `sec sec-${s.key}`, open: true }, [
      el('summary', { class: 'sec-h' }, [
        el('span', { text: SECTION_BY_KEY[s.key]?.label || s.label }),
        its.length > 1 ? el('button', {
          class: 'btn-ghost tick-all', type: 'button',
          onclick: (e) => {
            e.preventDefault();
            const all = its.every((l) => mark(l.key).done);
            for (const l of its) setMark(l.key, q.ref, l.text, { done: !all }, { now: true });
            boxes.forEach((b) => { b.checked = !all; b.closest('.line').classList.toggle('done', !all); });
            updateCount();
          }
        }, ['Tick all']) : null
      ])
    ]);
    for (const l of its) {
      const row = lineRow(q, l, updateCount);
      boxes.push(row.querySelector('input'));
      sec.append(row);
    }
    body.append(sec);
  }

  // Ticks and notes left on lines a newer edition reworded or dropped.
  const current = new Set(lines.map((l) => l.key));
  const orphans = [...state.marks.values()].filter((m) => m.ref === q.ref && !current.has(m.key)
    && !m.key.endsWith('#ready') && !m.key.endsWith('#note') && (m.note || m.done));
  if (orphans.length) {
    const sec = el('section', { class: 'sec sec-orphan' }, [
      el('div', { class: 'sec-h', text: 'From an earlier edition' }),
      el('p', { class: 'hint', text: 'These lines are no longer in the Question Library as loaded now. Their ticks and notes are kept here.' })
    ]);
    for (const m of orphans) {
      sec.append(el('div', { class: 'line orphan' }, [
        el('div', { class: 'l-text', text: m.text || '' }),
        m.note ? el('div', { class: 'l-note-ro', text: m.note }) : null,
        el('button', { class: 'btn-ghost', onclick: async () => { state.marks.delete(m.key); await db.del('marks', m.key); state.keepScroll = true; render(); } }, ['Remove'])
      ]));
    }
    body.append(sec);
  }

  // Previous and next among what is shown.
  const list = visibleQuestions(q.part);
  const i = list.findIndex((x) => x.ref === q.ref);
  body.append(el('nav', { class: 'qnav' }, [
    i > 0 ? el('button', { class: 'btn', onclick: () => go(`#/q/${encodeURIComponent(list[i - 1].ref)}`) }, [`‹ ${list[i - 1].ref}`]) : el('span'),
    i >= 0 && i < list.length - 1 ? el('button', { class: 'btn', onclick: () => go(`#/q/${encodeURIComponent(list[i + 1].ref)}`) }, [`${list[i + 1].ref} ›`]) : el('span')
  ]));
}

function lineRow(q, l, onChange) {
  const m = mark(l.key);
  const row = el('div', { class: `line${m.done ? ' done' : ''}`, 'data-key': l.key });
  const box = el('input', {
    type: 'checkbox', checked: m.done, 'aria-label': 'Ticked',
    onchange: (e) => {
      setMark(l.key, q.ref, l.text, { done: e.target.checked }, { now: true });
      row.classList.toggle('done', e.target.checked);
      onChange?.();
    }
  });
  const note = growing({ class: 'note', placeholder: 'Note on this line', 'aria-label': 'Note' }, m.note,
    (v) => { setMark(l.key, q.ref, l.text, { note: v }); pen.classList.toggle('has', !!v.trim()); });
  const noteWrap = el('div', { class: 'l-note' }, [note]);
  noteWrap.hidden = !m.note;
  const pen = el('button', {
    class: `pen${m.note ? ' has' : ''}`, type: 'button', 'aria-label': 'Note',
    onclick: () => { noteWrap.hidden = !noteWrap.hidden; if (!noteWrap.hidden) { note.focus(); note.dispatchEvent(new Event('input')); } }
  }, ['✎']);
  row.append(
    el('label', { class: 'l-main' }, [box, el('span', { class: 'l-text', text: l.text })]),
    pen,
    noteWrap
  );
  return row;
}

// ── inspections ─────────────────────────────────────────────────────────────

function renderInspections(body) {
  body.append(el('button', {
    class: 'btn btn-primary btn-block', onclick: async () => {
      const insp = { id: `i${Date.now().toString(36)}`, date: today(), port: '', vessel: state.settings.shipName || '', inspector: '', company: '', notes: '', items: [] };
      await db.put('inspections', insp);
      state.inspections.unshift(insp);
      go(`#/insp/${insp.id}`);
    }
  }, ['+ New inspection']));
  if (!state.inspections.length) {
    body.append(el('p', { class: 'hint', text: 'Log each SIRE 2.0 inspection here: the questions asked, what was found, and an observation’s category — Human, Process or Hardware.' }));
    return;
  }
  for (const i of state.inspections) {
    const neg = i.items.filter((x) => x.outcome === 'Negative observation').length;
    body.append(el('button', { class: 'card', onclick: () => go(`#/insp/${i.id}`) }, [
      el('div', { class: 'card-k', text: fmtDate(i.date) }),
      el('div', { class: 'card-t', text: [i.vessel, i.port].filter(Boolean).join(' · ') || 'Inspection' }),
      el('div', { class: 'card-sub', text: `${i.items.length} question${i.items.length === 1 ? '' : 's'} · ${neg} negative observation${neg === 1 ? '' : 's'}${i.inspector ? ` · ${i.inspector}` : ''}` })
    ]));
  }
}

function renderInspection(body, id) {
  const insp = state.inspections.find((x) => x.id === id);
  if (!insp) { body.append(el('p', { class: 'hint', text: 'This inspection is no longer here.' })); return; }
  let timer = null;
  const save = (now) => {
    clearTimeout(timer);
    const w = () => db.put('inspections', insp);
    if (now) return w();
    timer = setTimeout(w, 350);
  };
  const field = (key, label, type = 'text', extra = {}) => el('label', { class: 'fld' }, [
    el('span', { text: label }),
    el('input', { class: 'field', type, value: insp[key] || '', ...extra, oninput: (e) => { insp[key] = e.target.value; save(); } })
  ]);

  body.append(el('div', { class: 'form' }, [
    field('date', 'Date', 'date'),
    field('vessel', 'Vessel'),
    field('port', 'Port / terminal'),
    field('inspector', 'Inspector'),
    field('company', 'Inspecting company (OCIMF member)'),
    el('label', { class: 'fld' }, [el('span', { text: 'Notes' }),
      growing({ class: 'field' }, insp.notes, (v) => { insp.notes = v; save(); })])
  ]));

  // Counts by outcome and category.
  const neg = insp.items.filter((x) => x.outcome === 'Negative observation');
  const byCat = CATEGORIES.map((c) => `${c} ${neg.filter((x) => x.category === c).length}`).join(' · ');
  body.append(el('div', { class: 'summary' }, [
    el('div', {}, [el('strong', { text: String(insp.items.length) }), ' questions recorded']),
    el('div', {}, [el('strong', { text: String(neg.length) }), ` negative observations — ${byCat}`]),
    el('div', {}, [el('strong', { text: String(insp.items.filter((x) => x.outcome === 'Positive observation').length) }), ' positive observations'])
  ]));

  // Adding a question by its number.
  const listId = 'refs';
  const add = el('input', { class: 'field', list: listId, placeholder: 'Question number, e.g. 5.4.1', inputmode: 'decimal', enterkeyhint: 'done' });
  const addIt = async () => {
    const ref = add.value.trim().replace(/\.$/, '');
    if (!ref) return;
    if (insp.items.some((x) => x.ref === ref)) { toast(`${ref} is already on this inspection.`); return; }
    if (state.questions.length && !state.byRef.has(ref)) { toast(`There is no question ${ref} in the library loaded.`); return; }
    insp.items.push({ ref, outcome: 'No observation', category: '', observation: '', note: '' });
    insp.items.sort((a, b) => compareRef(a.ref, b.ref));
    await save(true);
    render();
  };
  add.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addIt(); } });
  body.append(el('div', { class: 'sec-h', text: 'Questions asked' }));
  body.append(el('div', { class: 'addrow' }, [add, el('button', { class: 'btn', onclick: addIt }, ['Add'])]));
  body.append(el('datalist', { id: listId }, state.questions.map((q) => el('option', { value: q.ref, text: q.title }))));

  for (const item of insp.items) {
    const q = state.byRef.get(item.ref);
    const catSel = el('select', { class: 'field', onchange: (e) => { item.category = e.target.value; save(true); } },
      [el('option', { value: '', text: 'Category…' }), ...CATEGORIES.map((c) => el('option', { value: c, text: c, selected: item.category === c }))]);
    const obs = el('label', { class: 'fld' }, [el('span', { text: 'Observation as written by the inspector' }),
      growing({ class: 'field' }, item.observation, (v) => { item.observation = v; save(); })]);
    const showObs = () => {
      const on = item.outcome === 'Negative observation' || item.outcome === 'Positive observation';
      obs.hidden = !on; catSel.hidden = item.outcome !== 'Negative observation';
    };
    const outSel = el('select', { class: 'field', onchange: (e) => { item.outcome = e.target.value; showObs(); save(true); } },
      OUTCOMES.map((o) => el('option', { value: o, text: o, selected: item.outcome === o })));
    showObs();
    body.append(el('div', { class: `irow out-${(item.outcome || '').split(' ')[0].toLowerCase()}` }, [
      el('div', { class: 'irow-h' }, [
        el('button', { class: 'q-ref mono linkish', onclick: () => q && go(`#/q/${encodeURIComponent(item.ref)}`) }, [item.ref]),
        el('span', { class: 'q-title', text: q ? q.title : '' }),
        el('button', {
          class: 'btn-ghost', 'aria-label': `Remove ${item.ref}`, onclick: async () => {
            if (!confirm(`Remove ${item.ref} from this inspection?`)) return;
            insp.items = insp.items.filter((x) => x !== item); await save(true); render();
          }
        }, ['✕'])
      ]),
      el('div', { class: 'irow-sel' }, [outSel, catSel]),
      obs,
      el('label', { class: 'fld' }, [el('span', { text: 'My notes' }),
        growing({ class: 'field note' }, item.note, (v) => { item.note = v; save(); })])
    ]));
  }

  body.append(el('div', { class: 'actions' }, [
    el('button', { class: 'btn', onclick: () => saveFile(`SIRE inspection ${insp.date || ''}.txt`, inspectionText(insp)) }, ['Share as text']),
    el('button', { class: 'btn', onclick: () => saveFile(`SIRE inspection ${insp.date || ''}.csv`, inspectionCsv(insp), 'text/csv') }, ['Share as CSV']),
    el('button', {
      class: 'btn btn-danger', onclick: async () => {
        if (!confirm('Delete this inspection and everything recorded on it?')) return;
        await db.del('inspections', insp.id);
        state.inspections = state.inspections.filter((x) => x !== insp);
        go('#/inspections');
      }
    }, ['Delete'])
  ]));
}

export function inspectionText(insp) {
  const out = [
    'SIRE 2.0 INSPECTION',
    `Date: ${fmtDate(insp.date)}`,
    insp.vessel && `Vessel: ${insp.vessel}`,
    insp.port && `Port: ${insp.port}`,
    insp.inspector && `Inspector: ${insp.inspector}`,
    insp.company && `Company: ${insp.company}`,
    insp.notes && `\n${insp.notes}`
  ].filter(Boolean);
  out.push('');
  for (const i of insp.items) {
    const q = state.byRef.get(i.ref);
    out.push(`${i.ref}  ${q ? q.title : ''}`.trim());
    out.push(`  ${i.outcome}${i.category ? ` (${i.category})` : ''}`);
    if (i.observation) out.push(`  Observation: ${i.observation}`);
    if (i.note) out.push(`  Notes: ${i.note}`);
    out.push('');
  }
  return out.join('\n');
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function inspectionCsv(insp) {
  const rows = [['Date', 'Vessel', 'Port', 'Inspector', 'Question', 'Subject', 'Outcome', 'Category', 'Observation', 'Notes']];
  for (const i of insp.items) {
    rows.push([insp.date, insp.vessel, insp.port, insp.inspector, i.ref, state.byRef.get(i.ref)?.title || '', i.outcome, i.category, i.observation, i.note]);
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}

// ── loading the Question Library ────────────────────────────────────────────

function renderLoad(body) {
  body.append(el('p', { text: 'Load the SIRE 2.0 Question Library as OCIMF publishes it: Part 1, Part 2, or both together. It is read here, on the phone, and kept word for word.' }));
  body.append(el('p', { class: 'dim', text: 'Loading a newer edition replaces the questions and keeps your ticks and notes. A note on a line that was reworded is kept under “From an earlier edition” on its question.' }));

  const status = el('p', { class: 'hint', 'aria-live': 'polite' });
  body.append(el('button', { class: 'btn btn-primary btn-block', onclick: () => $('#pdfPicker').click() }, ['Choose the PDF']));
  body.append(status);

  const paste = growing({ class: 'field paste', placeholder: 'Or paste the text of the Question Library here', rows: 5 }, '');
  body.append(el('details', { class: 'pastebox' }, [
    el('summary', { text: 'Paste text instead' }),
    paste,
    el('button', {
      class: 'btn btn-block', onclick: () => {
        const r = parseLibrary(pagesFromText(paste.value));
        preview(r, 'Pasted text');
      }
    }, ['Read the text'])
  ]));
  const out = el('div', { id: 'preview' });
  body.append(out);
  if (state.pending) preview(state.pending.result, state.pending.source);

  $('#pdfPicker').onchange = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    const { pdfPages } = await import('./pdfread.js');
    const merged = { questions: [], skipped: 0 };
    try {
      for (const f of files) {
        const pages = await pdfPages(f, (n, of) => { status.textContent = `Reading ${f.name}: page ${n} of ${of}…`; });
        const r = parseLibrary(pages);
        merged.questions.push(...r.questions);
        merged.skipped += r.skipped;
      }
      status.textContent = '';
      preview(merged, files.map((f) => f.name).join(', '));
    } catch (ex) {
      status.textContent = ex.message || String(ex);
    }
  };
}

function preview(result, source) {
  state.pending = { result, source };
  const out = clear($('#preview'));
  const qs = result.questions;
  if (!qs.length) {
    out.append(el('div', { class: 'warnbox', text: 'No questions were found. The Question Library numbers each question like 2.1.1, followed by headings such as Short Question and Expected Evidence; this did not look like that.' }));
    return;
  }
  const p1 = qs.filter((q) => q.part === 1).length;
  const p2 = qs.filter((q) => q.part === 2).length;
  const lines = qs.reduce((n, q) => n + linesOf(q).length, 0);
  const sample = qs[0];
  out.append(el('div', { class: 'okbox' }, [
    el('strong', { text: `${qs.length} questions found` }),
    el('div', { text: `Part 1: ${p1} · Part 2: ${p2} · ${lines} checklist lines` }),
    el('div', { class: 'dim', text: `From ${source}` })
  ]));
  out.append(el('div', { class: 'sec-h', text: `How ${sample.ref} reads` }));
  out.append(el('div', { class: 'sample' }, [
    el('p', { class: 'l-text', text: sample.question }),
    ...sample.sections.map((s) => el('div', {}, [
      el('div', { class: 'sample-h', text: `${s.label} — ${s.items.length} line${s.items.length === 1 ? '' : 's'}` }),
      el('div', { class: 'dim', text: clip(s.items[0], '') })
    ]))
  ]));
  out.append(el('button', {
    class: 'btn btn-primary btn-block', onclick: async () => {
      // Questions of the part or parts read replace those already there; the
      // other part, if loaded before, stays.
      const parts = new Set(qs.map((q) => q.part));
      const keep = state.questions.filter((q) => !parts.has(q.part));
      const next = [...keep, ...qs.map((q) => ({ ...q, source, loaded: Date.now() }))];
      await db.putMany('questions', next, { replace: true });
      setQuestions(next);
      state.pending = null;
      toast(`${qs.length} questions saved.`);
      go(parts.size === 1 ? `#/part/${[...parts][0]}` : '#/');
    }
  }, [`Save ${qs.length} questions`]));
}

// ── settings, backup ────────────────────────────────────────────────────────

function renderSettings(body) {
  const typeSel = el('select', {
    class: 'field', onchange: async (e) => { state.settings.vessel = e.target.value; await saveSettings(); toast('Saved.'); }
  }, [el('option', { value: '', text: 'All vessel types' }), ...VESSEL_TYPES.map((v) => el('option', { value: v, text: v, selected: state.settings.vessel === v }))]);

  const shipName = el('input', { class: 'field', value: state.settings.shipName || '', placeholder: 'e.g. MT Example', oninput: (e) => { state.settings.shipName = e.target.value; saveSettings(); } });

  const s = sum(state.questions);
  body.append(
    el('div', { class: 'form' }, [
      el('label', { class: 'fld' }, [el('span', { text: 'Show questions for' }), typeSel]),
      el('label', { class: 'fld' }, [el('span', { text: 'Ship (filled in on a new inspection)' }), shipName])
    ]),
    el('div', { class: 'sec-h', text: 'Question Library' }),
    el('p', { class: 'hint', text: state.questions.length ? `${s.count} questions loaded${state.questions[0]?.source ? ` from ${[...new Set(state.questions.map((q) => q.source))].join(', ')}` : ''}.` : 'Not loaded.' }),
    el('button', { class: 'btn btn-block', onclick: () => go('#/load') }, ['Load or update the Question Library']),

    el('div', { class: 'sec-h', text: 'Export' }),
    el('button', { class: 'btn btn-block', onclick: () => saveFile(`SIRE checklist notes ${today()}.txt`, notesText()) }, ['Share my ticks and notes as text']),

    el('div', { class: 'sec-h', text: 'Backup' }),
    el('p', { class: 'hint', text: 'Everything is on this phone only. Back up to Files or iCloud Drive now and then; deleting the app from the Home Screen deletes its data.' }),
    el('button', { class: 'btn btn-block', onclick: backup }, ['Back up']),
    el('button', { class: 'btn btn-block', onclick: () => $('#backupPicker').click() }, ['Restore a backup']),

    el('div', { class: 'sec-h', text: 'Start again' }),
    el('button', {
      class: 'btn btn-danger btn-block', onclick: async () => {
        if (!confirm('Remove the Question Library from this phone? Your ticks, notes and inspections stay.')) return;
        await db.clearStore('questions'); setQuestions([]); toast('Questions removed.'); go('#/');
      }
    }, ['Remove the questions']),
    el('button', {
      class: 'btn btn-danger btn-block', onclick: async () => {
        if (!confirm('Erase everything: questions, ticks, notes and inspections? This cannot be undone.')) return;
        for (const n of db.STORE_NAMES) await db.clearStore(n);
        await load(); toast('Erased.'); go('#/');
      }
    }, ['Erase everything']),
    el('p', { class: 'hint mono', text: `Version ${APP_VERSION}` })
  );

  $('#backupPicker').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) await restore(f);
  };
}

function notesText() {
  const out = [`SIRE 2.0 CHECKLIST — ${fmtDate(today())}`, ''];
  for (const q of state.questions) {
    const lines = state.lines.get(q.ref);
    const p = progress(q);
    const qNote = mark(`${q.ref}#note`).note;
    const marked = lines.filter((l) => mark(l.key).done || mark(l.key).note);
    if (!p.ready && !qNote && !marked.length) continue;
    out.push(`${q.ref}  ${q.title}${p.ready ? '  [READY]' : ''}  (${p.done}/${p.total})`);
    if (qNote) out.push(`  Note: ${qNote}`);
    for (const l of marked) {
      const m = mark(l.key);
      out.push(`  [${m.done ? 'x' : ' '}] ${l.text}`);
      if (m.note) out.push(`      Note: ${m.note}`);
    }
    out.push('');
  }
  return out.join('\n');
}

async function backup() {
  const data = {
    app: 'sire', version: 1, at: new Date().toISOString(),
    settings: state.settings,
    marks: [...state.marks.values()],
    inspections: state.inspections,
    questions: state.questions
  };
  await saveFile(`SIRE backup ${today()}.json`, JSON.stringify(data), 'application/json');
  await db.put('meta', { key: 'lastBackup', value: Date.now() });
}

async function restore(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { toast('That file is not a SIRE backup.'); return; }
  if (data?.app !== 'sire') { toast('That file is not a SIRE backup.'); return; }
  // A tick or note made since the backup is not overwritten by an older one.
  const marks = (data.marks || []).filter((m) => m?.key && (!state.marks.has(m.key) || (state.marks.get(m.key).at || 0) <= (m.at || 0)));
  await db.putMany('marks', marks);
  const have = new Set(state.inspections.map((i) => i.id));
  await db.putMany('inspections', (data.inspections || []).filter((i) => i?.id && !have.has(i.id)));
  if (data.questions?.length && !state.questions.length) await db.putMany('questions', data.questions);
  if (data.settings) await db.put('meta', { key: 'settings', value: { ...data.settings, ...state.settings } });
  await load();
  toast(`Restored ${marks.length} ticks and notes.`);
  go('#/');
}

// ── start ───────────────────────────────────────────────────────────────────

async function start() {
  await load();
  $('#backBtn').addEventListener('click', () => go(parentOf(route())));
  $('#settingsBtn').addEventListener('click', () => go('#/settings'));
  $('#inspBtn').addEventListener('click', () => go('#/inspections'));
  const search = $('#search');
  let t = null;
  search.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(() => { state.search = search.value.trim(); render(); search.focus(); }, 180);
  });
  window.addEventListener('hashchange', () => {
    if (route().name !== 'home' && route().name !== 'part') { state.search = ''; search.value = ''; }
    render();
  });
  // Notes typed just before the app is put away are written straight away.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') for (const k of [...pendingWrites.keys()]) {
      clearTimeout(pendingWrites.get(k)); pendingWrites.delete(k);
      const m = state.marks.get(k);
      if (m) (m.done || m.note) ? db.put('marks', m) : db.del('marks', k);
    }
  });
  $('#app').hidden = false;
  render();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
}

start().catch((ex) => {
  document.body.append(el('pre', { class: 'fatal', text: `SIRE could not start: ${ex?.message || ex}` }));
});
