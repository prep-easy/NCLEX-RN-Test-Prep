'use strict';
/* NCLEX-RN exam simulator. Test data lives in data/*.json and is listed in data/manifest.json. */
var LIMIT = 5 * 3600;          // exam mode time limit in seconds, same as the real exam
var STORE = 'nclexsim.v1';
var CATS = [
  ['MOC', 'Management of Care'], ['SAF', 'Safety and Infection Control'], ['HPM', 'Health Promotion and Maintenance'],
  ['PSY', 'Psychosocial Integrity'], ['BAS', 'Basic Care and Comfort'], ['PHA', 'Pharmacological and Parenteral Therapies'],
  ['RED', 'Reduction of Risk Potential'], ['PHY', 'Physiological Adaptation'], ['CASE', 'Case Studies (clinical judgment)']
];
var CATNAME = {}; CATS.forEach(function (c) { CATNAME[c[0]] = c[1]; });
var TYPENAME = { MC: 'Multiple choice', SATA: 'Select all that apply', SEQ: 'Ordered response', FILL: 'Fill in the gap', MATRIX: 'Matrix', CLOZE: 'Drop down cloze', HILITE: 'Highlight', DRAG: 'Drag and drop', BOWTIE: 'Bowtie' };
var TYPEHINT = {
  MC: 'Select one answer.', SATA: 'Select all that apply.', SEQ: 'Select the steps in the correct order. Tap a step to add it, tap it again to remove it.',
  FILL: 'Type your answer in the box.', MATRIX: 'Select one option in each row.', CLOZE: 'Choose the best option from each drop down list.',
  HILITE: 'Select every phrase that answers the question.', DRAG: 'Drag each item into the right box, or tap an item and then tap a box.',
  BOWTIE: 'Select the number of answers shown in each column.'
};
var L = 'ABCDEFGH';
var app = document.getElementById('app'), topMid = document.getElementById('topMid'), topRight = document.getElementById('topRight'), modal = document.getElementById('modal');
var S = { manifest: null, cache: {}, mode: 'exam', run: null, tick: null, saveT: 0, hideTimer: false, store: { history: [], finished: {}, run: null } };

