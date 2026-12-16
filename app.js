/* Handy-Cockpit: Ansichten und Bedienung. Daten liest/schreibt daten.js (OneDrive), Logik kommt aus lib/ (wie im Cockpit).
   Aufbau: Heute (Überblick + Fälliges) · To-dos · Leads (bearbeitbar wie am PC) · Ziele · Mehr (Zoom, Links, Haushalt).
   Der letzte Stand liegt im Handy-Speicher (tk-handy-cache), damit die App sofort etwas zeigt und dann nachlädt. */
(function () {
  'use strict';
  const R = window.Rhythmus, L = window.Leads, H = window.Haushalt, D = window.Daten, CFG = window.HANDY_CONFIG || {};
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const FILES = { c: 'cockpit-daten.json', l: 'leadbase-daten.json', h: 'haushalt-daten.json' };
  const CACHE = 'tk-handy-cache';
  const TABS = ['heute', 'todos', 'leads', 'ziele', 'mehr'];
  const TITLES = { heute: 'Heute', todos: 'To-dos', leads: 'Leads', ziele: 'Ziele', mehr: 'Mehr' };
  const st = { tab: TABS.includes(localStorage.getItem('tk-handy-tab')) ? localStorage.getItem('tk-handy-tab') : 'heute',
    c: null, l: null, h: null, loadedAt: 0, busy: false, err: false, todoView: 'offen', todoFilter: '', leadView: 'heute', leadStage: '', leadQ: '', open: {} };
  const PRIO = { 1: 'hoch', 2: 'mittel', 3: 'niedrig' };
  const TAG = { potenzial: 'Pot.', gespraech: 'Gespr.', t0: 'T0', t1: 'T1', t2: 'T2', t3: 'T3', service: 'Service', absage: 'Absage' };
  const I = {
    check: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>',
    video: '<svg viewBox="0 0 24 24"><rect x="3" y="6.5" width="12" height="11" rx="2.5"/><path d="M15 10.5l5.5-3v9l-5.5-3z"/></svg>',
    ext: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>'
  };

  /* ---------- Hilfen ---------- */
  const now = () => new Date();
  const today = () => R.key(now());
  const plus = n => L.addDays(today(), n);
  const nextMonday = () => { const d = now().getDay(); return plus(((8 - d) % 7) || 7); };
  const deDate = k => { const d = R.parse(k); return R.WD[(d.getDay() + 6) % 7 + 1] + ' ' + String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.'; };
  const when = k => { if (!k) return ''; const f = R.fmt(k, now()); return ['heute', 'morgen', 'gestern'].includes(f) ? f : deDate(k); };
  const days = (a, b) => Math.round((R.parse(b) - R.parse(a)) / 864e5);
  const euro = n => (Math.round(n) || 0).toLocaleString('de-DE') + ' €';
  const plain = s => String(s || '').replace(/\*/g, '').replace(/\n/g, ' ');
  const goals = () => (st.c && st.c.board && st.c.board.goals) || [];
  const goalName = id => (goals().find(g => g.id === id) || {}).title || '';
  const isoWeek = d => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return { y: t.getUTCFullYear(), w: Math.ceil(((t - y0) / 864e5 + 1) / 7) }; };
  const WK = () => { const w = isoWeek(now()); return w.y + '-W' + w.w; };
  const lead = id => st.l && st.l.leads.find(x => x.id === id);
  const sec = (title, inner, cls = '', extra = '') => inner ? `<h3 class="${cls}">${title}${extra}</h3>${inner}` : '';
  const list = (arr, fn) => arr.length ? `<div class="list">${arr.map(fn).join('')}</div>` : '';

  let toastTimer;
  function toast(msg, undo, err) {
    const t = $('#toast'); clearTimeout(toastTimer);
    t.className = 'toast' + (err ? ' err' : ''); t.innerHTML = `<span>${esc(msg)}</span>` + (undo ? '<button>Rückgängig</button>' : '');
    t.hidden = false;
    if (undo) t.querySelector('button').onclick = () => { t.hidden = true; undo(); };
    toastTimer = setTimeout(() => { t.hidden = true; }, undo ? 5000 : 3000);
  }

  /* ---------- Laden, Zwischenspeicher, Speichern ---------- */
  function saveCache() { try { localStorage.setItem(CACHE, JSON.stringify({ c: st.c, l: st.l, h: st.h, at: st.loadedAt })); } catch (e) { /* Speicher voll: dann eben ohne */ } }
  function loadCache() {
    try { const x = JSON.parse(localStorage.getItem(CACHE)); if (!x || !x.c) return false; st.c = x.c; st.l = x.l; st.h = x.h; st.loadedAt = x.at || 0; return true; } catch (e) { return false; }
  }
  async function loadAll(quiet) {
    if (st.busy) return;
    st.busy = true; $('#reload').classList.add('spin');
    try {
      const [c, l, h] = await Promise.all([D.load(FILES.c), D.load(FILES.l).catch(() => null), D.load(FILES.h).catch(() => null)]);
      if (!c) throw new Error('Die Datei cockpit-daten.json wurde im OneDrive nicht gefunden.');
      st.c = c.data; st.c.todos = st.c.todos || []; st.c.routines = st.c.routines || [];
      st.l = l ? L.normalize(l.data) : null; st.h = h ? H.normalize(h.data) : null; st.loadedAt = Date.now(); st.err = false;
      if (!D.LOKAL) saveCache();
      render();
    } catch (e) {
      if (e.login) return showLogin();
      st.err = true; if (st.c) renderHead();
      if (!quiet || !st.c) toast(navigator.onLine === false ? 'Kein Internet – du siehst den letzten Stand.' : e.message, null, true);
    } finally { st.busy = false; $('#reload').classList.remove('spin'); }
  }
  /* Ändern: sofort anzeigen, dann im OneDrive speichern (dort frisch geladen und nur die eine Änderung angewendet). */
  async function apply(file, mutate, msg, undo) {
    const key = file === FILES.c ? 'c' : file === FILES.l ? 'l' : 'h';
    if (!st[key]) return toast('Datei nicht geladen.', null, true);
    mutate(st[key]); render();
    try {
      const r = await D.change(file, mutate);
      if (r.data) st[key] = key === 'l' ? L.normalize(r.data) : key === 'h' ? H.normalize(r.data) : r.data;
      if (!r.lokal) { st.err = false; saveCache(); }
      render();
      if (msg) toast(r.lokal ? msg + ' (Testmodus, nicht gespeichert)' : msg, undo);
    } catch (e) {
      if (e.login) return showLogin();
      toast(navigator.onLine === false ? 'Kein Internet – nicht gespeichert.' : e.message, null, true); loadAll(true);
    }
  }
  /* Ein Lead ändern: Datei normalisieren, Änderung anwenden, updatedAt setzen (das Cockpit am PC führt je Kontakt nach updatedAt zusammen). */
  function leadDo(id, fn, msg) {
    apply(FILES.l, d => {
      const n = L.normalize(d); const l = n && n.leads.find(x => x.id === id); if (!l) return false;
      if (fn(l) === false) return false;
      l.updatedAt = Date.now(); d.version = 1; d.leads = n.leads; d.removed = n.removed;
    }, msg);
  }

  /* ---------- Blatt (Dialog von unten) und Datums-Schnellwahl ---------- */
  const dlg = () => $('#dlg');
  function sheet(html, bind) {
    const d = dlg(); d.innerHTML = html;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = e => { e.preventDefault(); d.close(); }; });
    bindQD(d);
    if (bind) bind(d);
    if (!d.open) d.showModal();
    d.scrollTop = 0;
  }
  dlg().addEventListener('click', e => { // Tippen neben das Blatt schließt es
    const r = dlg().getBoundingClientRect();
    if (e.target === dlg() && (e.clientY < r.top || e.clientX < r.left || e.clientX > r.right)) dlg().close();
  });
  const QD = allowEmpty => [['Heute', today()], ['Morgen', plus(1)], ['+3 Tage', plus(3)], ['Nächste Woche', nextMonday()]].concat(allowEmpty ? [['Ohne Datum', '']] : []);
  const qdField = (label, name, value, allowEmpty = true) => `<div class="field"><span>${label}</span><div class="qd" data-for="${name}">${QD(allowEmpty).map(([t, v]) => `<button type="button" data-v="${v}">${t}</button>`).join('')}</div><input type="date" name="${name}" value="${esc(value)}"></div>`;
  function bindQD(root) {
    root.querySelectorAll('.qd').forEach(q => {
      const inp = root.querySelector(`[name="${q.dataset.for}"]`);
      const mark = () => q.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === inp.value));
      q.onclick = e => { const b = e.target.closest('button'); if (!b) return; e.preventDefault(); inp.value = b.dataset.v; mark(); };
      inp.addEventListener('input', mark); mark();
    });
    root.querySelectorAll('.segf').forEach(s => {
      s.onclick = e => { const b = e.target.closest('button'); if (!b) return; e.preventDefault(); s.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); s.dataset.v = b.dataset.v; s.dispatchEvent(new Event('change')); };
    });
  }
  const segf = (name, opts, cur) => `<div class="segf" data-name="${name}" data-v="${esc(cur)}">${opts.map(([v, t]) => `<button type="button" data-v="${esc(v)}" class="${v === cur ? 'on' : ''}">${esc(t)}</button>`).join('')}</div>`;
  const segv = (root, name) => root.querySelector(`.segf[data-name="${name}"]`).dataset.v;
  const formVals = f => Object.fromEntries([...new FormData(f)].map(([k, v]) => [k, String(v).trim()]));

  /* ---------- To-dos ---------- */
  const openTodos = () => st.c.todos.filter(t => !t.done);
  function groupTodos(arr) {
    const T = today(), g = { over: [], today: [], week: [], later: [], none: [] };
    for (const t of arr) {
      if (!t.due) g.none.push(t); else if (t.due < T) g.over.push(t); else if (t.due === T) g.today.push(t);
      else if (days(T, t.due) <= 7) g.week.push(t); else g.later.push(t);
    }
    const byDue = (a, b) => a.due.localeCompare(b.due) || (a.prio || 2) - (b.prio || 2);
    ['over', 'today', 'week', 'later'].forEach(k => g[k].sort(byDue));
    g.none.sort((a, b) => (a.prio || 2) - (b.prio || 2) || (a.order ?? 1e15) - (b.order ?? 1e15));
    return g;
  }
  const todoItem = (t, compact) => {
    const T = today();
    const meta = [t.due ? (t.due < T && !t.done ? `<span class="red">${esc(when(t.due))}</span>` : esc(when(t.due))) : '', esc(t.area), esc(goalName(t.goal))].filter(Boolean).join(' · ');
    return `<div class="item${t.done ? ' done' : ''}" data-todo="${esc(t.id)}"><button class="check p${t.prio || 2}${t.done ? ' on' : ''}" data-act="toggle" aria-label="erledigt">${I.check}</button>
      <div class="body tap" data-act="edit"><div class="tx">${esc(t.text)}</div>${meta ? `<div class="meta">${meta}</div>` : ''}${t.notes && compact !== true ? `<div class="note clamp">${esc(t.notes)}</div>` : ''}</div></div>`;
  };
  const todoShort = t => todoItem(t, true);
  /* Liste mit „weitere anzeigen“, damit „Heute“ kurz bleibt */
  const more = (key, arr, fn, n) => { if (st.open[key] || arr.length <= n + 1) return list(arr, fn); return list(arr.slice(0, n), fn) + `<button class="mini" style="width:100%;margin-top:6px" data-act="more" data-v="${key}">${arr.length - n} weitere anzeigen</button>`; };
  function toggleTodo(id) {
    const t0 = st.c.todos.find(t => t.id === id); if (!t0) return;
    const to = !t0.done;
    const set = v => d => { const t = (d.todos || []).find(x => x.id === id); if (!t) return false; t.done = v; t.doneAt = v ? Date.now() : 0; t.updatedAt = Date.now(); };
    apply(FILES.c, set(to), to ? 'Erledigt ✓' : 'Wieder offen', () => apply(FILES.c, set(!to), 'Zurückgenommen'));
  }
  function overdueToToday() {
    const ids = groupTodos(openTodos()).over.map(t => t.id); if (!ids.length) return;
    const T = today();
    apply(FILES.c, d => { let n = 0; (d.todos || []).forEach(t => { if (ids.includes(t.id) && !t.done) { t.due = T; t.updatedAt = Date.now(); n++; } }); if (!n) return false; },
      ids.length + (ids.length === 1 ? ' Aufgabe' : ' Aufgaben') + ' auf heute gelegt');
  }
  function todoDialog(id) {
    const t = id ? st.c.todos.find(x => x.id === id) : null;
    const v = t || { text: '', prio: 2, due: st.tab === 'heute' ? today() : '', area: '', goal: '', notes: '' };
    const areas = [...new Set(st.c.todos.map(x => x.area).filter(Boolean))].sort();
    sheet(`<form><h2>${t ? 'To-do bearbeiten' : 'Neues To-do'}</h2>
      <label class="field"><span>Was ist zu tun?</span><textarea name="text" required rows="2">${esc(v.text)}</textarea></label>
      ${qdField('Fällig', 'due', v.due)}
      <div class="field"><span>Priorität</span>${segf('prio', [[1, 'hoch'], [2, 'mittel'], [3, 'niedrig']], v.prio || 2)}</div>
      <div class="two"><label class="field"><span>Bereich</span><input name="area" list="areas" value="${esc(v.area)}"><datalist id="areas">${areas.map(a => `<option value="${esc(a)}">`).join('')}</datalist></label>
      <label class="field"><span>Ziel</span><select name="goal"><option value="">–</option>${goals().map(g => `<option value="${esc(g.id)}"${g.id === v.goal ? ' selected' : ''}>${esc(g.title)}</option>`).join('')}</select></label></div>
      <label class="field"><span>Notiz</span><textarea name="notes" rows="2">${esc(v.notes)}</textarea></label>
      <div class="actions">${t ? '<button type="button" class="btn danger" data-del>Löschen</button>' : ''}<button type="button" class="btn" data-close>Abbrechen</button><button class="btn main">Speichern</button></div></form>`, d => {
      const f = d.querySelector('form');
      if (!t) setTimeout(() => f.text.focus(), 250);
      const del = f.querySelector('[data-del]');
      if (del) del.onclick = () => {
        if (!confirm('Dieses To-do löschen?')) return;
        d.close();
        apply(FILES.c, x => { const before = (x.todos || []).length; x.todos = (x.todos || []).filter(y => y.id !== id); if (x.todos.length === before) return false; x.removed = x.removed || {}; x.removed[id] = Date.now(); }, 'Gelöscht');
      };
      f.onsubmit = e => {
        e.preventDefault();
        const fv = formVals(f); if (!fv.text) return;
        const vals = { text: fv.text, prio: Number(segv(f, 'prio')) || 2, due: fv.due, area: fv.area, goal: fv.goal, notes: fv.notes };
        d.close();
        if (t) apply(FILES.c, x => { const y = (x.todos || []).find(z => z.id === id); if (!y) return false; Object.assign(y, vals, { updatedAt: Date.now() }); }, 'Gespeichert');
        else {
          const n = Date.now(), nt = { id: 'm' + n.toString(36), ...vals, done: false, doneAt: 0, createdAt: n, updatedAt: n, by: '' };
          apply(FILES.c, x => { x.todos = x.todos || []; if (x.todos.some(y => y.id === nt.id)) return false; const y = { ...nt }; if (!y.due) y.order = Math.max(0, ...x.todos.map(z => Number(z.order) || 0)) + 1; x.todos.unshift(y); }, 'To-do angelegt');
        }
      };
    });
  }

  /* ---------- Rollierende Aufgaben und Wochenziele ---------- */
  const rank = { overdue: 0, due: 1, ok: 2 };
  const openRoutines = () => st.c.routines.map(t => [t, R.status(t, now())]).filter(([, s]) => s.state !== 'ok')
    .sort(([a, x], [b, y]) => rank[x.state] - rank[y.state] || y.late - x.late || (a.prio || 2) - (b.prio || 2));
  const routineItem = ([t, s]) => {
    const stx = s.state === 'overdue' ? `<span class="red">überfällig${s.late > 1 ? ' seit ' + s.late + ' Tagen' : ' seit gestern'}</span>` : s.end !== s.start ? 'fällig bis ' + esc(when(s.end)) : 'heute fällig';
    return `<div class="item" data-routine="${esc(t.id)}"><button class="check p${t.prio || 2}" data-act="rdone" aria-label="abhaken">${I.check}</button>
      <div class="body"><div class="tx">${esc(t.text)}</div><div class="meta">${stx} · ${esc(R.describe(t.rule))}</div></div></div>`;
  };
  function routineDone(id) {
    const done = d => { const t = (d.routines || []).find(x => x.id === id); if (!t) return false; const s = R.status(t, now()); if (s.state === 'ok') return false;
      t.doneFor = s.occ; t.log = (t.log || []).concat({ for: s.occ, at: Date.now() }).slice(-30); t.updatedAt = Date.now(); };
    const undo = d => { const t = (d.routines || []).find(x => x.id === id); if (!t || !(t.log || []).length) return false;
      t.log.pop(); t.doneFor = t.log.length ? t.log[t.log.length - 1].for : ''; t.updatedAt = Date.now(); };
    apply(FILES.c, done, 'Abgehakt ✓', () => apply(FILES.c, undo, 'Zurückgenommen'));
  }
  const habits = () => (st.c.board && st.c.board.habits) || [];
  const habitWeek = () => (st.c.progress && st.c.progress.weeks && st.c.progress.weeks[WK()]) || {};
  function habitsHtml() {
    const w = habitWeek(), hs = habits();
    if (!hs.length) return '<p class="empty">Keine Wochenziele.</p>';
    return '<div class="list">' + hs.map(h => {
      const n = Number(w[h.id]) || 0, g = Number(h.goal) || 1;
      return `<div class="habit" data-habit="${esc(h.id)}"><div class="hrow"><div><div class="tx"><b>${esc(h.title)}</b></div>${h.note ? `<div class="meta">${esc(h.note)}</div>` : ''}</div><b class="${n >= g ? 'ok' : ''}">${n} / ${g}</b></div>
        <div class="dots">${Array.from({ length: g }, (_, i) => `<button data-act="habit" data-i="${i}" class="${i < n ? 'on' : ''}" aria-label="${i + 1}"></button>`).join('')}</div></div>`;
    }).join('') + '</div>';
  }
  function tickHabit(hid, i) {
    const key = WK();
    apply(FILES.c, d => { d.progress = d.progress || {}; d.progress.weeks = d.progress.weeks || {}; const w = d.progress.weeks[key] = d.progress.weeks[key] || {};
      const cur = Number(w[hid]) || 0; w[hid] = i < cur ? i : i + 1; w._h = ((d.board && d.board.habits) || []).map(h => ({ id: h.id, title: h.title, goal: h.goal })); }, 'Wochenziel aktualisiert');
  }

  /* ---------- Leads: Anzeige ---------- */
  const isPipe = l => L.PIPE.includes(l.stage);
  const meetLabel = l => (L.MEETINGS.includes(l.stage) ? 'Termin ' + L.SHORT[l.stage] + (l.stage === 't2' && l.t2plus ? '+' : '') : 'Kontakt');
  function leadLine(l) {
    const T = today();
    if (isPipe(l) && l.date) return `<div class="next${l.date < T ? ' red' : l.date === T ? ' cy' : ''}">${esc(meetLabel(l))}: ${esc(when(l.date))}${l.time ? ' ' + esc(l.time) : ''}${l.date < T ? ' – stattgefunden?' : ''}</div>`;
    if (l.next && l.next.text) {
      const c = l.next.date && l.next.date < T ? ' red' : l.next.date === T ? ' cy' : '';
      return `<div class="next${c}">→ ${esc(l.next.text)}${l.next.date ? ' · ' + esc(when(l.next.date)) + (l.next.time ? ' ' + esc(l.next.time) : '') : ''}</div>`;
    }
    if (l.stage === 'service') return `<div class="next">${l.service.date ? 'Wiedervorlage ' + esc(when(l.service.date)) + (l.service.topic ? ' · ' + esc(l.service.topic) : '') : 'keine Wiedervorlage'}</div>`;
    if (isPipe(l) && l.stage !== 'potenzial' && !l.inactive) return '<div class="next none">kein nächster Schritt</div>';
    return '';
  }
  function silentTxt(l) { const s = L.silentDays(l); return s == null ? '' : s === 0 ? 'heute Kontakt' : s === 1 ? 'gestern Kontakt' : `${s} Tage still`; }
  const leadItem = l => {
    const s = L.silentDays(l), meta = [l.source, isPipe(l) ? silentTxt(l) : '', l.stage === 't3' && !l.mailSent ? 'Konzept-Mail offen' : ''].filter(Boolean);
    return `<div class="item tap" data-lead="${esc(l.id)}" data-act="lead"><span class="tag${isPipe(l) ? '' : ' grey'}">${esc(TAG[l.stage])}</span>
    <div class="body"><div class="tx">${esc(l.name)}</div>${leadLine(l)}${meta.length ? `<div class="meta${s != null && s >= 14 && isPipe(l) ? ' gold' : ''}">${meta.map(esc).join(' · ')}</div>` : ''}</div></div>`;
  };
  /* Fällige Punkte (Termin vorbei/heute, nächster Schritt, Service-Wiedervorlage) mit Knöpfen */
  function agendaItem(it) {
    const l = it.l;
    const w = it.overdue ? `<span class="red">${it.kind === 'meeting' ? 'war ' : 'überfällig · '}${esc(when(it.date))}</span>` : `<span class="cy">heute${it.time ? ' ' + esc(it.time) : ''}</span>`;
    const acts = it.kind === 'step'
      ? `<button class="mini main" data-act="l-done">✓ Erledigt</button><button class="mini" data-act="l-post" data-d="1">Morgen</button><button class="mini" data-act="l-post" data-d="3">+3</button><button class="mini" data-act="l-post" data-d="7">+7</button>`
      : it.kind === 'meeting'
        ? `<button class="mini main" data-act="l-complete">Hat stattgefunden</button><button class="mini" data-act="l-meet">Neuer Termin</button>`
        : `<button class="mini main" data-act="l-contact">Kontakt gehabt</button><button class="mini" data-act="lead">Öffnen</button>`;
    return `<div class="item wrap" data-lead="${esc(l.id)}"><span class="tag${isPipe(l) ? '' : ' grey'}">${esc(TAG[l.stage])}</span>
      <div class="body tap" data-act="lead"><div class="tx">${esc(l.name)}</div><div class="meta">${w} · ${esc(it.text)}</div></div><div class="acts">${acts}</div></div>`;
  }
  const backlogItem = l => `<div class="item wrap" data-lead="${esc(l.id)}"><span class="tag">${esc(TAG[l.stage])}</span>
    <div class="body tap" data-act="lead"><div class="tx">${esc(l.name)}</div><div class="meta">${esc(silentTxt(l) || 'noch kein Kontakt')}${l.info ? ' · ' + esc(l.info) : ''}</div></div>
    <div class="acts"><button class="mini main" data-act="l-step">Nächsten Schritt planen</button><button class="mini warn" data-act="l-inactive">Inaktiv</button></div></div>`;

  /* ---------- Leads: Detailblatt und Aktionen ---------- */
  function leadSheet(id) {
    const l = lead(id); if (!l) return;
    const T = today(), meet = isPipe(l) && l.stage !== 'potenzial';
    const log = l.log.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.ts || 0) - (a.ts || 0)).slice(0, 20);
    const head = [L.NAME[l.stage], l.source, l.stage === 't1' && l.t1via ? 'T1 ' + L.viaName(l.t1via) : '', l.t2plus ? 'T2+' : '', l.stage === 't3' ? (l.mailSent ? 'Konzept-Mail verschickt' : 'Konzept-Mail offen') : ''].filter(Boolean);
    const lc = L.lastContact(l);
    sheet(`<div data-lead="${esc(l.id)}"><h2>${esc(l.name)}</h2><p class="meta">${head.map(esc).join(' · ')}</p>
      ${l.inactive ? `<div class="banner"><span>Inaktiv seit ${esc(when(l.inactiveSince))}${l.inactiveReason ? ' · ' + esc(l.inactiveReason) : ''}</span><button class="mini" data-act="l-wake">Reaktivieren</button></div>` : ''}
      ${meet ? `<div class="card"><div class="lbl">${L.MEETINGS.includes(l.stage) ? 'Termin ' + esc(L.SHORT[l.stage]) : 'Termin'}</div>
        <div class="big${l.date && l.date < T ? ' red' : ''}">${l.date ? esc(deDate(l.date)) + (l.time ? ' · ' + esc(l.time) : '') : 'Termin offen'}</div>
        <div class="acts">${l.date ? `<button class="mini main" data-act="l-complete">Hat stattgefunden</button><button class="mini" data-act="l-meet">Ändern</button>` : `<button class="mini main" data-act="l-meet">Termin eintragen</button>${L.MEETINGS.includes(l.stage) ? '<button class="mini" data-act="l-complete">Hat schon stattgefunden</button>' : ''}`}</div></div>` : ''}
      ${l.stage === 'service' ? `<div class="card"><div class="lbl">Service</div><div class="big">${l.service.date ? 'Wiedervorlage ' + esc(deDate(l.service.date)) : 'Keine Wiedervorlage'}</div>${l.service.topic ? `<div class="meta">${esc(l.service.topic)}</div>` : ''}
        <div class="acts"><button class="mini main" data-act="l-contact">Kontakt gehabt</button></div></div>` : ''}
      ${l.stage !== 'absage' ? `<div class="card"><div class="lbl">Nächster Schritt</div>
        ${l.next.text ? `<div class="big${l.next.date && l.next.date < T ? ' red' : ''}">${esc(l.next.text)}</div><div class="meta">${l.next.date ? esc(deDate(l.next.date)) + (l.next.time ? ' · ' + esc(l.next.time) : '') : 'ohne Datum'}</div>
          <div class="acts"><button class="mini main" data-act="l-done">✓ Erledigt</button><button class="mini" data-act="l-post" data-d="1">Morgen</button><button class="mini" data-act="l-post" data-d="3">+3</button><button class="mini" data-act="l-post" data-d="7">+7</button><button class="mini" data-act="l-step">Ändern</button></div>`
          : `<div class="big ${isPipe(l) && l.stage !== 'potenzial' && !l.date ? 'gold' : 'meta'}">Kein nächster Schritt</div><div class="acts"><button class="mini main" data-act="l-step">Planen</button></div>`}</div>` : ''}
      <div class="acts flush" style="margin-top:10px"><button class="mini" data-act="l-contact">Kontakt gehabt</button><button class="mini" data-act="l-note">Notiz</button>${isPipe(l) && !l.inactive ? '<button class="mini warn" data-act="l-inactive">Inaktiv</button>' : ''}</div>
      <p class="meta" style="margin-top:10px">Letzter Kontakt: ${lc ? esc(deDate(lc)) + ' (' + esc(silentTxt(l)) + ')' : 'noch keiner'}</p>
      ${l.info ? `<h3>Kurzinfo</h3><p class="note" style="color:var(--mute);font-size:14px;margin:0">${esc(l.info)}</p>` : ''}
      <h3>Verlauf</h3>${log.length ? '<div class="logl">' + log.map(e => `<div class="${e.kind === 'plan' ? 'plan' : ''}"><span>${esc(e.date ? e.date.slice(8, 10) + '.' + e.date.slice(5, 7) + '.' : '')}</span><p style="margin:0">${esc(e.text)}</p></div>`).join('') + '</div>' : '<p class="empty">Noch kein Verlauf.</p>'}
      <div class="actions"><button class="btn" data-close>Schließen</button></div></div>`);
  }
  const back = id => `<button type="button" class="btn" data-back="${esc(id)}">Zurück</button>`;
  function bindBack(d) { d.querySelectorAll('[data-back]').forEach(b => { b.onclick = e => { e.preventDefault(); leadSheet(b.dataset.back); }; }); }
  const timeField = (name, v) => `<label class="field"><span>Uhrzeit (optional)</span><input type="time" name="${name}" value="${esc(v)}"></label>`;

  /* Nächsten Schritt setzen; afterDone = vorher wurde der alte Schritt erledigt */
  function stepForm(id, afterDone) {
    const l = lead(id); if (!l) return;
    const n = afterDone ? { text: '', date: plus(3), time: '' } : l.next;
    sheet(`<form><h2>${afterDone ? 'Erledigt ✓ – wie geht’s weiter?' : 'Nächster Schritt'}</h2><p class="meta">${esc(l.name)}${afterDone ? ' · ' + esc(l.next.text) : ''}</p>
      <label class="field" style="margin-top:12px"><span>Was ist der nächste Schritt?</span><input name="text" value="${esc(n.text)}" placeholder="z. B. Anrufen, Termin ausmachen"></label>
      ${qdField('Wann?', 'date', n.date)}${timeField('time', n.time)}
      <div class="actions">${afterDone ? '<button type="button" class="btn" data-nofollow>Kein weiterer Schritt</button>' : back(id)}<button class="btn main">Speichern</button></div>
      ${!afterDone && l.next.text ? '<div class="actions" style="margin-top:8px"><button type="button" class="btn danger" style="flex:1" data-rm>Schritt entfernen</button></div>' : ''}</form>`, d => {
      bindBack(d);
      const f = d.querySelector('form'); setTimeout(() => f.text.focus(), 250);
      const done = l2 => { if (afterDone) L.doneNext(l2); };
      const nf = d.querySelector('[data-nofollow]');
      if (nf) nf.onclick = () => { d.close(); leadDo(id, l2 => { if (!L.doneNext(l2)) return false; }, 'Erledigt ✓'); };
      const rm = d.querySelector('[data-rm]');
      if (rm) rm.onclick = () => { d.close(); leadDo(id, l2 => { if (!L.setNext(l2, '')) return false; }, 'Schritt entfernt'); };
      f.onsubmit = e => {
        e.preventDefault(); const v = formVals(f);
        if (!v.text && !afterDone) { f.text.focus(); return; }
        d.close();
        leadDo(id, l2 => { done(l2); if (v.text) L.setNext(l2, v.text, v.date, v.time); }, afterDone ? (v.text ? 'Erledigt ✓ · nächster Schritt geplant' : 'Erledigt ✓') : 'Nächster Schritt gespeichert');
      };
    });
  }
  function postpone(id, n) {
    const l = lead(id); if (!l || !l.next.text) return;
    const date = plus(n);
    leadDo(id, l2 => { if (!L.postpone(l2, n)) return false; }, 'Verschoben auf ' + when(date));
  }
  function meetForm(id) {
    const l = lead(id); if (!l) return;
    sheet(`<form><h2>${esc(meetLabel(l))}</h2><p class="meta">${esc(l.name)}</p>
      <div style="margin-top:12px">${qdField('Datum', 'date', l.date, false)}</div>${timeField('time', l.time)}
      <div class="actions">${back(id)}<button class="btn main">Speichern</button></div>
      ${l.date ? '<div class="actions" style="margin-top:8px"><button type="button" class="btn danger" style="flex:1" data-rm>Termin offen (ausgefallen)</button></div>' : ''}</form>`, d => {
      bindBack(d);
      const f = d.querySelector('form');
      const rm = d.querySelector('[data-rm]');
      if (rm) rm.onclick = () => { d.close(); leadDo(id, l2 => { const old = l2.date; if (!L.setDate(l2, '')) return false; L.addLog(l2, 'Termin ' + L.de(old) + ' ausgefallen, Termin offen', 'note'); }, 'Termin ist wieder offen'); };
      f.onsubmit = e => { e.preventDefault(); const v = formVals(f); if (!v.date) return; d.close(); leadDo(id, l2 => { if (!L.setDate(l2, v.date, v.time)) return false; }, 'Termin gespeichert'); };
    });
  }
  /* Termin hat stattgefunden → eine Stufe weiter (T1: Weg, T2: T3 oder T2+, T3: Service mit Wiedervorlage), optional gleich der nächste Termin */
  function completeForm(id) {
    const l = lead(id); if (!l) return;
    const s = l.stage, nx = L.PIPE[L.PIPE.indexOf(s) + 1];
    let extra = '';
    if (s === 't1') extra = `<div class="field"><span>Wie lief die Erstberatung?</span>${segf('via', [['persönlich', 'Persönlich'], ['website', 'Über Website']], l.t1via || 'persönlich')}</div>`;
    if (s === 't2') extra = `<div class="field"><span>Wie geht es weiter?</span>${segf('t2', [['t3', 'Weiter zu T3'], ['t2plus', 'T2+ nötig']], 't3')}</div>
      <label class="tick" data-only="t3"><input type="checkbox" name="mail"${l.mailSent ? ' checked' : ''}> Konzept-Mail ist verschickt</label>`;
    if (s === 't3') extra = `${qdField('Wiedervorlage (Service)', 'svc', L.addDays(today(), 90))}<label class="field"><span>Thema der Wiedervorlage</span><input name="topic" placeholder="z. B. Jahresgespräch"></label>`;
    const nextMeet = s !== 't3' && nx ? `<h3>Nächster Termin (${esc(L.SHORT[s === 't2' ? 't3' : nx] || '')}) – falls schon bekannt</h3>${qdField('Datum', 'date', '', true)}${timeField('time', '')}` : '';
    sheet(`<form><h2>${esc(L.MEETINGS.includes(s) ? L.SHORT[s] + ' hat stattgefunden' : 'Weiter zu ' + L.NAME[nx])}</h2><p class="meta">${esc(l.name)}</p>
      <div style="margin-top:12px">${extra}</div><div data-nm>${nextMeet}</div>
      <div class="actions">${back(id)}<button class="btn main">Speichern</button></div></form>`, d => {
      bindBack(d);
      const f = d.querySelector('form'), sg = f.querySelector('.segf[data-name="t2"]');
      if (sg) { const upd = () => { const t3 = sg.dataset.v === 't3'; f.querySelector('[data-only="t3"]').hidden = !t3; f.querySelector('[data-nm] h3').textContent = t3 ? 'Nächster Termin (T3) – falls schon bekannt' : 'Termin für T2+ – falls schon bekannt'; }; sg.addEventListener('change', upd); upd(); }
      f.onsubmit = e => {
        e.preventDefault(); const v = formVals(f), opt = {};
        if (s === 't1') opt.via = segv(f, 'via');
        if (s === 't2') { opt.t2plus = segv(f, 't2') === 't2plus'; opt.mailSent = !!f.mail && f.mail.checked; }
        if (s === 't3') { opt.serviceDate = v.svc; opt.topic = v.topic; }
        d.close();
        leadDo(id, l2 => { if (!L.complete(l2, opt)) return false; if (v.date && L.PIPE.includes(l2.stage)) L.setDate(l2, v.date, v.time); },
          s === 't3' ? 'Abgeschlossen → Service ✓' : 'Stattgefunden ✓');
      };
    });
  }
  /* Kontakt gehabt (Anruf, Nachricht): zählt als letzter Kontakt; gleich den nächsten Schritt bzw. die nächste Wiedervorlage festlegen */
  function contactForm(id) {
    const l = lead(id); if (!l) return;
    const svc = l.stage === 'service';
    sheet(`<form><h2>Kontakt gehabt</h2><p class="meta">${esc(l.name)}</p>
      <label class="field" style="margin-top:12px"><span>Was war? (optional)</span><input name="text" placeholder="z. B. Telefoniert, meldet sich Freitag"></label>
      ${svc ? qdField('Nächste Wiedervorlage', 'svc', l.service.date && l.service.date > today() ? l.service.date : L.addDays(today(), 90))
        : `<h3>Nächster Schritt</h3><label class="field"><span>Was ist der nächste Schritt?</span><input name="next" value="${esc(l.next.text)}" placeholder="z. B. Termin bestätigen"></label>${qdField('Wann?', 'date', l.next.text ? l.next.date : plus(3))}`}
      <div class="actions">${back(id)}<button class="btn main">Speichern</button></div></form>`, d => {
      bindBack(d);
      const f = d.querySelector('form');
      f.onsubmit = e => {
        e.preventDefault(); const v = formVals(f); d.close();
        leadDo(id, l2 => {
          L.contact(l2, v.text);
          if (svc) { if (v.svc !== l2.service.date) { l2.service.date = v.svc; L.addLog(l2, v.svc ? 'Neue Wiedervorlage: ' + L.de(v.svc) : 'Wiedervorlage entfernt', 'plan'); } }
          else if (v.next) L.setNext(l2, v.next, v.date, l2.next.text === v.next ? l2.next.time : '');
        }, 'Kontakt vermerkt ✓');
      };
    });
  }
  function noteForm(id) {
    const l = lead(id); if (!l) return;
    sheet(`<form><h2>Notiz</h2><p class="meta">${esc(l.name)} · keine Gesundheits-, Konto- oder Steuerdaten</p>
      <label class="field" style="margin-top:12px"><span>Notiz</span><textarea name="text" rows="3" required></textarea></label>
      <div class="actions">${back(id)}<button class="btn main">Speichern</button></div></form>`, d => {
      bindBack(d);
      const f = d.querySelector('form'); setTimeout(() => f.text.focus(), 250);
      f.onsubmit = e => { e.preventDefault(); const v = formVals(f); if (!v.text) return; d.close(); leadDo(id, l2 => { L.addLog(l2, v.text, 'note'); }, 'Notiz gespeichert'); };
    });
  }
  function inactiveForm(id) {
    const l = lead(id); if (!l) return;
    sheet(`<form><h2>Auf inaktiv setzen?</h2><p class="meta">${esc(l.name)} verschwindet aus „Heute“ und dem Rückstau. Die Stufe bleibt, du kannst jederzeit reaktivieren.</p>
      <label class="field" style="margin-top:12px"><span>Grund (optional)</span><input name="reason" placeholder="z. B. antwortet nicht seit 3 Wochen"></label>
      <div class="actions">${back(id)}<button class="btn main">Inaktiv setzen</button></div></form>`, d => {
      bindBack(d);
      const f = d.querySelector('form');
      f.onsubmit = e => { e.preventDefault(); const v = formVals(f); d.close(); leadDo(id, l2 => { if (!L.setInactive(l2, true, v.reason)) return false; }, 'Auf inaktiv gesetzt'); };
    });
  }
  function newLeadForm() {
    if (!st.l) return toast('LeadBase-Datei nicht geladen.', null, true);
    sheet(`<form><h2>Neuer Kontakt</h2>
      <label class="field" style="margin-top:12px"><span>Name</span><input name="name" required autocomplete="off"></label>
      <div class="two"><label class="field"><span>Quelle</span><input name="source" list="srcs" placeholder="z. B. Empfehlung"><datalist id="srcs">${L.SOURCES.map(s => `<option value="${esc(s)}">`).join('')}</datalist></label>
      <label class="field"><span>Stufe</span><select name="stage">${L.PIPE.map(k => `<option value="${k}"${k === 'gespraech' ? ' selected' : ''}>${esc(L.NAME[k])}</option>`).join('')}</select></label></div>
      <label class="field"><span>Kurzinfo</span><textarea name="info" rows="2" placeholder="Worum geht es? Keine sensiblen Daten."></textarea></label>
      <h3>Nächster Schritt</h3><label class="field"><span>Was ist der nächste Schritt?</span><input name="next" placeholder="z. B. Termin ausmachen"></label>${qdField('Wann?', 'date', plus(1))}
      <div class="actions"><button type="button" class="btn" data-close>Abbrechen</button><button class="btn main">Anlegen</button></div></form>`, d => {
      const f = d.querySelector('form'); setTimeout(() => f.elements.name.focus(), 250);
      f.onsubmit = e => {
        e.preventDefault(); const v = formVals(f); if (!v.name) return; d.close();
        const nid = L.uid(), n = Date.now();
        apply(FILES.l, x => {
          const nn = L.normalize(x); if (nn.leads.some(y => y.id === nid)) return false;
          const l = L.normalize({ leads: [{ id: nid, name: v.name, source: v.source, stage: v.stage, info: v.info, createdAt: n, updatedAt: n }] }).leads[0];
          L.addLog(l, 'Angelegt' + (l.source ? ' (Quelle: ' + l.source + ')' : '') + (l.stage !== 'potenzial' ? ' in ' + L.NAME[l.stage] : ''), 'step');
          if (v.next) L.setNext(l, v.next, v.date);
          nn.leads.push(l); x.version = 1; x.leads = nn.leads; x.removed = nn.removed;
        }, 'Kontakt angelegt');
      };
    });
  }

  /* ---------- Ansichten ---------- */
  function weekAhead() {
    const T = today(), end = plus(7), ev = [];
    openTodos().forEach(t => { if (t.due > T && t.due <= end) ev.push({ d: t.due, t: '', x: t.text, k: 'todo', id: t.id }); });
    if (st.l) st.l.leads.forEach(l => {
      if (l.inactive) return;
      if (isPipe(l) && l.date > T && l.date <= end) ev.push({ d: l.date, t: l.time, x: meetLabel(l) + ' · ' + l.name, k: 'meet', id: l.id });
      if (l.stage !== 'absage' && l.next.text && l.next.date > T && l.next.date <= end) ev.push({ d: l.next.date, t: l.next.time, x: l.name + ': ' + l.next.text, k: 'step', id: l.id });
      if (l.stage === 'service' && l.service.date > T && l.service.date <= end) ev.push({ d: l.service.date, t: '', x: 'Wiedervorlage · ' + l.name, k: 'svc', id: l.id });
    });
    if (!ev.length) return '<p class="empty">Nichts geplant.</p>';
    const byDay = {}; ev.forEach(e => (byDay[e.d] = byDay[e.d] || []).push(e));
    const KN = { todo: ['To-do', 'k-todo'], meet: ['Termin', ''], step: ['Schritt', 'k-step'], svc: ['Service', 'k-svc'] };
    return Object.keys(byDay).sort().map(d => `<div class="day"><b>${esc(when(d) === 'morgen' ? 'Morgen · ' + deDate(d) : deDate(d))} · ${byDay[d].length}</b>` +
      byDay[d].sort((a, b) => (a.t || '99').localeCompare(b.t || '99')).map(e => `<div class="row tap" data-act="${e.k === 'todo' ? 'open-todo' : 'open-lead'}" data-id="${esc(e.id)}"><span class="t">${esc(e.t || '')}</span><span class="tag ${KN[e.k][1]}">${KN[e.k][0]}</span><span class="x">${esc(e.x)}</span></div>`).join('') + '</div>').join('');
  }
  function zoomHtml() {
    const z = (st.c.zoom || []).filter(x => /^https:\/\//.test(x.url || ''));
    return z.length ? `<div class="zoom">${z.map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${I.video}${esc(x.name)}</a>`).join('')}</div>` : '';
  }
  function counts() {
    const g = groupTodos(openTodos()), lc = st.l ? L.calc(st.l, today()) : null, hs = habits(), w = habitWeek();
    return { g, lc, todo: g.over.length + g.today.length, over: g.over.length, lead: lc ? lc.agenda.length : 0, backlog: lc ? lc.backlog.length : 0,
      rout: openRoutines().length, hDone: hs.reduce((a, h) => a + Math.min(Number(w[h.id]) || 0, Number(h.goal) || 1), 0), hGoal: hs.reduce((a, h) => a + (Number(h.goal) || 1), 0) };
  }
  function viewHeute() {
    const k = counts(), b = st.c.board || {}, hr = now().getHours();
    const left = b.deadline ? days(today(), b.deadline) : null;
    let h = `<div class="hero"><b>${hr < 11 ? 'Guten Morgen' : hr < 17 ? 'Hallo' : 'Guten Abend'}${CFG.name ? ', ' + esc(CFG.name) : ''}</b><span>${left != null && left > 0 ? `Noch ${left} Tage bis zum Etappenziel (${esc(L.de(b.deadline))})` : esc(plain(b.headline))}</span></div>
      <div class="tiles">
        <button class="tile${k.over ? ' warn' : ''}" data-go="todos"><b>${k.todo}</b><span>To-dos fällig</span></button>
        <button class="tile${k.lead ? ' warn' : ''}" data-go="leads"><b>${k.lead}</b><span>Leads fällig</span></button>
        <button class="tile" data-go="routinen"><b>${k.rout}</b><span>Routinen offen</span></button>
        <button class="tile${k.hGoal && k.hDone >= k.hGoal ? ' good' : ''}" data-go="ziele"><b>${k.hDone}/${k.hGoal}</b><span>Wochenziele</span></button>
      </div>`;
    const zoom = zoomHtml(); if (zoom) h += `<h2>Zoom-Räume</h2>${zoom}`;
    const nothing = !k.over && !k.g.today.length && !k.lead;
    h += `<h2>Fällig</h2>`;
    if (nothing) h += '<div class="okmsg">Heute ist nichts mehr fällig ✓</div>';
    h += sec('Leads', more('ag', k.lc ? k.lc.agenda : [], agendaItem, 4), 'hl');
    h += sec('To-dos überfällig', more('ov', k.g.over, todoShort, 4), 'red', k.over > 1 ? '<button class="lnk" data-act="over-today">Alle auf heute</button>' : '');
    h += sec('To-dos heute', more('td', k.g.today, todoShort, 5), 'hl');
    if (k.backlog) h += `<h3>Rückstau <button class="lnk" data-act="go-backlog">${k.backlog} ohne nächsten Schritt ›</button></h3>`;
    const r = openRoutines();
    h += `<h2 id="routinen">Rollierende Aufgaben <small>${r.length} offen</small></h2>` + (r.length ? more('rt', r, routineItem, 4) : '<p class="empty">Nichts offen.</p>');
    h += `<h2>Wochenziele <small>KW ${isoWeek(now()).w}</small></h2>` + habitsHtml();
    h += `<h2>Nächste 7 Tage</h2>` + weekAhead();
    return h;
  }
  function viewTodos() {
    const open = openTodos();
    const f = st.todoFilter, flt = t => !f || (f === 'p1' ? (t.prio || 2) === 1 : f === 'claude' ? t.area === 'Claude' || t.by === 'claude' : t.goal === f);
    const done = st.c.todos.filter(t => t.done && t.doneAt && Date.now() - t.doneAt < 14 * 864e5).sort((a, b) => b.doneAt - a.doneAt);
    let h = `<div class="seg"><button data-act="tv" data-v="offen" class="${st.todoView === 'offen' ? 'on' : ''}">Offen <small>${open.length}</small></button><button data-act="tv" data-v="erledigt" class="${st.todoView === 'erledigt' ? 'on' : ''}">Erledigt <small>${done.length}</small></button></div>`;
    if (st.todoView === 'erledigt') return h + (done.length ? '<h3>Letzte 14 Tage</h3>' + list(done, todoItem) : '<p class="empty" style="margin-top:12px">Noch nichts erledigt.</p>');
    const chips = [['', 'Alle'], ['p1', 'Hoch']].concat(goals().map(g => [g.id, g.title])).concat(open.some(t => t.area === 'Claude' || t.by === 'claude') ? [['claude', 'Claude']] : []);
    h += `<div class="chips">${chips.map(([v, t]) => `<button data-act="tf" data-v="${esc(v)}" class="${f === v ? 'on' : ''}">${esc(t)}</button>`).join('')}</div>`;
    const g = groupTodos(open.filter(flt));
    const body = sec('Überfällig', list(g.over, todoItem), 'red', g.over.length > 1 ? '<button class="lnk" data-act="over-today">Alle auf heute</button>' : '') + sec('Heute', list(g.today, todoItem), 'hl')
      + sec('Nächste 7 Tage', list(g.week, todoItem)) + sec('Später', list(g.later, todoItem)) + sec('Ohne Datum', list(g.none, todoItem));
    return h + (body || '<p class="empty" style="margin-top:12px">Hier ist alles erledigt. Stark!</p>') + '<p class="hint">Kreis = erledigt · Text antippen = bearbeiten oder verschieben</p>';
  }
  function leadListHtml() {
    const lc = L.calc(st.l, today()), q = st.leadQ.trim().toLowerCase();
    if (q) {
      const m = st.l.leads.filter(l => [l.name, l.info, l.source, l.next.text].join(' ').toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
      return m.length ? '<h3>Treffer · ' + m.length + '</h3>' + list(m, leadItem) : '<p class="empty" style="margin-top:12px">Kein Kontakt gefunden.</p>';
    }
    const v = st.leadView;
    if (v === 'heute') {
      const meetSoon = st.l.leads.filter(l => isPipe(l) && !l.inactive && l.date > today() && l.date <= plus(7)).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
      const soon = [...new Map(meetSoon.concat(lc.upcoming).map(l => [l.id, l])).values()];
      const h = sec('Fällig', list(lc.agenda, agendaItem), 'hl') + sec('Rückstau · ohne nächsten Schritt', list(lc.backlog, backlogItem), 'gold') + sec('Demnächst (7 Tage)', list(soon, leadItem));
      return lc.agenda.length || lc.backlog.length ? h : '<div class="okmsg" style="margin-top:12px">Für heute ist alles erledigt ✓</div>' + h;
    }
    if (v === 'pipeline') {
      const act = st.l.leads.filter(l => isPipe(l) && !l.inactive);
      let h = `<div class="pipe">${L.PIPE.map(k => `<button class="stage${st.leadStage === k ? ' on' : ''}" data-act="lstage" data-v="${k}"><b>${act.filter(l => l.stage === k).length}</b><span>${esc(TAG[k])}</span></button>`).join('')}</div>`;
      for (const k of L.PIPE.slice().reverse()) {
        if (st.leadStage && st.leadStage !== k) continue;
        const arr = act.filter(l => l.stage === k).sort((a, b) => (a.date || a.next.date || '9999').localeCompare(b.date || b.next.date || '9999') || a.name.localeCompare(b.name));
        h += sec(esc(L.NAME[k]) + ' · ' + arr.length, list(arr, leadItem));
      }
      return h;
    }
    if (v === 'service') {
      const arr = st.l.leads.filter(l => l.stage === 'service').sort((a, b) => (a.service.date || '9999').localeCompare(b.service.date || '9999'));
      return sec('Service · nach Wiedervorlage', list(arr, leadItem)) || '<p class="empty" style="margin-top:12px">Noch keine Service-Kontakte.</p>';
    }
    const ina = st.l.leads.filter(l => l.inactive), abs = st.l.leads.filter(l => l.stage === 'absage');
    return (sec('Inaktiv · meldet sich gerade nicht', list(ina, leadItem)) + sec('Absagen', list(abs, leadItem))) || '<p class="empty" style="margin-top:12px">Keine inaktiven Kontakte.</p>';
  }
  function viewLeads() {
    if (!st.l) return '<p class="empty">LeadBase-Datei nicht gefunden.</p>';
    const lc = L.calc(st.l, today());
    const n = { heute: lc.agenda.length + lc.backlog.length, pipeline: lc.active, service: st.l.leads.filter(l => l.stage === 'service').length, inaktiv: lc.inactive.length };
    return `<input class="search" type="search" id="lq" placeholder="Kontakt suchen …" value="${esc(st.leadQ)}" autocomplete="off">
      <div class="seg">${[['heute', 'Heute'], ['pipeline', 'Pipeline'], ['service', 'Service'], ['inaktiv', 'Inaktiv']].map(([k, t]) => `<button data-act="lv" data-v="${k}" class="${st.leadView === k ? 'on' : ''}">${t}${n[k] ? ` <small>${n[k]}</small>` : ''}</button>`).join('')}</div>
      <div id="leadlist">${leadListHtml()}</div>`;
  }
  const subPct = (s, v) => s.type === 'check' ? (v ? 1 : 0) : (Number(s.target) ? Math.max(0, Math.min(1, (Number(v) || 0) / Number(s.target))) : 0);
  function viewZiele() {
    const b = st.c.board || {}, subs = (st.c.progress && st.c.progress.subs) || {}, left = b.deadline ? days(today(), b.deadline) : null;
    let h = `<div class="hero"><b>${esc(plain(b.headline) || 'Meine Ziele')}</b>${left != null ? `<span>${left > 0 ? 'Noch ' + left + ' Tage bis ' + esc(L.de(b.deadline)) : 'Etappenziel erreicht'}</span>` : ''}</div>`;
    if (b.whyText) h += `<p class="why">${esc(b.whyText)}</p>`;
    h += `<h2>Wochenziele <small>KW ${isoWeek(now()).w}</small></h2>` + habitsHtml();
    h += '<h2>Ziele</h2><div class="list">' + goals().map(g => {
      const ss = g.subs || [], pct = ss.length ? ss.reduce((a, s) => a + subPct(s, subs[s.id]), 0) / ss.length : 0;
      return `<div class="goal"><div class="ghead"><b>${esc(g.title)}</b><span class="meta">${Math.round(pct * 100)} %</span></div>${g.why ? `<div class="meta">${esc(g.why)}</div>` : ''}
        <div class="bar"><i style="width:${Math.round(pct * 100)}%"></i></div>
        <ul class="subs">${ss.map(s => { const v = subs[s.id], on = subPct(s, v) >= 1;
          return `<li class="tap${on ? ' on' : ''}" data-act="${s.type === 'check' ? 'sub' : 'subval'}" data-id="${esc(s.id)}"><i>${on ? '✓' : ''}</i><span>${esc(s.text)}</span>${s.type === 'value' ? `<span class="v">${v != null && v !== '' ? esc(Number(v).toLocaleString('de-DE')) : '–'} / ${esc(Number(s.target || 0).toLocaleString('de-DE'))} ${esc(s.unit || '')}</span>` : ''}</li>`; }).join('')}</ul></div>`;
    }).join('') + '</div><p class="hint">Teilziel antippen = abhaken bzw. Wert eintragen</p>';
    return h;
  }
  function subToggle(id) {
    const cur = !!((st.c.progress || {}).subs || {})[id];
    apply(FILES.c, d => { d.progress = d.progress || {}; d.progress.subs = d.progress.subs || {}; d.progress.subs[id] = !cur; }, cur ? 'Teilziel wieder offen' : 'Teilziel erreicht ✓');
  }
  function subValForm(id) {
    const s = goals().flatMap(g => g.subs || []).find(x => x.id === id); if (!s) return;
    const v = ((st.c.progress || {}).subs || {})[id];
    sheet(`<form><h2>${esc(s.label || 'Aktueller Wert')}</h2><p class="meta">${esc(s.text)}</p>
      <label class="field" style="margin-top:12px"><span>Wert (Ziel: ${esc(Number(s.target || 0).toLocaleString('de-DE'))} ${esc(s.unit || '')})</span><input name="v" type="number" inputmode="decimal" step="any" min="0" value="${esc(v ?? '')}"></label>
      <div class="actions"><button type="button" class="btn" data-close>Abbrechen</button><button class="btn main">Speichern</button></div></form>`, d => {
      const f = d.querySelector('form'); setTimeout(() => f.v.focus(), 250);
      f.onsubmit = e => { e.preventDefault(); const val = f.v.value === '' ? '' : Number(f.v.value); d.close();
        apply(FILES.c, x => { x.progress = x.progress || {}; x.progress.subs = x.progress.subs || {}; x.progress.subs[id] = val; }, 'Gespeichert'); };
    });
  }
  function viewMehr() {
    let h = '';
    const zoom = zoomHtml(); if (zoom) h += `<h2>Zoom-Räume</h2>${zoom}`;
    const groups = (st.c.groups || []).map(g => [g, (g.links || []).filter(l => /^https?:\/\//.test(l.url || ''))]).filter(([, ls]) => ls.length);
    if (groups.length) h += '<h2>Links aus dem Cockpit</h2>' + groups.map(([g, ls]) => `<details class="grp" style="--gc:${esc(/^#[0-9a-f]{6}$/i.test(g.color || '') ? g.color : '#2ec5ff')}"><summary><i></i>${esc(g.name)}<small>${ls.length}</small></summary>
      <div class="links">${ls.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener"><span>${esc(l.name)}</span>${I.ext}</a>`).join('')}</div></details>`).join('');
    if (st.h) {
      const k = H.calc(st.h);
      const pays = st.h.payments.filter(p => !p.done).sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999')).slice(0, 6);
      h += `<h2>Haushalt</h2><div class="kpis">
        <div class="kpi"><span>Einnahmen / Monat</span><b>${euro(k.incomeMonth)}</b></div><div class="kpi"><span>Kosten / Monat</span><b>${euro(k.costMonth)}</b></div>
        <div class="kpi"><span>Überschuss / Monat</span><b class="${k.balance < 0 ? 'red' : 'ok'}">${euro(k.balance)}</b></div><div class="kpi"><span>Nettovermögen</span><b>${euro(k.net)}</b></div>
        <div class="kpi"><span>Liquide</span><b class="${k.liquid < k.reserve ? 'red' : 'ok'}">${euro(k.liquid)}</b></div><div class="kpi"><span>Notfallrücklage (Ziel)</span><b>${euro(k.reserve)}</b></div></div>
        ${pays.length ? '<h3>Anstehende Zahlungen</h3><div class="list">' + pays.map(p => `<div class="item"><div class="body"><div class="tx">${esc(p.name)} · ${euro(H.num(p.amount))}</div><div class="meta">${p.date ? esc(when(p.date)) : 'Datum offen'}${p.notes ? ' · ' + esc(p.notes) : ''}</div></div></div>`).join('') + '</div>' : ''}
        <p class="hint">Ändern im Cockpit am PC oder über Claude.</p>`;
    }
    h += `<h2>App</h2><div class="links">${CFG.chatUrl ? `<a href="${esc(CFG.chatUrl)}" target="_blank" rel="noopener"><span>Claude-Chat öffnen</span>${I.ext}</a>` : ''}
      <a href="#" data-act="logout"><span>Abmelden</span></a></div>
      <p class="foot">Stand ${st.loadedAt ? esc(new Date(st.loadedAt).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })) : '–'} · Nach unten ziehen = aktualisieren</p>`;
    return h;
  }

  /* ---------- Darstellung ---------- */
  function renderHead() {
    $('#title').textContent = TITLES[st.tab];
    const d = now().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
    const t = st.loadedAt ? new Date(st.loadedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
    $('#sub').innerHTML = esc(d) + (t ? (st.err ? ` · <span class="off">offline, Stand ${esc(t)}</span>` : ' · Stand ' + esc(t)) : '');
  }
  function render() {
    if (!st.c) return;
    const views = { heute: viewHeute, todos: viewTodos, leads: viewLeads, ziele: viewZiele, mehr: viewMehr };
    renderHead();
    $('#main').innerHTML = (D.LOKAL ? '<p class="testmode">Testmodus: Daten vom PC, Änderungen werden nicht gespeichert.</p>' : '') + views[st.tab]();
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    const k = counts();
    $('[data-dot="todos"]').textContent = k.todo || ''; $('[data-dot="leads"]').textContent = k.lead || '';
    $('#tabs').hidden = false; $('#fab').hidden = !['heute', 'todos', 'leads'].includes(st.tab);
    $('#fab').setAttribute('aria-label', st.tab === 'leads' ? 'Neuer Kontakt' : 'Neues To-do');
    const q = $('#lq'); if (q) q.oninput = () => { st.leadQ = q.value; $('#leadlist').innerHTML = leadListHtml(); };
  }
  function goTab(t, anchor) {
    $('#toast').hidden = true; st.tab = t; localStorage.setItem('tk-handy-tab', t); render();
    if (anchor) { const el = document.getElementById(anchor); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; } }
    scrollTo(0, 0);
  }
  function showLogin(msg) {
    $('#tabs').hidden = true; $('#fab').hidden = true; $('#title').textContent = 'Cockpit'; $('#sub').textContent = '';
    $('#main').innerHTML = `<div class="login"><img src="lib/tk-icon.png" alt=""><h2>Cockpit</h2><p>Melde dich mit deinem Microsoft-Konto an.<br>Die App liest dann deine Cockpit-Dateien aus dem OneDrive.</p>
      ${msg ? `<p class="red">${esc(msg)}</p>` : ''}<button class="btn main" id="login">Mit Microsoft anmelden</button></div>`;
    $('#login').onclick = () => D.login().catch(e => showLogin(e.message));
  }

  /* ---------- Ereignisse ---------- */
  document.addEventListener('click', e => {
    const tab = e.target.closest('#tabs button');
    if (tab) { goTab(tab.dataset.tab); return; }
    const go = e.target.closest('[data-go]');
    if (go) { const g = go.dataset.go; if (g === 'routinen') { const el = document.getElementById('routinen'); if (el) el.scrollIntoView({ behavior: 'smooth' }); } else { if (g === 'leads') { st.leadView = 'heute'; st.leadQ = ''; } if (g === 'todos') { st.todoView = 'offen'; st.todoFilter = ''; } goTab(g); } return; }
    const a = e.target.closest('[data-act]'); if (!a) return;
    const act = a.dataset.act;
    const todo = a.closest('[data-todo]'), rt = a.closest('[data-routine]'), hb = a.closest('[data-habit]'), ld = a.closest('[data-lead]');
    const lid = ld && ld.dataset.lead;
    const inSheet = !!a.closest('dialog');
    const L_ACTS = { lead: leadSheet, 'l-done': id => stepForm(id, true), 'l-step': id => stepForm(id, false), 'l-meet': meetForm, 'l-complete': completeForm,
      'l-contact': contactForm, 'l-note': noteForm, 'l-inactive': inactiveForm };
    if (act === 'toggle' && todo) toggleTodo(todo.dataset.todo);
    else if (act === 'edit' && todo) todoDialog(todo.dataset.todo);
    else if (act === 'rdone' && rt) routineDone(rt.dataset.routine);
    else if (act === 'habit' && hb) tickHabit(hb.dataset.habit, Number(a.dataset.i));
    else if (L_ACTS[act] && lid) L_ACTS[act](lid);
    else if (act === 'l-post' && lid) { if (inSheet) dlg().close(); postpone(lid, Number(a.dataset.d)); }
    else if (act === 'l-wake' && lid) { dlg().close(); leadDo(lid, l2 => { if (!L.setInactive(l2, false)) return false; }, 'Reaktiviert'); }
    else if (act === 'open-todo') todoDialog(a.dataset.id);
    else if (act === 'open-lead') leadSheet(a.dataset.id);
    else if (act === 'over-today') overdueToToday();
    else if (act === 'go-backlog') { st.leadView = 'heute'; st.leadQ = ''; goTab('leads'); }
    else if (act === 'more') { st.open[a.dataset.v] = true; render(); }
    else if (act === 'tv') { st.todoView = a.dataset.v; render(); }
    else if (act === 'tf') { st.todoFilter = a.dataset.v; render(); }
    else if (act === 'lv') { st.leadView = a.dataset.v; st.leadQ = ''; st.leadStage = ''; render(); }
    else if (act === 'lstage') { st.leadStage = st.leadStage === a.dataset.v ? '' : a.dataset.v; render(); }
    else if (act === 'sub') subToggle(a.dataset.id);
    else if (act === 'subval') subValForm(a.dataset.id);
    else if (act === 'logout') { e.preventDefault(); if (confirm('Abmelden? Der gespeicherte Stand auf dem Handy wird gelöscht.')) { D.logout(); localStorage.removeItem(CACHE); st.c = null; showLogin(); } }
  });
  $('#fab').onclick = () => st.tab === 'leads' ? newLeadForm() : todoDialog(null);
  if (CFG.chatUrl) { $('#chat').href = CFG.chatUrl; $('#chat').hidden = false; }
  $('#reload').onclick = () => loadAll();
  const idle = () => !document.hidden && st.c && !dlg().open && !(document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName));
  document.addEventListener('visibilitychange', () => { if (idle() && Date.now() - st.loadedAt > 20000) loadAll(true); });
  window.addEventListener('online', () => { if (st.c) loadAll(true); });
  setInterval(() => { if (idle()) loadAll(true); }, 60000);
  /* Nach unten ziehen = aktualisieren */
  (() => {
    const p = $('#ptr'); let y0 = null, dy = 0;
    addEventListener('touchstart', e => { y0 = scrollY <= 0 && !dlg().open && st.c ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
    addEventListener('touchmove', e => { if (y0 == null) return; dy = e.touches[0].clientY - y0; if (dy <= 0) { p.style.opacity = 0; return; } const m = Math.min(dy / 2, 70); p.style.opacity = Math.min(1, dy / 120); p.style.transform = `translateY(${m - 50}px) rotate(${dy * 2}deg)`; }, { passive: true });
    addEventListener('touchend', () => { if (y0 != null && dy > 130) loadAll(); y0 = null; p.style.opacity = 0; p.style.transform = ''; }, { passive: true });
  })();
  if ('serviceWorker' in navigator && !D.LOKAL && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

  (async () => {
    try { await D.handleRedirect(); } catch (e) { return showLogin(e.message); }
    if (!(await D.signedIn())) return showLogin();
    if (!D.LOKAL && loadCache()) { st.err = false; render(); }
    loadAll();
  })();
  window.__handy = { st, render, goTab }; // nur zum Testen
})();