function el(tag, attrs) {
  var e = document.createElement(tag);
  if (attrs) for (var k in attrs) {
    var v = attrs[k];
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
    else if (k === 'text') e.textContent = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (var i = 2; i < arguments.length; i++) add(e, arguments[i]);
  return e;
}
function add(p) {
  for (var i = 1; i < arguments.length; i++) {
    var c = arguments[i];
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) c.forEach(function (x) { add(p, x); });
    else p.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
}
function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
function fmtTime(s) { s = Math.max(0, Math.floor(s)); var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h + ':' + String(m).padStart(2, '0') + ':' + String(x).padStart(2, '0'); }
function load() { try { var j = localStorage.getItem(STORE); if (j) { var o = JSON.parse(j); S.store = { history: o.history || [], finished: o.finished || {}, run: o.run || null }; } } catch (e) {} }
function save() { try { localStorage.setItem(STORE, JSON.stringify(S.store)); } catch (e) {} }

/* ---------- scoring ---------- */
function norm(s) { return String(s).trim().toLowerCase().replace(/,/g, '').replace(/\.$/, ''); }
function isAnswered(it, a) {
  if (a === undefined || a === null) return false;
  switch (it.type) {
    case 'MC': return typeof a === 'number';
    case 'SATA': case 'HILITE': return a.length > 0;
    case 'SEQ': return a.length === it.options.length;
    case 'FILL': return String(a).trim() !== '';
    case 'MATRIX': return it.rows.every(function (r, i) { return typeof a[i] === 'number'; });
    case 'CLOZE': return it.blanks.every(function (r, i) { return typeof a[i] === 'number'; });
    case 'DRAG': return it.items.every(function (r, i) { return typeof a[i] === 'number'; });
    case 'BOWTIE': return a.c.length === 1 && a.a.length === need(it.acts) && a.p.length === need(it.params);
  }
  return false;
}
function need(list) { return list.filter(function (x) { return x.ok; }).length; }
/* Scoring follows the NCSBN rules: plus/minus for select all that apply, zero/one for select N and one point per element. */
function maxPts(it) {
  switch (it.type) {
    case 'MC': case 'SEQ': case 'FILL': return 1;
    case 'SATA': case 'HILITE': return it.keys.length;
    case 'MATRIX': return it.rows.length;
    case 'CLOZE': return it.blanks.length;
    case 'DRAG': return it.items.length;
    case 'BOWTIE': return 1 + need(it.acts) + need(it.params);
  }
  return 1;
}
function points(it, a) {
  if (a === undefined || a === null) return 0;
  var hits, wrong;
  switch (it.type) {
    case 'MC': return a === it.key ? 1 : 0;
    case 'SATA': case 'HILITE':
      hits = a.filter(function (x) { return it.keys.indexOf(x) > -1; }).length; wrong = a.length - hits; return Math.max(0, hits - wrong);
    case 'SEQ': return a.length === it.order.length && a.every(function (x, i) { return x === it.order[i]; }) ? 1 : 0;
    case 'FILL': return fillOk(it, a) ? 1 : 0;
    case 'MATRIX': return it.rows.filter(function (r, i) { return a[i] === r.c; }).length;
    case 'CLOZE': return it.blanks.filter(function (b, i) { return a[i] === b.c; }).length;
    case 'DRAG': return it.items.filter(function (r, i) { return a[i] === r.b; }).length;
    case 'BOWTIE':
      return a.c.filter(function (i) { return it.conds[i].ok; }).length + a.a.filter(function (i) { return it.acts[i].ok; }).length + a.p.filter(function (i) { return it.params[i].ok; }).length;
  }
  return 0;
}
function score(it, a) { return points(it, a) / maxPts(it); }
function fillOk(it, a) {
  var x = norm(a), y = norm(it.answer), nx = parseFloat(x), ny = parseFloat(y);
  if (x !== '' && !isNaN(nx) && !isNaN(ny) && /^-?[\d.]+$/.test(x) && /^-?[\d.]+$/.test(y)) return Math.abs(nx - ny) < 0.005;
  return x === y;
}

/* ---------- data ---------- */
function getManifest() {
  if (S.manifest) return Promise.resolve(S.manifest);
  return fetch('data/manifest.json').then(function (r) { return r.json(); }).then(function (m) { S.manifest = m.tests; return S.manifest; });
}
function getTest(id) {
  if (S.cache[id]) return Promise.resolve(S.cache[id]);
  var m = S.manifest.filter(function (t) { return t.id === id; })[0];
  return fetch(m.file).then(function (r) { return r.json(); }).then(function (d) { S.cache[id] = d; return d; });
}

/* ---------- shell ---------- */
function setTop(mid, right) { clear(topMid); clear(topRight); add(topMid, mid); add(topRight, right); }
function go(view) { stopTick(); window.scrollTo(0, 0); view(); }
function stopTick() { if (S.tick) { clearInterval(S.tick); S.tick = null; } }

/* ---------- home ---------- */
function home() {
  S.run = null; app.className = '';
  setTop('Computer based practice tests', []);
  clear(app);
  var modes = el('div', { class: 'modes', role: 'group', 'aria-label': 'Test mode' });
  [['exam', 'Exam mode', 'Timed at five hours. One question at a time, no going back, no feedback until the end. Closest to exam day.'],
   ['tutor', 'Tutor mode', 'Untimed. Check each answer as you go and read the rationale before moving on. Best for learning.']].forEach(function (m) {
    modes.appendChild(el('button', { class: 'mode', 'aria-pressed': String(S.mode === m[0]), onclick: function () { S.mode = m[0]; home(); } }, el('b', { text: m[1] }), el('span', { class: 'muted', text: m[2] })));
  });
  add(app, el('section', { class: 'hero' },
    el('div', null, el('h1', { text: 'Take a full practice test' }),
      el('p', { class: 'muted', text: 'Each test has 150 questions that follow the NCLEX-RN Test Plan: 132 stand alone questions across the eight Client Needs categories and 3 case studies of 6 questions each. Every Next Generation item type appears.' })),
    el('div', null, el('h3', { text: 'Choose a mode' }), modes)));
  var grid = el('div', { class: 'grid' });
  getManifest().then(function (list) {
    list.forEach(function (t) { grid.appendChild(testCard(t)); });
  });
  add(app, el('h2', { text: 'Your tests' }), grid,
    el('p', { class: 'foot', text: 'Scores here are practice scores. They show how you are doing against these questions and are not a prediction of a pass or fail result. Questions are original and are not real exam items. This tool is not affiliated with or endorsed by NCSBN. Progress is saved in this browser only.' }));
}
function testCard(t) {
  var fin = S.store.finished[t.id], run = S.store.run && S.store.run.testId === t.id ? S.store.run : null;
  var best = S.store.history.filter(function (h) { return h.testId === t.id; }).reduce(function (m, h) { return Math.max(m, h.pct); }, -1);
  var avail = !!t.file;
  var card = el('article', { class: 'card tcard ' + (avail ? (best >= 0 ? 'done' : 'ready') : '') },
    el('div', null, el('h3', { text: t.title }), el('div', { class: 'muted', text: t.count + ' questions' })),
    avail ? el('div', null, best >= 0 ? el('span', { class: 'pill good', text: 'Best score ' + best + '%' }) : el('span', { class: 'pill acc', text: 'Ready' }), run ? el('span', { class: 'pill warn', text: ' In progress: question ' + (run.idx + 1) }) : null)
          : el('div', null, el('span', { class: 'pill', text: 'Not loaded yet' })));
  var row = el('div', { class: 'row' });
  if (avail) {
    if (run) {
      row.appendChild(el('button', { class: 'btn primary', text: 'Resume', onclick: function () { resume(run); } }));
      row.appendChild(el('button', { class: 'btn', text: 'Start over', onclick: function () { confirmBox('Start this test over?', 'Your saved progress on ' + t.title + ' will be discarded.', 'Start over', function () { start(t.id); }); } }));
    } else row.appendChild(el('button', { class: 'btn primary', text: best >= 0 ? 'Take again' : 'Start', onclick: function () { start(t.id); } }));
    if (fin) row.appendChild(el('button', { class: 'btn', text: 'Review last', onclick: function () { reviewFinished(t.id); } }));
  } else row.appendChild(el('button', { class: 'btn', text: 'Coming soon', disabled: true }));
  card.appendChild(row);
  return card;
}

/* ---------- run control ---------- */
function start(id) {
  getTest(id).then(function (test) {
    S.run = { testId: id, mode: S.mode, idx: 0, answers: [], revealed: {}, used: 0, caseTab: {}, started: Date.now() };
    S.store.run = S.run; save();
    exam(test);
  });
}
function resume(run) {
  getTest(run.testId).then(function (test) { S.run = run; S.mode = run.mode; exam(test); });
}
function exam(test) {
  S.test = test; app.className = 'exam'; stopTick();
  S.tick = setInterval(function () {
    var r = S.run; if (!r) return;
    r.used++; S.saveT++;
    if (S.saveT >= 15) { S.saveT = 0; S.store.run = r; save(); }
    updateTimer();
    if (r.mode === 'exam' && r.used >= LIMIT) finish(true);
  }, 1000);
  renderExam();
}
function updateTimer() {
  var t = document.getElementById('timer'); if (!t) return;
  var r = S.run;
  if (r.mode === 'exam') t.textContent = S.hideTimer ? 'Time hidden' : fmtTime(LIMIT - r.used);
  else t.textContent = fmtTime(r.used);
}
function renderExam() {
  var r = S.run, test = S.test, it = test.items[r.idx];
  var timer = el('button', { class: 'chip timer', id: 'timer', title: 'Show or hide the timer', onclick: function () { S.hideTimer = !S.hideTimer; updateTimer(); } });
  setTop(test.title + (r.mode === 'tutor' ? ' (tutor mode)' : ''), [
    el('span', { class: 'chip', text: 'Question ' + (r.idx + 1) + ' of ' + test.items.length }),
    timer,
    el('button', { class: 'chip', text: 'Calculator', onclick: calculator }),
    el('button', { class: 'chip', text: 'End test', onclick: function () { confirmBox('End the test now?', 'Unanswered questions will score zero. You will go straight to your results.', 'End test', function () { finish(false); }); } })
  ]);
  updateTimer();
  clear(app);
  var wrap = el('div', { class: 'exam-wrap' }, el('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': test.items.length, 'aria-valuenow': r.idx + 1 }, el('i', { style: 'width:' + ((r.idx + 1) / test.items.length * 100) + '%' })));
  var qbox = el('section', { class: 'card', id: 'qbox' });
  if (it.case !== null && it.case !== undefined) {
    var panel = el('aside', { class: 'card', id: 'casebox' });
    wrap.appendChild(el('div', { class: 'split case' }, panel, qbox));
    renderCase(panel, test, it.case);
  } else wrap.appendChild(el('div', { class: 'split' }, qbox));
  app.appendChild(wrap);
  renderQuestion();
  app.focus({ preventScroll: true });
}
function renderCase(panel, test, ci) {
  var c = test.cases[ci], r = S.run, sel = r.caseTab[ci] || 0;
  clear(panel);
  var tabs = el('div', { class: 'tabs', role: 'tablist' });
  c.tabs.forEach(function (t, i) { tabs.appendChild(el('button', { class: 'tab', role: 'tab', 'aria-selected': String(i === sel), text: t.name, onclick: function () { r.caseTab[ci] = i; renderCase(panel, test, ci); } })); });
  var body = el('div', { class: 'case-body' });
  var tab = c.tabs[sel];
  add(body, tabContent(tab));
  add(panel, el('h3', { text: c.title }), el('p', { class: 'muted', text: 'Questions ' + c.first + ' to ' + c.last }), el('p', { text: c.intro }), tabs, body);
}
function tabContent(tab) { return tab.kind === 'table' ? tableOf(tab.body) : el('p', { text: tab.body }); }
function tableOf(rows) {
  var t = el('table', { class: 'tbl' });
  rows.forEach(function (row, i) {
    var tr = el('tr');
    row.forEach(function (c) { tr.appendChild(el(i === 0 ? 'th' : 'td', { text: c })); });
    t.appendChild(tr);
  });
  return el('div', { class: 'tbl-scroll' }, t);
}
function exhibitOf(it) {
  if (!it.exhibit && !it.image) return null;
  var box = el('figure', { class: 'exhibit', style: 'margin-left:0;margin-right:0' }, el('div', { class: 'cap', text: 'Exhibit' }));
  if (it.exhibit) box.appendChild(tableOf(it.exhibit));
  if (it.image) box.appendChild(el('img', { src: 'img/' + it.image, alt: 'Exhibit for question ' + it.n }));
  return box;
}
function renderQuestion() {
  var r = S.run, it = S.test.items[r.idx], a = r.answers[r.idx], locked = r.mode === 'tutor' && !!r.revealed[r.idx];
  var qb = document.getElementById('qbox'); clear(qb);
  var head = el('div', { class: 'qhead' }, el('span', { class: 'qnum', text: 'Question ' + it.n }), el('span', { class: 'pill', text: TYPENAME[it.type] }));
  if (it.trend) head.appendChild(el('span', { class: 'pill acc', text: 'Trend' }));
  if (it.step) head.appendChild(el('span', { class: 'pill acc', text: it.step }));
  if (locked) head.appendChild(el('span', { class: 'pill', text: CATNAME[it.cat] }));
  add(qb, head, el('p', { class: 'stem', text: it.stem }), exhibitOf(it), el('p', { class: 'hint', text: TYPEHINT[it.type] }), body(it, a, locked, locked, function (v) { r.answers[r.idx] = v; S.store.run = r; save(); renderQuestion(); }));
  var msg = el('span', { class: 'msg', id: 'msg', role: 'alert' });
  var nav = el('div', { class: 'navrow' });
  var last = r.idx === S.test.items.length - 1;
  if (r.mode === 'tutor' && !locked) nav.appendChild(el('button', { class: 'btn', text: 'Check answer', onclick: function () { if (!isAnswered(it, r.answers[r.idx])) { msg.textContent = 'Answer the question first.'; return; } r.revealed[r.idx] = true; save(); renderQuestion(); } }));
  nav.appendChild(el('span', { class: 'sp' }));
  nav.appendChild(msg);
  var nextOk = r.mode === 'exam' || locked;
  nav.appendChild(el('button', { class: 'btn primary', text: last ? 'Finish test' : 'Next', onclick: function () {
    if (!isAnswered(it, r.answers[r.idx])) { msg.textContent = 'Answer the question to continue.'; return; }
    if (r.mode === 'tutor' && !locked) { msg.textContent = 'Press Check answer to see the rationale, then continue.'; return; }
    if (last) { confirmBox('Finish the test?', 'You will go to your results. You cannot return to the questions to change an answer.', 'Finish', function () { finish(false); }); return; }
    r.idx++; S.store.run = r; save(); window.scrollTo(0, 0); renderExam();
  } }));
  qb.appendChild(nav);
  if (locked) qb.appendChild(feedback(it, a));
}
function finish(timeUp) {
  var r = S.run, test = S.test; stopTick();
  var pts = 0, mx = 0;
  test.items.forEach(function (it, i) { pts += points(it, r.answers[i]); mx += maxPts(it); });
  var pct = Math.round(pts / mx * 100);
  S.store.history.push({ testId: r.testId, date: new Date().toISOString(), pct: pct, mode: r.mode });
  S.store.finished[r.testId] = { answers: r.answers, mode: r.mode, used: r.used, date: new Date().toISOString(), timeUp: !!timeUp };
  S.store.run = null; save();
  var res = { testId: r.testId, answers: r.answers, mode: r.mode, used: r.used, timeUp: !!timeUp };
  S.run = null;
  results(test, res);
}
function reviewFinished(id) {
  getTest(id).then(function (test) { var f = S.store.finished[id]; S.test = test; results(test, { testId: id, answers: f.answers, mode: f.mode, used: f.used, timeUp: f.timeUp }); });
}

/* ---------- answer bodies ---------- */
/* body(it, a, locked, reveal, set): builds the interactive controls. locked disables input; reveal marks right and wrong. */
function body(it, a, locked, reveal, set) {
  return ({ MC: bMC, SATA: bSATA, SEQ: bSEQ, FILL: bFILL, MATRIX: bMATRIX, CLOZE: bCLOZE, HILITE: bHILITE, DRAG: bDRAG, BOWTIE: bBOWTIE })[it.type](it, a, locked, reveal, set);
}
function optBtn(kind, label, text, selected, cls, locked, onclick, rev) {
  var b = el('button', { type: 'button', class: 'opt' + (selected ? ' sel' : '') + (cls ? ' ' + cls : ''), role: kind === 'r' ? 'radio' : 'checkbox', 'aria-checked': String(!!selected), disabled: locked, onclick: onclick },
    el('span', { class: 'box ' + kind, 'aria-hidden': 'true', text: selected && kind === 'c' ? '\u2713' : '' }),
    label ? el('span', { class: 'ltr', text: label }) : null, el('span', { text: text }));
  return b;
}
function bMC(it, a, locked, reveal, set) {
  var g = el('div', { role: 'radiogroup' });
  it.options.forEach(function (o, i) {
    var cls = reveal ? (i === it.key ? 'right' : (a === i ? 'wrong' : '')) : '';
    g.appendChild(optBtn('r', L[i] + '.', o, a === i, cls, locked, function () { set(i); }));
  });
  return g;
}
function bSATA(it, a, locked, reveal, set) {
  a = a || [];
  var g = el('div', { role: 'group' });
  it.options.forEach(function (o, i) {
    var on = a.indexOf(i) > -1, ok = it.keys.indexOf(i) > -1;
    var cls = reveal ? (ok ? 'right' : (on ? 'wrong' : '')) : '';
    g.appendChild(optBtn('c', L[i] + '.', o, on, cls, locked, function () { var n = on ? a.filter(function (x) { return x !== i; }) : a.concat(i); set(n.sort(function (x, y) { return x - y; })); }));
  });
  return g;
}
function bSEQ(it, a, locked, reveal, set) {
  a = a || [];
  var pool = el('div', { class: 'pool' }), mine = el('div', { class: 'pool' });
  it.options.forEach(function (o, i) {
    if (a.indexOf(i) === -1) pool.appendChild(el('button', { type: 'button', class: 'chipitem', disabled: locked, onclick: function () { set(a.concat(i)); } }, el('b', { text: L[i] + '. ' }), o));
  });
  a.forEach(function (i, pos) {
    var cls = reveal ? (it.order[pos] === i ? 'right' : 'wrong') : '';
    var row = el('div', { class: 'seqitem' },
      el('button', { type: 'button', class: 'chipitem ' + cls, disabled: locked, title: 'Remove', onclick: function () { set(a.filter(function (x) { return x !== i; })); } }, el('b', { text: (pos + 1) + '. ' }), L[i] + '. ' + it.options[i]));
    if (!locked) {
      row.appendChild(el('button', { type: 'button', class: 'mini', 'aria-label': 'Move up', disabled: pos === 0, text: '\u2191', onclick: function () { var n = a.slice(); n.splice(pos - 1, 0, n.splice(pos, 1)[0]); set(n); } }));
      row.appendChild(el('button', { type: 'button', class: 'mini', 'aria-label': 'Move down', disabled: pos === a.length - 1, text: '\u2193', onclick: function () { var n = a.slice(); n.splice(pos + 1, 0, n.splice(pos, 1)[0]); set(n); } }));
    }
    mine.appendChild(row);
  });
  if (!a.length) mine.appendChild(el('span', { class: 'muted', text: 'No steps chosen yet.' }));
  if (!pool.firstChild) pool.appendChild(el('span', { class: 'muted', text: 'All steps placed.' }));
  return el('div', { class: 'seqcols' }, el('div', null, el('h4', { text: 'Steps' }), pool), el('div', null, el('h4', { text: 'Your order, first to last' }), mine));
}
function bFILL(it, a, locked, reveal, set) {
  var cls = reveal ? (fillOk(it, a || '') ? 'right' : 'wrong') : '';
  var inp = el('input', { type: 'text', id: 'fill', inputmode: 'decimal', autocomplete: 'off', value: a || '', disabled: locked, class: cls, 'aria-label': 'Your answer' });
  inp.addEventListener('change', function () { set(inp.value); });
  inp.addEventListener('input', function () { S.run.answers[S.run.idx] = inp.value; });
  return el('div', { class: 'fillbox' }, el('label', { for: 'fill', class: 'lbl', text: 'Answer: ' }), inp);
}
function bMATRIX(it, a, locked, reveal, set) {
  a = a || [];
  var t = el('table', { class: 'tbl' }), hr = el('tr', null, el('th', { text: '' }));
  it.cols.forEach(function (c) { hr.appendChild(el('th', { class: 'c', text: c })); });
  t.appendChild(hr);
  it.rows.forEach(function (row, ri) {
    var tr = el('tr', null, el('td', { text: row.t }));
    it.cols.forEach(function (c, ci) {
      var on = a[ri] === ci, cls = reveal ? (ci === row.c ? 'right' : (on ? 'wrong' : '')) : '';
      var b = el('button', { type: 'button', class: 'opt ' + (on ? 'sel ' : '') + cls, style: 'width:auto;margin:0 auto;padding:6px', role: 'radio', 'aria-checked': String(on), 'aria-label': row.t + ': ' + c, disabled: locked, onclick: function () { var n = a.slice(); n[ri] = ci; set(n); } }, el('span', { class: 'box r', 'aria-hidden': 'true' }));
      tr.appendChild(el('td', { class: 'c' }, b));
    });
    t.appendChild(tr);
  });
  return el('div', { class: 'tbl-scroll' }, t);
}
function bCLOZE(it, a, locked, reveal, set) {
  a = a || [];
  var p = el('p', { class: 'cloze' });
  it.text.split(/\{(\d+)\}/).forEach(function (part, i) {
    if (i % 2 === 0) { p.appendChild(document.createTextNode(part)); return; }
    var bi = +part - 1, b = it.blanks[bi];
    var cls = reveal ? (a[bi] === b.c ? 'right' : 'wrong') : '';
    var sel = el('select', { class: cls, disabled: locked, 'aria-label': 'Blank ' + part });
    sel.appendChild(el('option', { value: '', text: 'Select' }));
    b.opts.forEach(function (o, oi) { var op = el('option', { value: String(oi), text: o }); if (a[bi] === oi) op.selected = true; sel.appendChild(op); });
    sel.addEventListener('change', function () { var n = a.slice(); n[bi] = sel.value === '' ? undefined : +sel.value; set(n); });
    p.appendChild(sel);
  });
  return p;
}
function bHILITE(it, a, locked, reveal, set) {
  a = a || [];
  var box = el('div', { class: 'hilite-text' });
  it.segs.forEach(function (s, i) {
    var on = a.indexOf(i) > -1, ok = it.keys.indexOf(i) > -1;
    var cls = reveal ? (ok ? 'right' : (on ? 'wrong' : '')) : '';
    box.appendChild(el('span', { class: 'row' }, el('button', { type: 'button', class: 'seg' + (on ? ' sel' : '') + (cls ? ' ' + cls : ''), 'aria-pressed': String(on), disabled: locked, text: s, onclick: function () { var n = on ? a.filter(function (x) { return x !== i; }) : a.concat(i); set(n.sort(function (x, y) { return x - y; })); } })));
  });
  return box;
}
function bDRAG(it, a, locked, reveal, set) {
  a = a ? a.slice() : [];
  var armed = S.dragArm;
  function chip(i) {
    var bin = a[i], cls = reveal && typeof bin === 'number' ? (bin === it.items[i].b ? 'right' : 'wrong') : '';
    return el('button', { type: 'button', class: 'chipitem ' + (armed === i ? 'sel ' : '') + cls, draggable: locked ? null : 'true', disabled: locked, text: it.items[i].t,
      ondragstart: function (e) { e.dataTransfer.setData('text/plain', String(i)); },
      onclick: function () { if (typeof bin === 'number') { var n = a.slice(); n[i] = undefined; S.dragArm = null; set(n); } else { S.dragArm = armed === i ? null : i; set(a); } } });
  }
  var pool = el('div', { class: 'pool' });
  it.items.forEach(function (x, i) { if (typeof a[i] !== 'number') pool.appendChild(chip(i)); });
  if (!pool.firstChild) pool.appendChild(el('span', { class: 'muted', text: 'All items placed.' }));
  var bins = el('div', { class: 'dnd' });
  it.bins.forEach(function (name, bi) {
    var b = el('div', { class: 'bin' + (armed !== null && armed !== undefined ? ' armed' : ''), role: 'group', 'aria-label': name }, el('h4', { text: name }));
    it.items.forEach(function (x, i) { if (a[i] === bi) b.appendChild(chip(i)); });
    function drop(i) { if (locked || isNaN(i)) return; var n = a.slice(); n[i] = bi; S.dragArm = null; set(n); }
    b.addEventListener('dragover', function (e) { e.preventDefault(); b.classList.add('over'); });
    b.addEventListener('dragleave', function () { b.classList.remove('over'); });
    b.addEventListener('drop', function (e) { e.preventDefault(); drop(parseInt(e.dataTransfer.getData('text/plain'), 10)); });
    b.addEventListener('click', function (e) { if (e.target !== b && e.target.tagName !== 'H4') return; if (typeof armed === 'number') drop(armed); });
    bins.appendChild(b);
  });
  return el('div', null, el('div', { class: 'muted', text: 'Items to place' }), pool, bins);
}
function bBOWTIE(it, a, locked, reveal, set) {
  a = a || { c: [], a: [], p: [] };
  function col(key, title, list, max, mid) {
    var c = el('div', { class: 'col' + (mid ? ' mid' : '') }, el('h4', { text: title }), el('div', { class: 'hint', text: 'Select ' + max + '.' }));
    list.forEach(function (o, i) {
      var on = a[key].indexOf(i) > -1, cls = reveal ? (o.ok ? 'right' : (on ? 'wrong' : '')) : '';
      c.appendChild(optBtn('c', '', o.t, on, cls, locked, function () {
        var cur = a[key].slice();
        if (on) cur = cur.filter(function (x) { return x !== i; });
        else if (cur.length >= max) { if (max === 1) cur = [i]; else return; } else cur.push(i);
        var n = { c: a.c.slice(), a: a.a.slice(), p: a.p.slice() }; n[key] = cur; set(n);
      }));
    });
    return c;
  }
  return el('div', null,
    el('div', { class: 'bt' }, col('a', 'Actions to take', it.acts, need(it.acts)), col('c', 'Condition most likely experienced', it.conds, 1, true), col('p', 'Parameters to monitor', it.params, need(it.params))));
}

/* ---------- feedback and review ---------- */
function keyText(it) {
  switch (it.type) {
    case 'MC': return L[it.key] + '. ' + it.options[it.key];
    case 'SATA': return it.keys.map(function (k) { return L[k] + '. ' + it.options[k]; }).join('; ');
    case 'SEQ': return it.order.map(function (k) { return L[k]; }).join(', ') + ' (' + it.order.map(function (k, i) { return (i + 1) + '. ' + it.options[k]; }).join('; ') + ')';
    case 'FILL': return it.answer;
    case 'MATRIX': return it.rows.map(function (r) { return r.t + ': ' + it.cols[r.c]; }).join('; ');
    case 'CLOZE': return it.blanks.map(function (b, i) { return '(' + (i + 1) + ') ' + b.opts[b.c]; }).join('; ');
    case 'HILITE': return it.keys.map(function (k) { return it.segs[k]; }).join('; ');
    case 'DRAG': return it.bins.map(function (n, bi) { return n + ': ' + it.items.filter(function (x) { return x.b === bi; }).map(function (x) { return x.t; }).join(', '); }).join('. ');
    case 'BOWTIE': return 'Condition: ' + it.conds.filter(function (x) { return x.ok; }).map(function (x) { return x.t; }).join('; ') + '. Actions: ' + it.acts.filter(function (x) { return x.ok; }).map(function (x) { return x.t; }).join('; ') + '. Parameters: ' + it.params.filter(function (x) { return x.ok; }).map(function (x) { return x.t; }).join('; ') + '.';
  }
  return '';
}
function feedback(it, a) {
  var pt = points(it, a), m = maxPts(it), s = pt / m, cls = s === 1 ? 'good' : (s > 0 ? 'part' : 'bad');
  var ttl = s === 1 ? 'Correct' + (m > 1 ? ' (' + m + ' of ' + m + ' points)' : '') : (s > 0 ? 'Partly correct (' + pt + ' of ' + m + ' points)' : 'Not correct (0 of ' + m + (m > 1 ? ' points)' : ' point)'));
  var f = el('div', { class: 'fb ' + cls, role: 'status' }, el('h4', { text: ttl }));
  add(f, el('p', null, el('span', { class: 'lbl', text: 'Correct answer: ' }), keyText(it)));
  add(f, el('p', null, el('span', { class: 'lbl', text: 'Interpretation: ' }), it.interp));
  add(f, el('p', null, el('span', { class: 'lbl', text: 'Explanation: ' }), it.expl));
  if (it.type === 'MC' && it.why) {
    var ul = el('ul');
    it.options.forEach(function (o, i) { if (i !== it.key && it.why[i]) ul.appendChild(el('li', null, el('b', { text: 'Option ' + L[i] + ' is incorrect. ' }), it.why[i])); });
    add(f, ul);
  }
  if (it.type === 'FILL' && it.calc && it.calc.length) add(f, el('div', { class: 'steps' }, el('p', { class: 'lbl', text: 'Step by step solution:' }), it.calc.map(function (x) { return el('p', { text: x }); })));
  return f;
}
function yourText(it, a) {
  if (!isAnswered(it, a) && !(a && a.length)) return a === undefined || a === null || a === '' ? 'No answer' : 'Incomplete answer';
  switch (it.type) {
    case 'MC': return L[a] + '. ' + it.options[a];
    case 'SATA': return a.map(function (k) { return L[k]; }).join(', ');
    case 'SEQ': return a.map(function (k) { return L[k]; }).join(', ');
    case 'FILL': return String(a);
    case 'HILITE': return a.map(function (k) { return it.segs[k]; }).join('; ');
    default: return 'Shown above';
  }
}

/* ---------- results ---------- */
function results(test, res) {
  S.test = test; app.className = ''; stopTick();
  setTop('Results for ' + test.title, [el('button', { class: 'chip', text: 'All tests', onclick: function () { go(home); } })]);
  clear(app);
  var n = test.items.length, pts = 0, mx = 0, full = 0, none = 0, byCat = {}, byType = {}, byStep = {};
  var scores = test.items.map(function (it, i) {
    var a = res.answers[i], pt = points(it, a), m = maxPts(it), s = pt / m;
    if (!isAnswered(it, a) && !(a && a.length)) none++;
    pts += pt; mx += m; if (s === 1) full++;
    [[byCat, it.cat], [byType, it.type], [byStep, it.step]].forEach(function (p) { if (!p[1]) return; var o = p[0][p[1]] = p[0][p[1]] || { s: 0, n: 0, m: 0 }; o.s += pt; o.m += m; o.n++; });
    return s;
  });
  var pct = Math.round(pts / mx * 100);
  add(app, el('h1', { text: 'Your results' }),
    res.timeUp ? el('p', { class: 'msg', text: 'Time ran out. Unanswered questions scored zero.' }) : null,
    el('div', { class: 'card', style: 'margin-top:14px' },
      el('div', { class: 'score' },
        el('div', null, el('div', { class: 'big', text: pct + '%' }), el('div', { class: 'muted', text: 'practice score' })),
        stat('Points', Math.round(pts * 10) / 10 + ' of ' + mx), stat('Fully correct', full + ' of ' + n), stat('Partial credit', (scores.filter(function (s) { return s > 0 && s < 1; }).length) + ' questions'),
        stat('Unanswered', String(none)), stat('Time used', fmtTime(res.used)), stat('Mode', res.mode === 'exam' ? 'Exam' : 'Tutor')),
      el('p', { class: 'muted', text: 'Scoring follows the NCSBN rules. Select all that apply and highlight questions use plus/minus scoring: one point for each correct choice, one point lost for each incorrect choice, never below zero. Matrix, cloze, drag and drop and bowtie questions score one point for each correct element with no deduction. Multiple choice, ordered response and fill in the gap are one point, right or wrong. Your percentage is points earned divided by points possible. The real exam decides pass or fail with an adaptive method that a fixed test cannot copy, so this is a practice score and not a prediction.' })));
  var bars = el('div', { class: 'card', style: 'margin-top:16px' }, el('h2', { text: 'Score by Client Needs category' }));
  var weak = [];
  var bl = el('div', { class: 'bars' });
  CATS.forEach(function (c) { var o = byCat[c[0]]; if (!o) return; var p = Math.round(o.s / o.m * 100); weak.push([p, c[1]]); bl.appendChild(bar(c[1] + ' (' + o.n + ')', p)); });
  bars.appendChild(bl);
  weak.sort(function (x, y) { return x[0] - y[0]; });
  if (weak.length > 2 && weak[0][0] < 85) bars.appendChild(el('p', { style: 'margin-top:14px', text: 'Focus next on: ' + weak.slice(0, 3).map(function (w) { return w[1]; }).join(', ') + '.' }));
  add(app, bars);
  var tb = el('div', { class: 'bars' });
  Object.keys(TYPENAME).forEach(function (k) { var o = byType[k]; if (o) tb.appendChild(bar(TYPENAME[k] + ' (' + o.n + ')', Math.round(o.s / o.m * 100))); });
  add(app, el('div', { class: 'card', style: 'margin-top:16px' }, el('h2', { text: 'Score by question type' }), tb));
  var steps = Object.keys(byStep);
  if (steps.length) {
    var sb = el('div', { class: 'bars' });
    ['Recognize Cues', 'Analyze Cues', 'Prioritize Hypotheses', 'Generate Solutions', 'Take Action', 'Evaluate Outcomes'].forEach(function (k) { var o = byStep[k]; if (o) sb.appendChild(bar(k + ' (' + o.n + ')', Math.round(o.s / o.m * 100))); });
    add(app, el('div', { class: 'card', style: 'margin-top:16px' }, el('h2', { text: 'Clinical judgment steps in the case studies' }), sb));
  }
  add(app, el('div', { class: 'navrow' }, el('button', { class: 'btn primary', text: 'Back to all tests', onclick: function () { go(home); } })));
  /* review */
  var state = { f: 'bad', cat: 'all', shown: 25 };
  var rev = el('div', { id: 'review' });
  var filt = el('div', { class: 'filters' });
  var list = el('div');
  function draw() {
    clear(filt);
    [['bad', 'Missed or partial'], ['all', 'All questions'], ['good', 'Correct']].forEach(function (f) {
      filt.appendChild(el('button', { class: 'btn small' + (state.f === f[0] ? ' primary' : ''), text: f[1], 'aria-pressed': String(state.f === f[0]), onclick: function () { state.f = f[0]; state.shown = 25; draw(); } }));
    });
    var sel = el('select', { 'aria-label': 'Filter by category', style: 'font:inherit;padding:6px 10px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--ink)' });
    sel.appendChild(el('option', { value: 'all', text: 'All categories' }));
    CATS.forEach(function (c) { var o = el('option', { value: c[0], text: c[1] }); if (state.cat === c[0]) o.selected = true; sel.appendChild(o); });
    sel.addEventListener('change', function () { state.cat = sel.value; state.shown = 25; draw(); });
    filt.appendChild(sel);
    clear(list);
    var idxs = test.items.map(function (it, i) { return i; }).filter(function (i) {
      var s = scores[i], it = test.items[i];
      if (state.cat !== 'all' && it.cat !== state.cat) return false;
      return state.f === 'all' || (state.f === 'good' ? s === 1 : s < 1);
    });
    list.appendChild(el('p', { class: 'muted', text: idxs.length + ' question' + (idxs.length === 1 ? '' : 's') }));
    idxs.slice(0, state.shown).forEach(function (i) { list.appendChild(reviewItem(test, test.items[i], res.answers[i], scores[i])); });
    if (idxs.length > state.shown) list.appendChild(el('button', { class: 'btn', text: 'Show more', onclick: function () { state.shown += 25; draw(); } }));
  }
  add(rev, el('h2', { style: 'margin-top:28px', text: 'Review your answers' }), filt, list);
  add(app, rev);
  draw();
  window.scrollTo(0, 0);
}
function stat(k, v) { return el('div', { class: 'stat' }, el('span', { class: 'muted', text: k }), el('b', { text: v })); }
function bar(label, p) {
  return el('div', { class: 'bar' }, el('span', { text: label }), el('div', { class: 'track' }, el('i', { class: p < 60 ? 'lo' : (p < 75 ? 'mid' : ''), style: 'width:' + p + '%' })), el('b', { text: p + '%', style: 'text-align:right' }));
}
function reviewItem(test, it, a, s) {
  var cls = s === 1 ? 'good' : (s > 0 ? 'part' : 'bad');
  var box = el('article', { class: 'rev ' + cls });
  add(box, el('div', { class: 'qhead' }, el('span', { class: 'qnum', text: 'Question ' + it.n }), el('span', { class: 'pill ' + cls, text: s === 1 ? 'Correct' : (s > 0 ? 'Partial ' + points(it, a) + ' of ' + maxPts(it) : 'Missed') }), el('span', { class: 'pill', text: TYPENAME[it.type] }), el('span', { class: 'pill', text: CATNAME[it.cat] }), it.step ? el('span', { class: 'pill acc', text: it.step }) : null));
  if (it.case !== null && it.case !== undefined) {
    var c = test.cases[it.case], det = el('details', { style: 'margin:0 0 10px' }, el('summary', { text: c.title + ': client record' }), el('p', { text: c.intro }));
    c.tabs.forEach(function (t) { det.appendChild(el('h4', { text: t.name })); det.appendChild(tabContent(t)); });
    box.appendChild(det);
  }
  add(box, el('p', { class: 'stem', text: it.stem }), exhibitOf(it));
  add(box, body(it, a, true, true, function () {}));
  add(box, el('p', { class: 'yours' }, el('b', { text: 'Your answer: ' }), yourText(it, a)));
  add(box, feedback(it, a));
  return box;
}

/* ---------- dialogs ---------- */
function openModal(content) { clear(modal); modal.appendChild(content); modal.hidden = false; var b = modal.querySelector('button'); if (b) b.focus(); }
function closeModal() { modal.hidden = true; clear(modal); document.removeEventListener('keydown', calcKey); }
function confirmBox(title, text, yes, fn) {
  openModal(el('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true' }, el('h3', { text: title }), el('p', { text: text }),
    el('div', { class: 'navrow' }, el('button', { class: 'btn', text: 'Cancel', onclick: closeModal }), el('button', { class: 'btn primary', text: yes, onclick: function () { closeModal(); fn(); } }))));
}
var calcExp = '', calcShown = '0';
function calcKey(e) {
  var k = e.key;
  if (/^[0-9.+\-*/()]$/.test(k)) { calcPress(k); e.preventDefault(); }
  else if (k === 'Enter' || k === '=') { calcPress('='); e.preventDefault(); }
  else if (k === 'Backspace') { calcPress('back'); e.preventDefault(); }
  else if (k === 'Escape') closeModal();
}
function calcPress(k) {
  if (k === 'C') { calcExp = ''; calcShown = '0'; }
  else if (k === 'back') { calcExp = calcExp.slice(0, -1); calcShown = calcExp || '0'; }
  else if (k === '=') {
    if (/^[0-9+\-*/.() ]+$/.test(calcExp)) { try { var v = Function('"use strict";return (' + calcExp + ')')(); calcShown = isFinite(v) ? String(Math.round(v * 1e9) / 1e9) : 'Error'; } catch (e) { calcShown = 'Error'; } calcExp = calcShown === 'Error' ? '' : calcShown; }
  } else { calcExp += k; calcShown = calcExp; }
  var d = document.getElementById('calcdisp'); if (d) d.textContent = calcShown.replace(/\*/g, '\u00d7').replace(/\//g, '\u00f7');
}
function calculator() {
  calcExp = ''; calcShown = '0';
  var keys = el('div', { class: 'keys' });
  [['C', 'C', 'op'], ['(', '(', 'op'], [')', ')', 'op'], ['\u00f7', '/', 'op'], ['7', '7'], ['8', '8'], ['9', '9'], ['\u00d7', '*', 'op'], ['4', '4'], ['5', '5'], ['6', '6'], ['\u2212', '-', 'op'], ['1', '1'], ['2', '2'], ['3', '3'], ['+', '+', 'op'], ['0', '0'], ['.', '.'], ['\u232b', 'back', 'op'], ['=', '=', 'eq']].forEach(function (k) {
    keys.appendChild(el('button', { type: 'button', class: k[2] || '', 'aria-label': k[0], text: k[0], onclick: function () { calcPress(k[1]); } }));
  });
  openModal(el('div', { class: 'dialog calc', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Calculator' }, el('h3', { text: 'Calculator' }), el('div', { class: 'disp', id: 'calcdisp', 'aria-live': 'polite', text: '0' }), keys,
    el('div', { class: 'navrow' }, el('button', { class: 'btn', text: 'Close', onclick: closeModal }))));
  document.addEventListener('keydown', calcKey);
}
modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });

/* ---------- boot ---------- */
load();
home();
