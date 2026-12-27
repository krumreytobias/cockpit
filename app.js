/* Handy-Cockpit: Ansichten und Bedienung. Daten liest/schreibt daten.js (OneDrive), Logik kommt aus lib/ (wie im Cockpit).
   Aufbau: Heute (Tagesliste zum Abhaken wie am PC) · To-dos · Leads (Kunden und Partner-Pipeline, bearbeitbar wie am PC) · Ziele · Haushalt (ansehen, Zahlungen als bezahlt abhaken) · Mehr (Zoom, Links, Zahl am App-Symbol).
   Der letzte Stand liegt im Handy-Speicher (tk-handy-cache), damit die App sofort etwas zeigt und dann nachlädt. */
(function () {
  'use strict';
  const R = window.Rhythmus, HR = window.HeuteRegeln, L = window.Leads, P = window.Partner, H = window.Haushalt, D = window.Daten, CFG = window.HANDY_CONFIG || {};
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const FILES = { c: 'cockpit-daten.json', l: 'leadbase-daten.json', h: 'haushalt-daten.json', p: 'partner-daten.json' };
  const CACHE = 'tk-handy-cache';
  const TITLES = { heute: 'Heute', todos: 'To-dos', leads: 'Leads', ziele: 'Ziele', haushalt: 'Haushalt', mehr: 'Mehr' };
  const st = { tab: 'heute', // die App öffnet immer mit Heute (Entscheidung von Tobias, 22.12.2026)
   
    c: null, l: null, h: null, p: null, note: null /* Tagesziele aus der Tagesnotiz: { tag, ziele } */, loadedAt: 0, busy: false, err: false, part: [], lost: [], todoView: 'offen', todoFilter: '', todoQ: '', leadView: 'heute', leadStage: '', leadQ: '', open: {},
    leadMode: localStorage.getItem('tk-handy-leadmode') === 'partner' ? 'partner' : 'kunden', pView: 'heute', pStage: '', pQ: '',
    hhView: 'overview', hhFilter: 'all', hhQ: '' };
  const PRIO = { 1: 'hoch', 2: 'mittel', 3: 'niedrig' };
  const TAG = { potenzial: 'Pot.', gespraech: 'Gespr.', t0: 'T0', t1: 'T1', t2: 'T2', t3: 'T3', service: 'Service', absage: 'Absage' };
  const I = {
    tray: '<svg viewBox="0 0 24 24"><path d="M4 13.5l2.5-8h11l2.5 8V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M4 13.5h4.5l1.2 2.5h4.6l1.2-2.5H20"/></svg>',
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
  const plain = s => String(s || '').replace(/\*/g, '').replace(/\n/g, ' ');
  const goals = () => (st.c && st.c.board && st.c.board.goals) || [];
  const goalName = id => (goals().find(g => g.id === id) || {}).title || '';
  const isoWeek = d => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return { y: t.getUTCFullYear(), w: Math.ceil(((t - y0) / 864e5 + 1) / 7) }; };
  const WK = () => { const w = isoWeek(now()); return w.y + '-W' + w.w; };
  const clone = x => JSON.parse(JSON.stringify(x));
  const isToday = ts => !!ts && R.key(new Date(ts)) === today();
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
  function saveCache() { try { localStorage.setItem(CACHE, JSON.stringify({ c: st.c, l: st.l, h: st.h, p: st.p, n: st.note, at: st.loadedAt })); } catch (e) { /* Speicher voll: dann eben ohne */ } }
  function loadCache() {
    try { const x = JSON.parse(localStorage.getItem(CACHE)); if (!x || !x.c) return false; st.c = x.c; st.l = x.l; st.h = x.h; st.p = x.p || null; st.note = x.n || null; st.loadedAt = x.at || 0; return true; } catch (e) { return false; }
  }
  const KEY = { [FILES.c]: 'c', [FILES.l]: 'l', [FILES.h]: 'h', [FILES.p]: 'p' };
  const LABEL = { l: 'Leads', h: 'Haushalt', p: 'Partner' };
  const norm = (key, d) => key === 'l' ? L.normalize(d) : key === 'p' ? P.normalize(d) : key === 'h' ? H.normalize(d) : d;
  /* Tagesziele direkt aus der heutigen Tagesnotiz, damit sie auch ohne laufenden PC stimmen. Nicht lesbar: letzter Stand bleibt. */
  async function loadNote() {
    const T = today();
    try { const t = await D.note('Obsidian Vault/50 Tagesnotizen/' + T + '.md'); return { tag: T, ziele: t == null ? null : HR.ziele(t) }; }
    catch (e) { if (e.login) throw e; return st.note; }
  }
  async function loadAll(quiet) {
    if (st.busy) return;
    st.busy = true; if (!quiet) $('#reload').classList.add('spin');
    try {
      if (waiting()) { await Promise.all(Object.values(FILES).map(flush)); if (waiting()) return; } // erst speichern, was noch wartet
      const s0 = seq;
      /* Fehlt nur eine Nebendatei, bleibt deren letzter Stand stehen (statt „nicht gefunden“) */
      const soft = f => D.load(f).then(x => x || { missing: true }).catch(e => { if (e.login) throw e; return { error: e }; });
      const [note, ...got] = await Promise.all([loadNote(), ...[FILES.c, FILES.l, FILES.h, FILES.p].map(soft)]), c = got[0];
      if (c.error) throw c.error;
      if (c.missing) throw new Error('Die Datei cockpit-daten.json wurde im OneDrive nicht gefunden.');
      if (seq !== s0 || running()) return; // inzwischen wurde etwas abgehakt: das Speichern liefert den frischen Stand
      st.c = c.data; st.c.todos = st.c.todos || []; st.c.routines = st.c.routines || []; st.part = []; st.note = note;
      ['l', 'h', 'p'].forEach((k, i) => { const g = got[i + 1]; if (g.error) st.part.push(LABEL[k]); else st[k] = g.missing ? null : norm(k, g.data); });
      st.loadedAt = Date.now(); st.err = false;
      if (!D.LOKAL) saveCache();
      render();
    } catch (e) {
      if (e.login) return showLogin();
      st.err = true; if (st.c) renderHead(); else showRetry(e.message);
      if (!quiet && st.c) toast(e.net ? 'Kein Internet. Du siehst den letzten Stand.' : e.message, null, true);
    } finally { st.busy = false; $('#reload').classList.remove('spin'); }
  }
  /* Ändern: sofort anzeigen und melden, dann im OneDrive speichern (dort frisch geladen, nur die eigenen Änderungen angewendet).
     Je Datei läuft immer nur ein Speichern; schnelle Haken hintereinander werden zusammen gespeichert. Ohne Empfang warten sie, solange die App offen ist. */
  const wait = { c: [], l: [], h: [], p: [] }, runs = {}, LOST = 'tk-handy-wartet';
  let seq = 0;
  const waiting = () => Object.values(wait).reduce((n, a) => n + a.length, 0);
  const running = () => Object.values(runs).some(Boolean);
  function noteWaiting() { // falls die App vorher geschlossen wird: beim nächsten Start ehrlich sagen, was fehlt
    if (D.LOKAL) return;
    const t = Object.values(wait).flat().map(j => j.msg).filter(Boolean);
    try { if (waiting()) localStorage.setItem(LOST, JSON.stringify(t)); else localStorage.removeItem(LOST); } catch (e) { /* Speicher voll */ }
  }
  function apply(file, mutate, msg, undo, label) {
    const key = KEY[file];
    if (!st[key]) return toast('Datei nicht geladen.', null, true);
    mutate(st[key]); wait[key].push({ mutate, msg: label || msg || '' }); seq++; noteWaiting();
    render(); if (msg) toast(msg, undo);
    flush(file);
  }
  async function flush(file) {
    const key = KEY[file]; if (runs[key] || !wait[key].length) return;
    runs[key] = true;
    try {
      while (wait[key].length) {
        const batch = wait[key].slice();
        const r = await D.change(file, d => batch.map(j => j.mutate(d) !== false).some(Boolean));
        wait[key].splice(0, batch.length); noteWaiting();
        if (r.data) { const nd = norm(key, r.data); wait[key].forEach(j => j.mutate(nd)); st[key] = nd; }
        if (!r.lokal) { st.err = false; if (!waiting()) saveCache(); }
      }
    } catch (e) {
      if (e.login) return showLogin('Bitte neu anmelden, die letzte Änderung ist noch nicht gespeichert.');
      if (e.net) st.err = true;
      else { wait[key] = []; noteWaiting(); toast('Nicht gespeichert: ' + e.message, null, true); setTimeout(() => loadAll(true), 50); }
    } finally { runs[key] = false; if ($('#login') == null) render(); }
  }
  /* Einen Kontakt auf einen gemerkten Stand zurücksetzen (Rückgängig); neuere Verlaufseinträge gelten als gelöscht */
  function restore(file, box, copy) {
    apply(file, d => {
      const n = norm(KEY[file], d), i = n ? n[box].findIndex(x => x.id === copy.id) : -1; if (i < 0) return false;
      const back = clone(copy); n[box][i].log.forEach(e => { if (!back.log.some(x => x.id === e.id)) n.removed[e.id] = Date.now(); });
      back.updatedAt = Date.now(); n[box][i] = back; d.version = 1; d[box] = n[box]; d.removed = n.removed;
    });
  }
  function todosRestore(copies) {
    if (!copies.length) return;
    apply(FILES.c, d => { let n = 0; copies.forEach(c => { const i = (d.todos || []).findIndex(t => t.id === c.id); if (i >= 0) { d.todos[i] = { ...clone(c), updatedAt: Date.now() }; n++; } }); return n > 0; });
  }
  /* Ein Lead ändern: Datei normalisieren, Änderung anwenden, updatedAt setzen (das Cockpit am PC führt je Kontakt nach updatedAt zusammen).
     Verknüpfte To-dos ziehen mit: o.done = Schritt erledigt, sonst folgen sie dem geänderten Schritt; o.solo = To-dos nicht anfassen.
     Liefert die Rückgängig-Funktion. */
  function leadDo(id, fn, msg, o = {}) {
    const l = lead(id); if (!l) return () => {};
    const copy = clone(l), old = copy.next, tds = o.solo ? [] : clone(st.c.todos.filter(t => !t.done && t.lead === id));
    const undo = () => { restore(FILES.l, 'leads', copy); todosRestore(tds); toast('Zurückgenommen'); };
    if (o.done) linkedDone(l);
    apply(FILES.l, d => {
      const n = L.normalize(d); const x = n && n.leads.find(y => y.id === id); if (!x) return false;
      if (fn(x) === false) return false;
      x.updatedAt = Date.now(); d.version = 1; d.leads = n.leads; d.removed = n.removed;
    }, msg, undo, msg && msg + ' (' + copy.name + ')');
    if (!o.done && !o.solo) linkedFollow(id, old);
    return undo;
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
  const aufgaben = () => st.c.todos.filter(HR.aufgabe); // ohne die Notizen im Eingang
  const openTodos = () => aufgaben().filter(t => !t.done);
  /* Eingang: ein Satz, den Claude im nächsten Check-up verteilt (Regeln in lib/heute-rechnen.js) */
  function eingangSheet(id) {
    const t = id ? st.c.todos.find(x => x.id === id) : null;
    sheet(`<form><h2>${t ? 'Notiz im Eingang' : 'Eingang'}</h2>
      <label class="field"><span>Was geht dir durch den Kopf? Claude verteilt es im nächsten Check-up.</span><textarea name="text" required rows="5" maxlength="1500" placeholder="Tippen oder über das Mikrofon der Tastatur diktieren">${esc(t ? t.text : '')}</textarea></label>
      <p class="foot" style="margin-top:0;text-align:left">Nichts Sensibles von Mandanten (Gesundheit, Konto, Steuer).</p>
      <div class="actions">${t ? '<button type="button" class="btn danger" data-del>Verwerfen</button>' : ''}<button type="button" class="btn" data-close>Abbrechen</button><button class="btn main">${t ? 'Speichern' : 'Ablegen'}</button></div></form>`, d => {
      const f = d.querySelector('form'), del = f.querySelector('[data-del]'); f.text.focus();
      const weg = i => x => { const n = x.todos.length; x.todos = x.todos.filter(y => y.id !== i); if (x.todos.length === n) return false; x.removed = x.removed || {}; x.removed[i] = Date.now(); };
      const da = c => x => { if (x.todos.some(y => y.id === c.id)) return false; if (x.removed) delete x.removed[c.id]; x.todos.push({ ...c, updatedAt: Date.now() }); };
      if (del) del.onclick = () => { const c = clone(t); d.close(); apply(FILES.c, weg(id), 'Verworfen', () => apply(FILES.c, da(c), 'Wieder da')); };
      f.onsubmit = e => {
        e.preventDefault(); const text = f.text.value.trim(); if (!text) return; d.close();
        if (t) return apply(FILES.c, x => { const y = x.todos.find(z => z.id === id); if (!y) return false; y.text = text; y.updatedAt = Date.now(); }, 'Gespeichert');
        const n = Date.now(), nt = HR.neuerEingang(text, 'm' + n.toString(36), n);
        apply(FILES.c, da(nt), 'Abgelegt ✓', () => apply(FILES.c, weg(nt.id), 'Zurückgenommen'), 'Eingang: ' + text.slice(0, 40));
      };
    });
  }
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
    const meta = [t.due ? (t.due < T && !t.done ? `<span class="red">${esc(when(t.due))}</span>` : esc(when(t.due))) : '', esc(t.area), esc(goalName(t.goal)), t.lead && lead(t.lead) ? '<span class="cy">' + esc(lead(t.lead).name) + '</span>' : ''].filter(Boolean).join(' · ');
    return `<div class="item${t.done ? ' done' : ''}" data-todo="${esc(t.id)}"><button class="check p${t.prio || 2}${t.done ? ' on' : ''}" data-act="toggle" aria-label="erledigt">${I.check}</button>
      <div class="body tap" data-act="edit"><div class="tx">${esc(t.text)}</div>${meta ? `<div class="meta">${meta}</div>` : ''}${t.notes && compact !== true ? `<div class="note clamp">${esc(t.notes)}</div>` : ''}</div></div>`;
  };
  function toggleTodo(id) {
    const t0 = st.c.todos.find(t => t.id === id); if (!t0) return;
    const to = !t0.done, t1 = clone(t0);
    const set = v => d => { const t = (d.todos || []).find(x => x.id === id); if (!t) return false; t.done = v; t.doneAt = v ? Date.now() : 0; t.updatedAt = Date.now(); };
    /* Verknüpfter Kontakt (todo.lead): einmal abhaken gilt für beide, siehe lib/leads-rechnen.js */
    const l = to && t0.lead ? lead(t0.lead) : null, copy = l ? clone(l) : null;
    const undo = () => { apply(FILES.c, set(!to), 'Zurückgenommen'); if (copy) restore(FILES.l, 'leads', copy); };
    if (l) leadDo(l.id, l2 => { L.todoDone(l2, t1); }, '', { solo: true });
    apply(FILES.c, set(to), to ? 'Erledigt ✓' + (l ? ' (auch bei ' + l.name + ')' : '') : 'Wieder offen', undo, (to ? 'Erledigt: ' : 'Wieder offen: ') + t0.text);
    if (l && L.needsStep(lead(l.id))) stepForm(l.id, { text: t0.text, undo });
  }
  /* Auf einen Tag verschieben (einzeln oder „Alle auf heute“); ist das To-do der nächste Schritt eines Kontakts, wandert der mit */
  function moveTodos(ids, date, msg) {
    const tds = st.c.todos.filter(t => ids.includes(t.id) && !t.done); if (!tds.length) return;
    const copies = clone(tds), leads = tds.map(t => t.lead && lead(t.lead)).filter((l, i) => l && L.sameStep(tds[i], l) && l.next.date !== date).map(clone);
    apply(FILES.c, d => { let n = 0; (d.todos || []).forEach(t => { if (ids.includes(t.id) && !t.done) { t.due = date; t.updatedAt = Date.now(); n++; } }); return n > 0; },
      msg, () => { todosRestore(copies); leads.forEach(l => restore(FILES.l, 'leads', l)); toast('Zurückgenommen'); });
    leads.forEach(l => leadDo(l.id, l2 => L.postpone(l2, date), '', { solo: true }));
  }
  /* Schritt beim Kontakt erledigt: verknüpfte To-dos mit abhaken. Schritt geändert: To-dos folgen. (vor bzw. nach der Änderung aufrufen) */
  function linkedDone(l) {
    const ids = L.stepTodos(st.c.todos, l).map(t => t.id); if (!ids.length) return;
    apply(FILES.c, d => { let n = 0; (d.todos || []).forEach(t => { if (ids.includes(t.id) && !t.done) { t.done = true; t.doneAt = t.updatedAt = Date.now(); n++; } }); if (!n) return false; });
  }
  function linkedFollow(id, old) {
    const l = lead(id); if (!l || !st.c.todos.some(t => !t.done && t.lead === id && t.leadStep && t.leadStep === old.text)) return;
    const now2 = clone(l); apply(FILES.c, d => { if (!L.syncTodos(d.todos, now2, old).length) return false; });
  }
  function overdueToToday() {
    const ids = groupTodos(openTodos()).over.map(t => t.id);
    moveTodos(ids, today(), ids.length + (ids.length === 1 ? ' Aufgabe' : ' Aufgaben') + ' auf heute gelegt');
  }
  function todoDialog(id) {
    const t = id ? st.c.todos.find(x => x.id === id) : null;
    const v = t || { text: '', prio: 2, due: st.tab === 'heute' ? today() : '', area: '', goal: '', notes: '' };
    const areas = [...new Set(aufgaben().map(x => x.area).filter(Boolean))].sort();
    sheet(`<form><h2>${t ? 'To-do bearbeiten' : 'Neues To-do'}</h2>
      <label class="field"><span>Was ist zu tun?</span><textarea name="text" required rows="2">${esc(v.text)}</textarea></label>
      ${qdField('Fällig', 'due', v.due)}
      <div class="field"><span>Priorität</span>${segf('prio', [[1, 'hoch'], [2, 'mittel'], [3, 'niedrig']], v.prio || 2)}</div>
      <div class="two"><label class="field"><span>Bereich</span><input name="area" list="areas" value="${esc(v.area)}"><datalist id="areas">${areas.map(a => `<option value="${esc(a)}">`).join('')}</datalist></label>
      <label class="field"><span>Ziel</span><select name="goal"><option value="">–</option>${goals().map(g => `<option value="${esc(g.id)}"${g.id === v.goal ? ' selected' : ''}>${esc(g.title)}</option>`).join('')}</select></label></div>
      ${st.l ? `<label class="field"><span>Kontakt in der LeadBase (einmal abhaken gilt für beide)</span><select name="lead"><option value="">Kein Kontakt</option>${st.l.leads.filter(l => l.id === v.lead || l.stage !== 'absage').sort((a, b) => a.name.localeCompare(b.name, 'de')).map(l => `<option value="${esc(l.id)}"${l.id === v.lead ? ' selected' : ''}>${esc(l.name)}${l.next.text ? ': ' + esc(l.next.text.slice(0, 40)) : ''}</option>`).join('')}</select></label>` : ''}
      <label class="field"><span>Notiz</span><textarea name="notes" rows="2">${esc(v.notes)}</textarea></label>
      <div class="actions">${t ? '<button type="button" class="btn danger" data-del>Löschen</button>' : ''}<button type="button" class="btn" data-close>Abbrechen</button><button class="btn main">Speichern</button></div></form>`, d => {
      const f = d.querySelector('form');
      if (!t) setTimeout(() => f.text.focus(), 250);
      const del = f.querySelector('[data-del]');
      if (del) del.onclick = () => {
        if (!confirm('Dieses To-do löschen?')) return;
        d.close(); const gone = clone(t);
        apply(FILES.c, x => { const before = (x.todos || []).length; x.todos = (x.todos || []).filter(y => y.id !== id); if (x.todos.length === before) return false; x.removed = x.removed || {}; x.removed[id] = Date.now(); }, 'Gelöscht',
          () => apply(FILES.c, x => { if (x.todos.some(y => y.id === id)) return false; if (x.removed) delete x.removed[id]; x.todos.unshift({ ...gone, updatedAt: Date.now() }); }, 'Wieder da'));
      };
      f.onsubmit = e => {
        e.preventDefault();
        const fv = formVals(f); if (!fv.text) return;
        const vals = { text: fv.text, prio: Number(segv(f, 'prio')) || 2, due: fv.due, area: fv.area, goal: fv.goal, notes: fv.notes };
        d.close();
        const link = 'lead' in fv && fv.lead !== (v.lead || '') ? { l: clone(lead(fv.lead) || null) } : null; // Verknüpfung geändert
        if (t) {
          const l = !link && t.lead && lead(t.lead), follow = l && vals.due && L.sameStep(t, l) && l.next.date !== vals.due;
          apply(FILES.c, x => { const y = (x.todos || []).find(z => z.id === id); if (!y) return false; Object.assign(y, vals, { updatedAt: Date.now() }); if (link) L.linkTodo(y, link.l); }, 'Gespeichert');
          if (follow) leadDo(l.id, l2 => L.postpone(l2, vals.due), '', { solo: true });
        }
        else {
          const n = Date.now(), nt = { id: 'm' + n.toString(36), ...vals, done: false, doneAt: 0, createdAt: n, updatedAt: n, by: '' }; if (link) L.linkTodo(nt, link.l);
          apply(FILES.c, x => { x.todos = x.todos || []; if (x.todos.some(y => y.id === nt.id)) return false; const y = { ...nt }; if (!y.due) y.order = Math.max(0, ...x.todos.map(z => Number(z.order) || 0)) + 1; x.todos.unshift(y); }, 'To-do angelegt');
        }
      };
    });
  }

  /* ---------- Rollierende Aufgaben und Wochenziele ---------- */
  const rank = { overdue: 0, due: 1, ok: 2 };
  const paused = t => /PAUSIERT/i.test(t.notes || ''); // pausierte Routinen zählen nicht (wie am PC)
  const openRoutines = () => st.c.routines.filter(t => !paused(t)).map(t => [t, R.status(t, now())]).filter(([, s]) => s.state !== 'ok')
    .sort(([a, x], [b, y]) => rank[x.state] - rank[y.state] || y.late - x.late || (a.prio || 2) - (b.prio || 2));
  function routineSheet(id) {
    const t = st.c.routines.find(x => x.id === id); if (!t) return;
    const s = R.status(t, now()), last = (t.log || []).slice(-1)[0];
    sheet(`<div data-routine="${esc(t.id)}"><h2>${esc(t.text)}</h2><p class="meta">${esc(R.describe(t.rule))}${t.area ? ' · ' + esc(t.area) : ''}</p>
      <div class="card hh-tbl"><div class="hh-row"><span>Stand</span><b>${s.state === 'overdue' ? '<span class="red">überfällig seit ' + esc(when(s.end)) + '</span>' : s.state === 'due' ? 'fällig ' + esc(when(s.end)) : 'erledigt, wieder ' + esc(when(s.next))}</b></div>
      <div class="hh-row"><span>Zuletzt erledigt</span><b>${last && last.at ? esc(when(R.key(new Date(last.at)))) : 'noch nie'}</b></div></div>
      ${t.notes ? `<h3>Notiz</h3><p class="note" style="color:var(--mute);font-size:14px;margin:0">${esc(t.notes)}</p>` : ''}
      <div class="actions"><button class="btn" data-close>Schließen</button>${s.state !== 'ok' ? '<button class="btn main" data-act="rdone">Abhaken</button>' : ''}</div></div>`);
  }
  function routineDone(id) {
    const done = d => { const t = (d.routines || []).find(x => x.id === id); if (!t) return false; const s = R.status(t, now()); if (s.state === 'ok') return false;
      t.doneFor = s.occ; t.log = (t.log || []).concat({ for: s.occ, at: Date.now() }).slice(-30); t.updatedAt = Date.now(); };
    const undo = d => { const t = (d.routines || []).find(x => x.id === id); if (!t || !(t.log || []).length) return false;
      t.log.pop(); t.doneFor = t.log.length ? t.log[t.log.length - 1].for : ''; t.updatedAt = Date.now(); };
    const r = st.c.routines.find(x => x.id === id);
    if (r && R.status(r, now()).state === 'ok') return apply(FILES.c, undo, 'Wieder offen', () => apply(FILES.c, done, 'Abgehakt ✓'));
    apply(FILES.c, done, 'Abgehakt ✓', () => apply(FILES.c, undo, 'Zurückgenommen'), 'Abgehakt: ' + (r ? r.text : ''));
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
  /* Zeitstempel je Haken: PC und Handy überschreiben sich so nicht gegenseitig */
  const stampP = (d, k) => { d.progress.at = d.progress.at || {}; d.progress.at[k] = Date.now(); };
  function tickHabit(hid, i) {
    const key = WK(), n0 = Number(habitWeek()[hid]) || 0, val = i < n0 ? i : i + 1, h = habits().find(x => x.id === hid) || {};
    const set = v => d => { d.progress = d.progress || {}; d.progress.weeks = d.progress.weeks || {}; const w = d.progress.weeks[key] = d.progress.weeks[key] || {};
      w[hid] = v; stampP(d, 'w:' + key + ':' + hid); w._h = ((d.board && d.board.habits) || []).map(h => ({ id: h.id, title: h.title, goal: h.goal })); };
    apply(FILES.c, set(val), `${h.title || 'Wochenziel'}: ${val} von ${Number(h.goal) || 1}`, () => apply(FILES.c, set(n0), 'Zurückgenommen'));
  }

  /* ---------- Leads: Anzeige ---------- */
  const isPipe = l => L.PIPE.includes(l.stage);
  const meetLabel = l => (L.MEETINGS.includes(l.stage) ? 'Termin ' + L.SHORT[l.stage] + (l.stage === 't2' && l.t2plus ? '+' : '') : 'Kontakt');
  function leadLine(l) {
    const T = today();
    if (isPipe(l) && l.date) return `<div class="next${l.date < T ? ' red' : l.date === T ? ' cy' : ''}">${esc(meetLabel(l))}: ${esc(when(l.date))}${l.time ? ' ' + esc(l.time) : ''}${l.date < T ? ', stattgefunden?' : ''}</div>`;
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
    const s = L.silentDays(l), meta = [L.herkunftText(l), isPipe(l) ? silentTxt(l) : '', l.stage === 't3' && !l.mailSent ? 'Konzept-Mail offen' : ''].filter(Boolean);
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
    const head = [L.NAME[l.stage], L.herkunftText(l), l.tipp ? 'empfohlen von ' + l.tipp : '', l.stage === 't1' && l.t1via ? 'T1 ' + L.viaName(l.t1via) : '', l.t2plus ? 'T2+' : '', l.stage === 't3' ? (l.mailSent ? 'Konzept-Mail verschickt' : 'Konzept-Mail offen') : ''].filter(Boolean);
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

  /* Schritt erledigt: sofort abhaken (auch das verknüpfte To-do), dann nach dem nächsten fragen */
  function leadStepDone(id) {
    const l = lead(id); if (!l || !l.next.text) return;
    const text = l.next.text, undo = leadDo(id, l2 => l2.next.text === text && L.doneNext(l2), 'Erledigt ✓', { done: true });
    stepForm(id, { text, undo });
  }
  /* Knöpfe unter „Wie geht’s weiter?“ (Kunden und Partner) */
  const afterBtns = '<div class="actions" style="margin-top:8px"><button type="button" class="btn quiet" data-undo>Rückgängig, doch nicht erledigt</button></div>';
  function bindAfter(d, after) { const u = d.querySelector('[data-undo]'); if (u) u.onclick = () => { d.close(); after.undo(); }; }
  /* Nächsten Schritt setzen; after = { text, undo }: vorher wurde ein Schritt erledigt */
  function stepForm(id, after) {
    const l = lead(id); if (!l) return;
    const n = after ? { text: '', date: plus(3), time: '' } : l.next;
    sheet(`<form><h2>${after ? 'Erledigt ✓ Wie geht’s weiter?' : 'Nächster Schritt'}</h2><p class="meta">${esc(l.name)}${after ? ' · ' + esc(after.text) : ''}</p>
      <label class="field" style="margin-top:12px"><span>Was ist der nächste Schritt?</span><input name="text" value="${esc(n.text)}" placeholder="z. B. Anrufen, Termin ausmachen"></label>
      ${qdField('Wann?', 'date', n.date)}${timeField('time', n.time)}
      <div class="actions">${after ? '<button type="button" class="btn" data-close>Kein weiterer Schritt</button>' : back(id)}<button class="btn main">Speichern</button></div>${after ? afterBtns : ''}
      ${!after && l.next.text ? '<div class="actions" style="margin-top:8px"><button type="button" class="btn danger" style="flex:1" data-rm>Schritt entfernen</button></div>' : ''}</form>`, d => {
      bindBack(d); if (after) bindAfter(d, after);
      const f = d.querySelector('form'); setTimeout(() => f.text.focus(), 250);
      const rm = d.querySelector('[data-rm]');
      if (rm) rm.onclick = () => { d.close(); leadDo(id, l2 => L.setNext(l2, ''), 'Schritt entfernt'); };
      f.onsubmit = e => {
        e.preventDefault(); const v = formVals(f); if (!v.text) { f.text.focus(); return; }
        d.close(); leadDo(id, l2 => L.setNext(l2, v.text, v.date, v.time), 'Nächster Schritt gespeichert');
      };
    });
  }
  function postpone(id, n) {
    const l = lead(id); if (!l || !l.next.text) return;
    const date = plus(n); leadDo(id, l2 => L.postpone(l2, date), 'Verschoben auf ' + when(date));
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
    const nextMeet = s !== 't3' && nx ? `<h3>Nächster Termin (${esc(L.SHORT[s === 't2' ? 't3' : nx] || '')}), falls schon bekannt</h3>${qdField('Datum', 'date', '', true)}${timeField('time', '')}` : '';
    sheet(`<form><h2>${esc(L.MEETINGS.includes(s) ? L.SHORT[s] + ' hat stattgefunden' : 'Weiter zu ' + L.NAME[nx])}</h2><p class="meta">${esc(l.name)}</p>
      <div style="margin-top:12px">${extra}</div><div data-nm>${nextMeet}</div>
      <div class="actions">${back(id)}<button class="btn main">Speichern</button></div></form>`, d => {
      bindBack(d);
      const f = d.querySelector('form'), sg = f.querySelector('.segf[data-name="t2"]');
      if (sg) { const upd = () => { const t3 = sg.dataset.v === 't3'; f.querySelector('[data-only="t3"]').hidden = !t3; f.querySelector('[data-nm] h3').textContent = t3 ? 'Nächster Termin (T3), falls schon bekannt' : 'Termin für T2+, falls schon bekannt'; }; sg.addEventListener('change', upd); upd(); }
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
      <div class="two"><label class="field"><span>Quelle</span><input name="source" list="srcs" placeholder="z. B. Empfehlung"><datalist id="srcs">${L.quellenNamen(st.l).map(s => `<option value="${esc(s)}">`).join('')}</datalist></label>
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
          const l = L.normalize({ leads: [{ id: nid, name: v.name, ...L.vonWem(nn, { source: v.source }), stage: v.stage, info: v.info, createdAt: n, updatedAt: n }] }).leads[0];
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
    openTodos().forEach(t => { if (t.lead && lead(t.lead) && L.sameStep(t, lead(t.lead))) return; if (t.due > T && t.due <= end) ev.push({ d: t.due, t: '', x: t.text, k: 'todo', id: t.id }); });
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
    const g = groupTodos(openTodos()), lc = st.l ? L.calc(st.l, today()) : null, pc = st.p ? P.calc(st.p, today()) : null;
    return { todo: g.over.length + g.today.length, lead: (lc ? lc.agenda.length : 0) + (pc ? pc.agenda.length : 0) };
  }

  /* ---------- Heute: Tagesliste zum Abhaken (gleiche Regeln wie assets/heute.js am PC) ----------
     Hält sich selbst aktuell (22.12.2026, Regeln in lib/heute-rechnen.js): Tagesziele liest das Handy selbst aus der Tagesnotiz.
     Die Zahl der Vault-Fragen legt das Cockpit am PC im Block c.heute ab. Haken an Tageszielen stehen getrennt in c.tag.
     Ohne Google-Termine (Entscheidung von Tobias, 22.12.2026: am Handy ist der Kalender selbst griffbereit).
     Heutige Lead-Termine stehen deshalb hier oben bei den Leads, am PC bei den Terminen.
     Ist ein To-do genau der nächste Schritt eines Kontakts, steht es nur bei den Leads. */
  const tagOn = k => { const t = st.c.tag; return !!(t && t.datum === today() && t.items && t.items[k] && t.items[k].on); };
  function tagToggle(k) {
    const T = today(), on = !tagOn(k), name = k.slice(2);
    const set = v => d => { if (!d.tag || d.tag.datum !== T || !d.tag.items) d.tag = { datum: T, items: {} }; d.tag.items[k] = { on: v, at: Date.now() }; };
    apply(FILES.c, set(on), on ? 'Geschafft ✓' : 'Wieder offen', () => apply(FILES.c, set(!on), 'Zurückgenommen'), (on ? 'Geschafft: ' : 'Wieder offen: ') + name);
  }
  const logDone = arr => arr.flatMap(x => (x.log || []).filter(e => e.date === today() && e.kind === 'step' && /^Erledigt:|^Kontakt gehabt|stattgefunden/.test(e.text)).map(e => ({ x, text: e.text.replace(/^Erledigt: /, '') })));
  function collect() {
    const T = today(), h = HR.vonHeute(st.c.heute, T), o = { hinweis: (h && h.hinweis) || '', check: HR.checkup(st.c.heute, T), fragen: st.c.heute && st.c.heute.fragen };
    o.ziele = HR.zielWahl(st.note && st.note.tag === T ? st.note.ziele : null, h).map(x => ({ key: 'z:' + x, text: x, done: tagOn('z:' + x) }));
    const agenda = st.l ? L.agenda(st.l, T) : [], jetzt = it => it.kind === 'meeting' && it.date === T;
    o.leads = agenda.filter(jetzt).concat(agenda.filter(it => !jetzt(it)));
    o.leadsDone = st.l ? logDone(st.l.leads) : [];
    const steps = o.leads.filter(it => it.kind === 'step'), g = groupTodos(openTodos());
    o.over = g.over.length;
    o.todos = g.over.concat(g.today).filter(t => !steps.some(it => L.sameStep(t, it.l)));
    o.todosDone = aufgaben().filter(t => t.done && isToday(t.doneAt) && !(t.lead && o.leadsDone.some(d => d.x.id === t.lead))).sort((a, b) => b.doneAt - a.doneAt);
    o.partner = st.p ? P.agenda(st.p, T) : []; o.partnerDone = st.p ? logDone(st.p.people) : [];
    o.rout = openRoutines();
    o.routDone = st.c.routines.filter(t => !paused(t) && (t.log || []).some(x => x.at && isToday(x.at))).map(t => [t, R.status(t, now())]).filter(([, x]) => x.state === 'ok');
    o.pays = st.h ? st.h.payments.filter(p => !p.done && !p.monthly && p.date && p.date <= plus(7)).sort((a, b) => a.date.localeCompare(b.date)) : [];
    o.backlog = st.l ? L.backlog(st.l).length : 0;
    o.open = o.todos.length + o.leads.length + o.partner.length + o.rout.length + o.ziele.filter(z => !z.done).length;
    o.done = o.todosDone.length + o.leadsDone.length + o.partnerDone.length + o.routDone.length + o.ziele.filter(z => z.done).length;
    return o;
  }
  /* Karte mit Kopf, höchstens max Einträgen, Rest und Erledigtes klappen auf */
  function hCard(o) {
    const head = '<span class="hd" style="background:' + o.color + '"></span><b>' + o.title + '</b>' + (o.n != null ? '<span class="hn">' + o.n + '</span>' : '') + (o.sub ? '<span class="hs">' + o.sub + '</span>' : '');
    return '<section class="hc"><div class="hh">' + (o.go ? '<button class="ht" data-go="' + o.go + '">' + head + '<span class="ha">›</span></button>' : '<div class="ht">' + head + '</div>') + '</div>' + o.body + '</section>';
  }
  const flip = (k, on, off) => '<button data-act="flip" data-v="' + k + '" aria-expanded="' + !!st.open[k] + '">' + (st.open[k] ? off : on) + '</button>';
  function hBody(key, open, row, done, doneRow, empty, max = 3, extra = '') {
    const long = open.length > max + 1, shown = long && !st.open[key] ? open.slice(0, max) : open, dk = key + '-ok';
    const foot = (long ? flip(key, '+ ' + (open.length - max) + ' weitere', 'weniger zeigen') : '') + (done.length ? flip(dk, '✓ ' + done.length + ' erledigt', '✓ Erledigte ausblenden') : '') + extra;
    return (shown.map(row).join('') || '<p class="hempty">' + empty + '</p>') + (st.open[dk] ? done.map(doneRow).join('') : '') + (foot ? '<div class="hf">' + foot + '</div>' : '');
  }
  /* Zeile: Kreis = abhaken, Text = öffnen. o: ref (data-…), tick, tap, text (HTML), lead, end, later, done, fix, prio, cls */
  const hRow = o => '<div class="hr ' + (o.cls || '') + (o.done ? ' done' : '') + '" ' + (o.ref || '') + '><button class="check p' + (o.prio || 2) + (o.done ? ' on' : '') + '" ' + (o.fix ? 'disabled' : 'data-act="' + o.tick + '"') + ' aria-label="' + (o.done ? 'wieder öffnen' : 'abhaken') + ': ' + esc(o.plain) + '">' + I.check + '</button>'
    + (o.lead ? '<span class="hl2">' + esc(o.lead) + '</span>' : '') + '<div class="hx' + (o.tap ? ' tap" data-act="' + o.tap + '"' : '"') + '>' + o.text + (o.end ? '<small>' + o.end + '</small>' : '') + '</div>'
    + (o.later && !o.done ? '<button class="later" data-act="' + o.later + '" data-d="1" aria-label="auf morgen: ' + esc(o.plain) + '">morgen</button>' : '') + '</div>';
  const lateTx = k => { const n = days(k, today()); return n > 1 ? '<span class="red">seit ' + n + ' Tagen</span>' : n === 1 ? '<span class="red">seit gestern</span>' : ''; };
  const logRow = d => hRow({ text: '<b>' + esc(d.x.name) + '</b> <i>' + esc(d.text) + '</i>', plain: d.x.name, done: true, fix: true });

  function viewHeute() {
    const o = collect(), b = st.c.board || {}, hr = now().getHours(), left = b.deadline ? days(today(), b.deadline) : null;
    const parts = [[o.todos.length, 'To-do', 'To-dos'], [o.leads.length, 'Lead', 'Leads'], [o.partner.length, 'Partner', 'Partner'], [o.rout.length, 'Routine', 'Routinen']].filter(x => x[0]);
    const all = o.open + o.done, chat = t => CFG.chatUrl ? '<a class="lnk" href="' + esc(CFG.chatUrl) + '" target="_blank" rel="noopener">' + t + ' ›</a>' : '';
    let h = '<div class="hero"><b>' + (hr < 11 ? 'Guten Morgen' : hr < 17 ? 'Hallo' : 'Guten Abend') + (CFG.name ? ', ' + esc(CFG.name) : '') + '</b><span>'
      + (parts.length ? 'Heute noch offen: ' + parts.map(([n, a, z]) => '<strong>' + n + '</strong> ' + (n === 1 ? a : z)).join(' · ') : o.open ? 'Nur noch deine Tagesziele, dann ist alles erledigt.' : '<span class="ok">Für heute ist alles erledigt ✓</span>') + '</span>'
      + '<div class="bar"><i style="width:' + (all ? Math.round(o.done / all * 100) : 0) + '%"></i></div><div class="hero-f"><span>' + (all ? o.done + ' von ' + all + ' geschafft' : 'Nichts geplant') + '</span>' + (left > 0 ? '<span>noch ' + left + ' Tage bis zum Etappenziel</span>' : '') + '</div></div>';
    if (st.lost.length) h += '<div class="banner"><span>Beim letzten Mal vielleicht nicht gespeichert: ' + st.lost.map(esc).join(', ') + '. Bitte kurz prüfen.</span><button class="mini" data-act="lost-ok">OK</button></div>';

    const ein = HR.eingang(st.c.todos);
    h += '<section class="ein"><button class="ein-b" data-act="eingang">' + I.tray + '<span>Eingang: kurz etwas notieren</span></button>'
      + (ein.length ? '<button class="ein-n" data-act="flip" data-v="eingang" aria-expanded="' + !!st.open.eingang + '">' + (ein.length === 1 ? '1 Notiz wartet' : ein.length + ' Notizen warten') + ' auf den Check-up <b>' + (st.open.eingang ? 'zuklappen' : 'ansehen') + '</b></button>' + (st.open.eingang ? ein.map(t => '<button class="ein-t" data-act="eingang" data-id="' + esc(t.id) + '">' + esc(t.text) + '</button>').join('') : '') : '') + '</section>';
    if (badgeAsk()) h += '<div class="banner info"><span>Am App-Symbol zeigen, wie viel heute noch offen ist?</span><button class="mini main" data-act="badge">Ja</button><button class="mini" data-act="badge-no">Nein</button></div>';
    const zd = o.ziele.filter(z => z.done).length, allZ = o.ziele.length && zd === o.ziele.length;
    h += hCard({ title: 'Tagesziele', color: '#9b5cf6', n: o.ziele.length ? zd + ' / ' + o.ziele.length : null, sub: o.check ? 'Check-up ' + new Date(o.check).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' ✓' : 'Check-up noch offen',
      body: (o.ziele.map(z => hRow({ ref: 'data-tag="' + esc(z.key) + '"', tick: 'tag', text: esc(z.text), plain: z.text, done: z.done, cls: 'zl' })).join('') || '<p class="hempty">' + 'Noch keine Tagesziele. Die legst du im Check-up mit Claude fest.' + '</p>')
        + (allZ ? '<div class="hf"><span class="ok">Alle geschafft ✓</span>' + chat('Nächste mit Claude festlegen') + '</div>' : (!o.ziele.length || !o.check) && CFG.chatUrl ? '<div class="hf">' + chat('Check-up im Claude-Chat starten') + '</div>' : '')
        + (o.hinweis ? '<p class="hnote">' + esc(o.hinweis) + '</p>' : '') });

    const tdRow = t => { const l = t.lead && lead(t.lead); return hRow({ ref: 'data-todo="' + esc(t.id) + '"', tick: 'toggle', tap: 'edit', prio: t.prio, text: esc(t.text) + (l && !t.text.includes(l.name) ? ' <i>' + esc(l.name) + '</i>' : ''), plain: t.text, end: t.done ? '' : lateTx(t.due), done: t.done, later: 't-later' }); };
    h += hCard({ title: 'To-dos', go: 'todos', color: '#34d399', n: o.todos.length, body: hBody('h-todo', o.todos, tdRow, o.todosDone, tdRow, 'Nichts fällig ✓', 3, o.over > 1 ? '<button data-act="over-today">Überfällige auf heute</button>' : '') });

    const nowT = now().toTimeString().slice(0, 5), kommt = it => it.kind === 'meeting' && it.date === today() && (!it.time || it.time > nowT); // Termin steht heute noch bevor
    const lRow = it => hRow({ ref: 'data-lead="' + esc(it.l.id) + '"', tick: { step: 'l-done', meeting: 'l-complete', service: 'l-contact' }[it.kind], tap: 'lead', lead: it.time, plain: it.l.name + ', ' + it.text, text: '<b>' + esc(it.l.name) + '</b> <i>' + esc(it.text) + (it.kind === 'meeting' && !kommt(it) ? ', stattgefunden?' : '') + '</i>', end: lateTx(it.date), later: it.kind === 'step' ? 'l-post' : '', cls: it.kind === 'meeting' && it.date === today() ? 'nxt' : '' });
    h += hCard({ title: 'Leads', go: 'leads', color: '#6d8dff', n: st.l ? o.leads.length : null, body: !st.l ? '<p class="hempty">LeadBase-Datei nicht geladen.</p>'
      : hBody('h-lead', o.leads, lRow, o.leadsDone, logRow, 'Heute nichts fällig ✓', 3, o.backlog ? '<button data-act="go-backlog">' + o.backlog + ' ohne nächsten Schritt ›</button>' : '') });

    if (o.partner.length || o.partnerDone.length) {
      const pRow = it => hRow({ ref: 'data-pid="' + esc(it.p.id) + '"', tick: it.kind === 'step' ? 'p-done' : 'p-open', tap: 'p-open', lead: it.time, plain: it.p.name + ', ' + it.text, text: '<b>' + esc(it.p.name) + '</b> <i>' + esc(it.text) + '</i>', end: lateTx(it.date), later: it.kind === 'step' ? 'p-post' : '' });
      h += hCard({ title: 'Partner', go: 'partner', color: '#d946ef', n: o.partner.length, body: hBody('h-part', o.partner, pRow, o.partnerDone, logRow, 'Heute nichts fällig ✓') });
    }
    const rRow = ([t, x]) => hRow({ ref: 'data-routine="' + esc(t.id) + '"', tick: 'rdone', tap: 'ropen', prio: t.prio, text: esc(t.text), plain: t.text, done: x.state === 'ok', end: x.state === 'overdue' ? lateTx(x.end) : x.state === 'due' && x.end !== x.start ? 'bis ' + esc(when(x.end)) : '' });
    h += hCard({ title: 'Routinen', color: '#2ec5ff', n: o.rout.length, body: hBody('h-rout', o.rout, rRow, o.routDone, rRow, 'Alles erledigt ✓') });
    if (habits().length) { const w = habitWeek(), g = habits().reduce((a, x) => a + (Number(x.goal) || 1), 0), n = habits().reduce((a, x) => a + Math.min(Number(w[x.id]) || 0, Number(x.goal) || 1), 0);
      h += hCard({ title: 'Wochenziele', go: 'ziele', color: '#34d399', n: n + ' / ' + g, sub: n >= g ? '<span class="ok">alle geschafft ✓</span>' : 'KW ' + isoWeek(now()).w, body: habitsHtml() }); }
    if (o.pays.length) h += hCard({ title: 'Zahlungen', go: 'zahlungen', color: '#fb923c', n: o.pays.length, sub: 'nächste 7 Tage', body: o.pays.map(p => hRow({ ref: 'data-id="' + esc(p.id) + '" data-k="payments"', tick: 'pay', tap: 'hh-item', text: esc(p.name) + ' <i>' + E(H.payAmount(st.h, p)) + '</i>', plain: p.name + ' bezahlt', end: hhDate(p.date) })).join('') });
    const zoom = zoomHtml(); if (zoom) h += hCard({ title: 'Zoom-Räume', color: '#f5b841', body: '<div class="hz">' + zoom + '</div>' });
    return h + '<details class="grp" data-k="week"><summary><i></i>Nächste 7 Tage<small>ansehen</small></summary><div class="hw">' + weekAhead() + '</div></details>' + (o.fragen ? '<p class="foot" style="text-align:left;padding-right:84px">' + o.fragen + (o.fragen === 1 ? ' offene Vault-Frage' : ' offene Vault-Fragen') + ' · im Check-up klären</p>' : '');
  }
  const todoFlt = t => { const f = st.todoFilter; return !f || (f === 'p1' ? (t.prio || 2) === 1 : f === 'claude' ? t.area === 'Claude' || t.by === 'claude' : t.goal === f); };
  function todoListHtml() {
    const q = st.todoQ.trim().toLowerCase(), hit = t => [t.text, t.notes, t.area, t.lead && lead(t.lead) ? lead(t.lead).name : ''].join(' ').toLowerCase().includes(q);
    if (st.todoView === 'erledigt') {
      const done = aufgaben().filter(t => t.done && t.doneAt && (q ? hit(t) : Date.now() - t.doneAt < 14 * 864e5)).sort((a, b) => b.doneAt - a.doneAt);
      return done.length ? '<h3>' + (q ? 'Treffer · ' + done.length : 'Letzte 14 Tage') + '</h3>' + list(done, todoItem) : '<p class="empty" style="margin-top:12px">' + (q ? 'Nichts gefunden.' : 'Noch nichts erledigt.') + '</p>';
    }
    const g = groupTodos(openTodos().filter(q ? hit : todoFlt));
    const body = sec('Überfällig', list(g.over, todoItem), 'red', g.over.length > 1 && !q && !st.todoFilter ? '<button class="lnk" data-act="over-today">Alle auf heute</button>' : '') + sec('Heute', list(g.today, todoItem), 'hl')
      + sec('Nächste 7 Tage', list(g.week, todoItem)) + sec('Später', list(g.later, todoItem)) + sec('Ohne Datum', list(g.none, todoItem));
    return (body || '<p class="empty" style="margin-top:12px">' + (q ? 'Nichts gefunden.' : 'Hier ist alles erledigt. Stark!') + '</p>') + '<p class="hint">Kreis = erledigt · Text antippen = bearbeiten oder verschieben</p>';
  }
  function viewTodos() {
    const open = openTodos(), f = st.todoFilter, nDone = aufgaben().filter(t => t.done && t.doneAt && Date.now() - t.doneAt < 14 * 864e5).length;
    const chips = [['', 'Alle'], ['p1', 'Hoch']].concat(goals().map(g => [g.id, g.title])).concat(open.some(t => t.area === 'Claude' || t.by === 'claude') ? [['claude', 'Claude']] : []);
    return '<input class="search" type="search" id="tq" placeholder="To-do suchen …" value="' + esc(st.todoQ) + '" autocomplete="off"><div class="seg">' + [['offen', 'Offen', open.length], ['erledigt', 'Erledigt', nDone]].map(([v, t, n]) => '<button data-act="tv" data-v="' + v + '" class="' + (st.todoView === v ? 'on' : '') + '">' + t + ' <small>' + n + '</small></button>').join('') + '</div>'
      + (st.todoView === 'offen' ? '<div class="chips">' + chips.map(([v, t]) => '<button data-act="tf" data-v="' + esc(v) + '" class="' + (f === v ? 'on' : '') + '">' + esc(t) + '</button>').join('') + '</div>' : '') + '<div id="todolist">' + todoListHtml() + '</div>';
  }
  function leadListHtml() {
    const lc = L.calc(st.l, today()), q = st.leadQ.trim().toLowerCase();
    if (q) {
      const m = st.l.leads.filter(l => [l.name, l.info, l.source, l.refBy, l.tipp, l.next.text].join(' ').toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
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
    if (st.leadMode === 'partner') return modeSwitch() + viewPartner();
    if (!st.l) return modeSwitch() + '<p class="empty">LeadBase-Datei nicht gefunden.</p>';
    const lc = L.calc(st.l, today());
    const n = { heute: lc.agenda.length + lc.backlog.length, pipeline: lc.active, service: st.l.leads.filter(l => l.stage === 'service').length, inaktiv: lc.inactive.length };
    return modeSwitch() + `<input class="search" type="search" id="lq" placeholder="Kontakt suchen …" value="${esc(st.leadQ)}" autocomplete="off">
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
    apply(FILES.c, d => { d.progress = d.progress || {}; d.progress.subs = d.progress.subs || {}; d.progress.subs[id] = !cur; stampP(d, 's:' + id); }, cur ? 'Teilziel wieder offen' : 'Teilziel erreicht ✓');
  }
  function subValForm(id) {
    const s = goals().flatMap(g => g.subs || []).find(x => x.id === id); if (!s) return;
    const v = ((st.c.progress || {}).subs || {})[id];
    sheet(`<form><h2>${esc(s.label || 'Aktueller Wert')}</h2><p class="meta">${esc(s.text)}</p>
      <label class="field" style="margin-top:12px"><span>Wert (Ziel: ${esc(Number(s.target || 0).toLocaleString('de-DE'))} ${esc(s.unit || '')})</span><input name="v" type="number" inputmode="decimal" step="any" min="0" value="${esc(v ?? '')}"></label>
      <div class="actions"><button type="button" class="btn" data-close>Abbrechen</button><button class="btn main">Speichern</button></div></form>`, d => {
      const f = d.querySelector('form'); setTimeout(() => f.v.focus(), 250);
      f.onsubmit = e => { e.preventDefault(); const val = f.v.value === '' ? '' : Number(f.v.value); d.close();
        apply(FILES.c, x => { x.progress = x.progress || {}; x.progress.subs = x.progress.subs || {}; x.progress.subs[id] = val; stampP(x, 's:' + id); }, 'Gespeichert'); };
    });
  }
  /* ---------- Haushalt (ansehen; Zahlungen lassen sich als bezahlt abhaken): Reiter wie am PC, Rechnungen aus lib/haushalt-rechnen.js ---------- */
  const HH_VIEWS = [['overview', 'Übersicht'], ['costs', 'Ausgaben'], ['income', 'Einnahmen'], ['assets', 'Vermögen'], ['payments', 'Zahlungen']];
  const HH_COL = { 'Wohnen': '#6d8dff', 'Versicherungen': '#2ec5ff', 'täglicher Bedarf': '#34d399', 'Sparpläne': '#f5b841', 'Konsum': '#d946ef', // Farben wie am PC
    'Gesundheit & Weiterbildung': '#22d3ee', 'Freizeit & Urlaub': '#fb923c', 'Betriebsausgaben': '#9b5cf6', 'Auto und Transport': '#fb7185', 'Abos & Mitgliedschaften': '#a3e635' };
  const hhCol = c => HH_COL[c] || '#6d8dff';
  const E = (n, sign) => H.euro(n, sign);
  const hhAmt = (val, sub, cls = '') => `<div class="amt${cls ? ' ' + cls : ''}">${val}${sub ? `<small>${sub}</small>` : ''}</div>`;
  const hhDate = k => { const n = days(today(), k); return n < 0 ? `<span class="red">${esc(deDate(k))} · überfällig</span>` : n === 0 ? '<span class="cy">heute</span>' : n <= 7 ? `<span class="cy">${esc(when(k))}</span>` : esc(deDate(k)) + (n > 300 ? ' ' + k.slice(0, 4) : ''); };
  const hhCats = k => k.cats.filter(c => c.count).sort((a, b) => b.perMonth - a.perMonth); // größte zuerst
  const hhOpenPays = () => st.h.payments.filter(p => !p.done);
  const hhCheckPays = () => hhOpenPays().filter(p => p.check || (!p.date && !p.monthly));
  /* Fälligkeiten der Kostenpunkte (nächste Zahlung im Rhythmus der Zahlweise) */
  const hhPlan = maxDays => st.h.costs.map(x => [x, H.nextDue(x)]).filter(([, d]) => d && days(today(), d) <= maxDays).sort((a, b) => a[1].localeCompare(b[1]));

  const hhPauseTx = x => 'pausiert' + (x.pausedSince ? ' seit ' + deDate(x.pausedSince) : '') + (x.resumeAt ? ' · wieder ab ' + deDate(x.resumeAt) : '');
  const hhEff = x => H.isPaused(x) ? 0 : H.monthly(x); // pausierte Posten zählen nicht mit
  const hhCostItem = x => {
    const a = H.num(x.amount), m = H.monthly(x), n = H.MONTHS[x.cycle] || 0, due = H.nextDue(x), pz = H.isPaused(x);
    const meta = [pz ? `<span class="gold">${esc(hhPauseTx(x))}</span>` : '', x.cycle ? esc(x.cycle) + (n > 1 && a ? ' · ' + E(a) : '') : x.flex ? '' : '<span class="gold">Zahlweise fehlt</span>',
      x.flex ? 'nach Bedarf' + (a ? ' · Richtwert' : '') : H.isMissing(x) ? '<span class="red">Betrag fehlt</span>' : '', due ? 'nächste ' + hhDate(due) : ''].filter(Boolean).join(' · ');
    return `<div class="item tap${pz ? ' paused' : ''}" data-act="hh-item" data-k="costs" data-id="${esc(x.id)}"><div class="body"><div class="tx">${esc(x.name)}</div><div class="meta">${meta}</div>${x.notes ? `<div class="note clamp1">${esc(x.notes)}</div>` : ''}</div>${!m && x.flex ? hhAmt('–', 'nach Bedarf', 'zero') : hhAmt(E(m), pz ? 'pausiert' : 'mtl.', pz ? 'zero pz' : m ? '' : 'zero')}</div>`;
  };
  function payToggle(id) {
    const p = st.h && st.h.payments.find(x => x.id === id); if (!p || p.monthly) return; // monatliche bleiben stehen (wie am PC)
    const to = !p.done, set = v => d => { const x = (d.payments || []).find(y => y.id === id); if (!x) return false; x.done = v; x.updatedAt = Date.now(); };
    apply(FILES.h, set(to), (to ? 'Bezahlt: ' : 'Wieder offen: ') + p.name, () => apply(FILES.h, set(!to), 'Zurückgenommen'));
  }
  const hhPayItem = p => {
    const when2 = p.cat ? 'monatlich · Summe aus „' + esc(p.cat) + '“' : p.monthly ? 'monatlich' : p.date ? hhDate(p.date) : '<span class="gold">Datum fehlt</span>';
    return `<div class="item tap${p.done ? ' done' : ''}" data-act="hh-item" data-k="payments" data-id="${esc(p.id)}">${p.monthly ? '' : `<button class="check${p.done ? ' on' : ''}" data-act="pay" aria-label="${p.done ? 'wieder öffnen' : 'bezahlt'}: ${esc(p.name)}">${I.check}</button>`}<div class="body"><div class="tx">${esc(p.name)}</div>
      <div class="meta">${p.done ? 'bezahlt' : when2}${p.check && !p.done ? ' · <span class="gold">prüfen</span>' : ''}</div>${p.notes ? `<div class="note clamp1">${esc(p.notes)}</div>` : ''}</div>${hhAmt(E(H.payAmount(st.h, p)))}</div>`;
  };
  const hhPlanItem = ([x, d]) => `<div class="item tap" data-act="hh-item" data-k="costs" data-id="${esc(x.id)}"><div class="body"><div class="tx">${esc(x.name)}</div><div class="meta">${hhDate(d)} · ${esc(x.cycle)} · ${esc(x.category)}${H.isPaused(x) ? ' · <span class="gold">' + esc(hhPauseTx(x)) + '</span>' : ''}</div></div>${hhAmt(E(H.num(x.amount)))}</div>`;

  function hhOverview(k) {
    const h = st.h, pct = k.reserve ? Math.min(100, k.liquid / k.reserve * 100) : 0;
    const cats = hhCats(k), max = Math.max(1, ...cats.map(c => c.perMonth));
    const check = hhCheckPays(), open = k.missing.length + k.noCycle.length + check.length;
    let x = `<div class="kpis" style="margin-top:12px">
      <div class="kpi"><span>Einnahmen / Monat</span><b>${E(k.incomeMonth)}</b></div><div class="kpi"><span>Ausgaben / Monat</span><b>${E(k.costMonth)}</b></div>
      <div class="kpi"><span>Saldo / Monat</span><b class="${k.balance < 0 ? 'red' : 'ok'}">${E(k.balance, true)}</b></div>
      <button class="kpi tap" data-act="hh-view" data-v="assets"><span>Nettovermögen</span><b>${E(k.net)}</b></button></div>`;
    x += `<h2>Notfallrücklage <small>${k.reserveMonths} Monatsausgaben · ${esc(h.settings.safety)}</small></h2>
      <div class="card hh-card"><div class="hh-row"><span>Ziel</span><b class="hh-big">${E(k.reserve)}</b></div>
      <div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div>
      <div class="hh-row meta" style="margin-top:6px"><span>liquide: <b>${E(k.liquid)}</b></span><span>${k.liquid >= k.reserve ? '<b class="ok">Ziel erreicht</b>' : 'es fehlen <b class="gold">' + E(k.reserve - k.liquid) + '</b>'}</span></div></div>`;
    const cons = cats.filter(c => c.consumer).map(c => c.name);
    x += `<h2>Konsumkonto <small>Übertrag pro Monat</small></h2><div class="card hh-card"><div class="hh-row"><span>${cons.length ? esc(cons.join(', ')) : 'keine Kategorie gewählt'}</span><b class="hh-big">${E(k.consumer)}</b></div></div>`;
    const plan = hhPlan(45), soon = hhOpenPays().filter(p => !p.monthly && p.date && days(today(), p.date) <= 45);
    const upcoming = soon.map(p => [p.date, hhPayItem(p)]).concat(plan.map(e => [e[1], hhPlanItem(e)])).sort((a, b) => a[0].localeCompare(b[0]));
    if (upcoming.length) x += `<h2>Demnächst fällig <button class="lnk" data-act="hh-view" data-v="payments">Alle Zahlungen ›</button></h2>` + `<div class="list">${upcoming.slice(0, 4).map(e => e[1]).join('')}</div>`;
    x += `<h2>Kosten nach Kategorie <small>pro Monat</small></h2><div class="list">` + cats.map(c => `<button class="cat tap" style="--cc:${hhCol(c.name)}" data-act="hh-cat" data-v="${esc(c.name)}">
      <div class="hh-row"><span class="cn"><i></i>${esc(c.name)} <small>${c.count}</small></span><b>${E(c.perMonth)}</b></div>
      <div class="cbar"><i style="width:${(c.perMonth / max * 100).toFixed(1)}%"></i></div></button>`).join('') + '</div><p class="hint">Kategorie antippen = alle Ausgaben darin</p>';
    const rows = k.byCycle.filter(r => r.count);
    x += `<h2>Kosten nach Zahlweise</h2><div class="card hh-card hh-tbl">` + rows.map(r => `<div class="hh-row"><span>${esc(r.name)} <small>${r.count}</small>${(H.MONTHS[r.name] || 1) > 1 ? `<em>${E(r.perKind)} je Zahlung</em>` : ''}</span><b>${E(r.perMonth)}</b></div>`).join('')
      + `<div class="hh-row sum"><span>Gesamtkosten pro Monat</span><b>${E(k.costMonth)}</b></div><div class="hh-row sub"><span>Jahreskosten</span><b>${E(k.costYear)}</b></div>`
      + (k.paused.length ? `<div class="hh-row sub tap" data-act="hh-filter" data-v="paused"><span class="gold">${k.paused.length} pausiert, zählt nicht mit</span><b>${E(k.pausedMonth)}</b></div>` : '') + '</div>';
    if (open) {
      const chips = (arr, k2) => arr.map(e => `<button class="mini" data-act="hh-item" data-k="${k2}" data-id="${esc(e.id)}">${esc(e.name)}</button>`).join('');
      x += `<h2>Noch zu klären <small>${open}</small></h2><div class="card hh-card">`
        + (k.missing.length ? `<div class="lbl">Betrag fehlt</div><div class="acts flush" style="margin:6px 0 10px">${chips(k.missing, 'costs')}</div>` : '')
        + (k.noCycle.length ? `<div class="lbl">Zahlweise fehlt</div><div class="acts flush" style="margin:6px 0 10px">${chips(k.noCycle, 'costs')}</div>` : '')
        + (check.length ? `<div class="lbl">Zahlungen prüfen</div><div class="acts flush" style="margin:6px 0 4px">${chips(check, 'payments')}</div>` : '') + '</div>';
    }
    return x;
  }
  function hhCostList(k) {
    const q = st.hhQ.trim().toLowerCase();
    let arr = st.hhFilter === 'missing' ? k.missing : st.hhFilter === 'paused' ? k.paused : st.hhFilter === 'flex' ? k.flex : st.h.costs;
    if (q) arr = arr.filter(x => [x.name, x.category, x.cycle, x.notes].join(' ').toLowerCase().includes(q));
    if (!arr.length) return `<p class="empty" style="margin-top:12px">${q ? 'Keine Ausgabe gefunden.' : 'Noch keine Ausgaben eingetragen.'}</p>`;
    const byMonth = (a, b) => hhEff(b) - hhEff(a) || H.monthly(b) - H.monthly(a) || a.name.localeCompare(b.name);
    const known = k.cats.map(c => c.name), groups = hhCats(k).map(c => [c, arr.filter(x => x.category === c.name)]);
    groups.push([{ name: 'Ohne Kategorie', consumer: false }, arr.filter(x => !known.includes(x.category))]);
    return (q ? `<h3>Treffer · ${arr.length} · ${E(arr.reduce((s, x) => s + hhEff(x), 0))} pro Monat</h3>` : '') + groups.filter(([, l]) => l.length).map(([c, l]) =>
      `<section data-cat="${esc(c.name)}"><h3 class="hh-cat" style="--cc:${hhCol(c.name)}"><span><i></i>${esc(c.name)} · ${l.length}${c.consumer ? ' <em>Konsumkonto</em>' : ''}${(c.pays || []).map(p => ' <em>Zahlung „' + esc(p.name) + '“</em>').join('')}</span><span>${E(l.reduce((s, x) => s + hhEff(x), 0))} mtl.</span></h3>
      <div class="list">${l.sort(byMonth).map(hhCostItem).join('')}</div></section>`).join('');
  }
  function hhCosts(k) {
    const fl = [['missing', 'Betrag fehlt', k.missing], ['paused', 'Pausiert', k.paused], ['flex', 'Nach Bedarf', k.flex]].filter(f => f[2].length);
    if (st.hhFilter !== 'all' && !fl.some(f => f[0] === st.hhFilter)) st.hhFilter = 'all';
    return `<div class="sumbar"><div><span>pro Monat</span><b>${E(k.costMonth)}</b></div><div><span>pro Jahr</span><b>${E(k.costYear)}</b></div><div><span>Posten</span><b>${st.h.costs.length}</b></div></div>
      <input class="search" type="search" id="hq" placeholder="Ausgabe suchen …" value="${esc(st.hhQ)}" autocomplete="off">
      ${fl.length ? `<div class="chips"><button data-act="hh-filter" data-v="all" class="${st.hhFilter === 'all' ? 'on' : ''}">Alle</button>${fl.map(([v, l, a]) => `<button data-act="hh-filter" data-v="${v}" class="${st.hhFilter === v ? 'on' : ''}">${l} · ${a.length}</button>`).join('')}</div>` : ''}
      <div id="hhlist">${hhCostList(k)}</div><p class="hint">Sortiert nach Monatsanteil, größte zuerst · Eintrag antippen = Details</p>`;
  }
  function hhIncome(k) {
    const arr = st.h.income.slice().sort((a, b) => H.monthly(b) - H.monthly(a));
    return `<div class="sumbar"><div><span>pro Monat</span><b>${E(k.incomeMonth)}</b></div><div><span>pro Jahr</span><b>${E(k.incomeMonth * 12)}</b></div><div><span>Saldo mtl.</span><b class="${k.balance < 0 ? 'red' : 'ok'}">${E(k.balance, true)}</b></div></div>`
      + (arr.length ? '<h3>Einkommen · ' + arr.length + '</h3>' + list(arr, x => { const m = H.monthly(x);
        return `<div class="item tap" data-act="hh-item" data-k="income" data-id="${esc(x.id)}"><div class="body"><div class="tx">${esc(x.name)}</div><div class="meta">${esc(x.kind)}${x.cycle !== 'monatlich' ? ' · ' + esc(x.cycle) + ' · ' + E(H.num(x.amount)) : ''}</div>${x.notes ? `<div class="note clamp1">${esc(x.notes)}</div>` : ''}</div>${hhAmt(E(m), 'mtl.', m ? '' : 'zero')}</div>`; })
        : '<p class="empty" style="margin-top:12px">Noch keine Einnahmen eingetragen.</p>');
  }
  function hhAssets(k) {
    let x = `<div class="card hh-card hh-net"><div class="hh-row"><span>Vermögen</span><b>${E(k.assetsPlus)}</b></div><div class="hh-row"><span>− Schulden</span><b class="red">${E(k.debts)}</b></div>
      <div class="hh-row sum"><span>= Nettovermögen</span><b class="hh-big">${E(k.net)}</b></div>${k.claims ? `<div class="hh-row sub"><span>zusätzlich wird dir geschuldet</span><b>${E(k.claims)}</b></div>` : ''}</div>`;
    for (const [g, name, art] of H.ASSET_GROUPS) {
      const arr = st.h.assets.filter(a => a.group === g); if (!arr.length) continue;
      x += `<h3 class="${art === 'minus' ? 'red' : ''}"><span>${esc(name)}</span><span>${E(k.groups[g])}</span></h3>` + list(arr, a =>
        `<div class="item tap" data-act="hh-item" data-k="assets" data-id="${esc(a.id)}"><div class="body"><div class="tx">${esc(a.name)}</div>${a.notes ? `<div class="note clamp1">${esc(a.notes)}</div>` : ''}</div>${hhAmt(E(H.num(a.amount)), '', H.num(a.amount) ? '' : 'zero')}</div>`);
    }
    return x;
  }
  function hhPayments(k) {
    const open = hhOpenPays(), check = hhCheckPays(), rest = open.filter(p => !check.includes(p));
    const dated = rest.filter(p => !p.monthly).sort((a, b) => a.date.localeCompare(b.date)), monthly = rest.filter(p => p.monthly);
    const plan = hhPlan(365), done = st.h.payments.filter(p => p.done).sort((a, b) => b.updatedAt - a.updatedAt);
    let x = `<div class="sumbar"><div><span>offen insgesamt</span><b>${E(k.paymentsOpen)}</b></div><div><span>offene Posten</span><b>${open.length}</b></div></div>`;
    x += sec('Zu prüfen · ' + check.length, list(check, hhPayItem), 'gold') + sec('Demnächst · ' + dated.length, list(dated, hhPayItem), 'hl') + sec('Monatlich · ' + monthly.length, list(monthly, hhPayItem));
    x += sec('Aus dem Haushaltsplan · ' + plan.length, list(plan, hhPlanItem), '', '<small style="text-transform:none;letter-spacing:0;font-weight:600">nächste Fälligkeit, 12 Monate</small>');
    if (!open.length && !plan.length) x += '<p class="empty" style="margin-top:12px">Keine anstehenden Zahlungen.</p>';
    if (done.length) x += `<details class="grp" data-k="hh-paid"><summary><i style="background:var(--dim)"></i>Bezahlt<small>${done.length}</small></summary><div class="list" style="padding:0 8px 8px">${done.map(hhPayItem).join('')}</div></details>`;
    return x;
  }
  function viewHaushalt() {
    if (!st.h) return '<p class="empty" style="margin-top:12px">Haushaltsdatei (haushalt-daten.json) nicht gefunden.</p>';
    const k = H.calc(st.h), n = { costs: st.h.costs.length, income: st.h.income.length, payments: hhOpenPays().length };
    const body = { overview: hhOverview, costs: hhCosts, income: hhIncome, assets: hhAssets, payments: hhPayments }[st.hhView] || hhOverview;
    return `<div class="chips hh-tabs">${HH_VIEWS.map(([v, t]) => `<button data-act="hh-view" data-v="${v}" class="${st.hhView === v ? 'on' : ''}">${t}${n[v] ? ` <small>${n[v]}</small>` : ''}</button>`).join('')}</div>`
      + body(k) + '<p class="hint" style="text-align:center;margin-top:18px">Zahlungen kannst du abhaken · alles andere änderst du am PC oder über Claude</p>';
  }
  /* Detailblatt eines Eintrags */
  function hhSheet(kind, id) {
    const x = st.h && (st.h[kind] || []).find(e => e.id === id); if (!x) return;
    const a = H.num(x.amount), rows = [];
    if (kind === 'costs') {
      const due = H.nextDue(x);
      if (H.isPaused(x)) rows.push(['Status', '<span class="gold">' + esc(hhPauseTx(x)) + '</span>']);
      if (x.flex) rows.push(['Budget', 'nach Bedarf' + (a ? ' (Richtwert)' : '')]);
      rows.push(['Betrag je Zahlung', a ? E(a) : x.flex ? '–' : '<span class="red">fehlt</span>'], ['Zahlweise', x.cycle ? esc(x.cycle) : '<span class="gold">fehlt</span>'], ['Monatsanteil', E(H.monthly(x))],
        ['Im Jahr', E(H.monthly(x) * 12)], ['Kategorie', esc(x.category || '–') + (st.h.settings.consumerCats.includes(x.category) ? ' · Konsumkonto' : '')], ['Nächste Zahlung', due ? esc(deDate(due)) + ' ' + due.slice(0, 4) : '–']);
    } else if (kind === 'income') rows.push(['Betrag je Zahlung', E(a)], ['Zahlweise', esc(x.cycle)], ['Monatsanteil', E(H.monthly(x))], ['Art', esc(x.kind)]);
    else if (kind === 'assets') rows.push(['Betrag', E(a)], ['Bereich', esc((H.ASSET_GROUPS.find(g => g[0] === x.group) || [])[1] || x.group)]);
    else rows.push(['Betrag', E(H.payAmount(st.h, x)) + (x.cat ? ' <small>(Summe „' + esc(x.cat) + '“)</small>' : '')], ['Fällig', x.monthly ? 'monatlich' : x.date ? esc(deDate(x.date)) + ' ' + x.date.slice(0, 4) : '<span class="gold">Datum fehlt</span>'], ['Stand', x.done ? 'bezahlt' : x.check ? '<span class="gold">noch prüfen</span>' : 'offen']);
    const T = { costs: 'Ausgabe', income: 'Einnahme', assets: 'Vermögen', payments: 'Zahlung' }[kind];
    sheet(`<h2>${esc(x.name)}</h2><p class="meta">${T}</p><div class="card hh-card hh-tbl">${rows.map(([l, v]) => `<div class="hh-row"><span>${l}</span><b>${v}</b></div>`).join('')}</div>
      ${x.notes ? `<h3>Notiz</h3><p class="note" style="color:var(--mute);font-size:14px;margin:0">${esc(x.notes)}</p>` : ''}
      <p class="hint">Ändern im Cockpit am PC oder über Claude.</p><div class="actions"><button class="btn" data-close>Schließen</button>${kind === 'payments' && !x.monthly ? `<button class="btn main" data-act="pay" data-id="${esc(x.id)}">${x.done ? 'Wieder offen' : 'Bezahlt'}</button>` : ''}</div>`);
  }

  /* ---------- Zahl am App-Symbol: was heute noch offen ist ----------
     Aktualisiert sich nur, solange die App offen ist. iPhone: nur als App vom Home-Bildschirm und mit erlaubten Mitteilungen. Android: vom Browser nicht unterstützt. */
  const BADGE = 'tk-handy-zahl', IOS = /iPhone|iPad/.test(navigator.userAgent), canBadge = 'setAppBadge' in navigator;
  const badgeOk = () => canBadge && (!IOS || ('Notification' in window && Notification.permission === 'granted'));
  const badgeOn = () => badgeOk() && localStorage.getItem(BADGE) !== '0';
  const badgeAsk = () => IOS && canBadge && !badgeOk() && localStorage.getItem(BADGE) == null;
  let badgeLast = null;
  function badge() {
    if (!canBadge || D.LOKAL) return;
    const n = badgeOn() && st.c ? collect().open : 0; if (n === badgeLast) return;
    badgeLast = n; Promise.resolve(n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => { badgeLast = null; });
  }
  async function badgeToggle() {
    if (!canBadge) return toast(IOS ? 'Dafür die App über „Teilen“ zum Home-Bildschirm hinzufügen und von dort öffnen.' : 'Dieser Browser kann leider keine Zahl am App-Symbol zeigen.');
    if (badgeOn()) { localStorage.setItem(BADGE, '0'); badge(); render(); return toast('Zahl am App-Symbol ist aus'); }
    if (!badgeOk()) { const p = 'Notification' in window ? await Notification.requestPermission().catch(() => 'denied') : 'denied';
      if (p !== 'granted') { localStorage.setItem(BADGE, '0'); render(); return toast('Nicht erlaubt. Du kannst es in den iPhone-Einstellungen unter Mitteilungen › Cockpit einschalten.', null, true); } }
    localStorage.setItem(BADGE, '1'); badge(); render(); toast('Zahl am App-Symbol ist an ✓');
  }

  /* Link zum Handy-Chat: nur auf diesem Gerät gespeichert, nie in config.js (die ist öffentlich) */
  const CHAT = 'tk-handy-chat', chatOk = u => /^https:\/\/claude\.ai\/\S+$/.test(u || '');
  try { const u = localStorage.getItem(CHAT); if (chatOk(u)) CFG.chatUrl = u; } catch (e) { /* dann gilt config.js */ }
  function chatZeige() { const b = $('#chat'); b.hidden = !CFG.chatUrl; if (CFG.chatUrl) b.href = CFG.chatUrl; else b.removeAttribute('href'); }
  function chatFrage() {
    const v = prompt('Link zu deinem Claude-Chat einfügen. Er bleibt nur auf diesem Gerät. Leer lassen entfernt ihn.', CFG.chatUrl); if (v === null) return;
    const u = v.trim(); if (u && !chatOk(u)) return toast('Der Link muss mit https://claude.ai/ beginnen.', null, true);
    try { if (u) localStorage.setItem(CHAT, u); else localStorage.removeItem(CHAT); } catch (e) { return toast('Speichern hat nicht geklappt.', null, true); }
    CFG.chatUrl = u; chatZeige(); render(); toast(u ? 'Claude-Chat verbunden ✓' : 'Link entfernt');
  }

  function viewMehr() {
    let h = '';
    const zoom = zoomHtml(); if (zoom) h += `<h2>Zoom-Räume</h2>${zoom}`;
    const groups = (st.c.groups || []).map(g => [g, (g.links || []).filter(l => /^https?:\/\//.test(l.url || ''))]).filter(([, ls]) => ls.length);
    if (groups.length) h += '<h2>Links aus dem Cockpit</h2>' + groups.map(([g, ls]) => `<details class="grp" data-k="lk-${esc(g.name)}" style="--gc:${esc(/^#[0-9a-f]{6}$/i.test(g.color || '') ? g.color : '#2ec5ff')}"><summary><i></i>${esc(g.name)}<small>${ls.length}</small></summary>
      <div class="links">${ls.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener"><span>${esc(l.name)}</span>${I.ext}</a>`).join('')}</div></details>`).join('');
    h += `<h2>App</h2><div class="links">${CFG.chatUrl ? `<a href="${esc(CFG.chatUrl)}" target="_blank" rel="noopener"><span>Claude-Chat öffnen</span>${I.ext}</a>` : ''}
      <a href="#" data-act="chatlink"><span>${CFG.chatUrl ? 'Link zum Claude-Chat ändern' : 'Claude-Chat verbinden'}</span></a>
      <a href="#" data-act="badge"><span>Zahl am App-Symbol</span><b class="${badgeOn() ? 'ok' : 'meta'}">${badgeOn() ? 'an' : canBadge ? 'aus' : 'geht hier nicht'}</b></a>
      <a href="#" data-act="logout"><span>Abmelden</span></a></div>
      <p class="foot">Stand ${st.loadedAt ? esc(new Date(st.loadedAt).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })) : '–'} · Nach unten ziehen = aktualisieren</p>`;
    return h;
  }

  /* ---------- Darstellung ---------- */
  function renderHead() {
    $('#title').textContent = TITLES[st.tab];
    const d = now().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
    const t = st.loadedAt ? new Date(st.loadedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
    $('#sub').innerHTML = esc(d) + (waiting() && st.err ? ` · <span class="off">offline, ${waiting()} ${waiting() === 1 ? 'Änderung wartet' : 'Änderungen warten'}</span>` : t ? (st.err ? ` · <span class="off">offline, Stand ${esc(t)}</span>` : ' · Stand ' + esc(t)) + (st.part.length ? ` · <span class="off">${esc(st.part.join(', '))} nicht aktuell</span>` : '') : '');
  }
  let lastHtml = '';
  document.addEventListener('toggle', e => { const d = e.target; if (d.matches && d.matches('details[data-k]')) st.open[d.dataset.k] = d.open; }, true);
  function render() {
    if (!st.c) return;
    const views = { heute: viewHeute, todos: viewTodos, leads: viewLeads, ziele: viewZiele, haushalt: viewHaushalt, mehr: viewMehr };
    renderHead();
    const html = (D.LOKAL ? '<p class="testmode">Testmodus: Daten vom PC, Änderungen werden nicht gespeichert.</p>' : '') + views[st.tab]();
    if (html !== lastHtml || !$('#main').firstChild) { // nur neu zeichnen, wenn sich etwas geändert hat; Eingabe und aufgeklappte Gruppen bleiben
      const a = document.activeElement, fid = a && a.id && a.closest('#main') ? a.id : '', pos = fid ? a.selectionStart : 0;
      $('#main').innerHTML = html; lastHtml = html;
      document.querySelectorAll('#main details[data-k]').forEach(d => { d.open = !!st.open[d.dataset.k]; });
      if (fid && document.getElementById(fid)) { const n = document.getElementById(fid); n.focus({ preventScroll: true }); try { n.setSelectionRange(pos, pos); } catch (e) { /* Feld ohne Cursor */ } }
    }
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    const k = counts();
    $('[data-dot="todos"]').textContent = k.todo || ''; $('[data-dot="leads"]').textContent = k.lead || '';
    $('#tabs').hidden = false; $('#fab').hidden = !['heute', 'todos', 'leads'].includes(st.tab);
    $('#fab').setAttribute('aria-label', st.tab === 'leads' ? (st.leadMode === 'partner' ? 'Neuer Partner-Kontakt' : 'Neuer Kontakt') : 'Neues To-do');
    badge();
    const tq = $('#tq'); if (tq) tq.oninput = () => { lastHtml = ''; st.todoQ = tq.value; $('#todolist').innerHTML = todoListHtml(); };
    const pq = $('#pq'); if (pq) pq.oninput = () => { lastHtml = ''; st.pQ = pq.value; $('#plist').innerHTML = partnerListHtml(); };
    const q = $('#lq'); if (q) q.oninput = () => { lastHtml = ''; st.leadQ = q.value; $('#leadlist').innerHTML = leadListHtml(); };
    const ht = $('.hh-tabs'), hon = ht && ht.querySelector('.on'); // gewählten Haushalt-Reiter sichtbar halten
    if (hon) ht.scrollLeft += hon.getBoundingClientRect().left - ht.getBoundingClientRect().left - (ht.clientWidth - hon.offsetWidth) / 2;
    const hq = $('#hq'); if (hq) hq.oninput = () => { lastHtml = ''; st.hhQ = hq.value; $('#hhlist').innerHTML = hhCostList(H.calc(st.h)); };
  }
  function goTab(t, anchor) {
    $('#toast').hidden = true; st.tab = t; render();
    if (anchor) { const el = document.getElementById(anchor); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; } }
    scrollTo(0, 0);
  }
  function showRetry(msg) {
    lastHtml = ''; $('#main').innerHTML = `<div class="login"><img src="lib/tk-icon.png" alt=""><h2>Cockpit</h2><p>${esc(msg)}</p><button class="btn main" id="again">Noch einmal versuchen</button></div>`;
    $('#again').onclick = () => loadAll();
  }
  function showLogin(msg) {
    lastHtml = ''; $('#tabs').hidden = true; $('#fab').hidden = true; $('#title').textContent = 'Cockpit'; $('#sub').textContent = '';
    $('#main').innerHTML = `<div class="login"><img src="lib/tk-icon.png" alt=""><h2>Cockpit</h2><p>Melde dich mit deinem Microsoft-Konto an.<br>Die App liest dann deine Cockpit-Dateien aus dem OneDrive.</p>
      ${msg ? `<p class="red">${esc(msg)}</p>` : ''}<button class="btn main" id="login">Mit Microsoft anmelden</button></div>`;
    $('#login').onclick = () => D.login().catch(e => showLogin(e.message));
  }

  /* ---------- Partner-Pipeline (Partneraufbau): gleiche Logik wie am PC (lib/partner-rechnen.js) ---------- */
  const PS = () => P.ctx(st.p);
  const partner = id => st.p && st.p.people.find(x => x.id === id);
  const PTAG = { kontakt: 'Kontakt', kennenlernen: 'Kennenl.', kickoff: 'Kick-off', owe: 'OWE', onboarding: 'Onboard.', ausbildung: 'Ausbild.', aktiv: 'Aktiv', absage: 'Absage' };
  const ptag = k => PTAG[k] || PS().short(k);
  /* Eine Person ändern: Datei normalisieren, Änderung anwenden, updatedAt setzen (Cockpit führt je Person nach updatedAt zusammen) */
  function partnerDo(id, fn, msg) {
    const p0 = partner(id); if (!p0) return () => {};
    const copy = clone(p0), undo = () => { restore(FILES.p, 'people', copy); toast('Zurückgenommen'); };
    apply(FILES.p, d => {
      const n = P.normalize(d), S = P.ctx(n), p = n.people.find(x => x.id === id); if (!p) return false;
      if (fn(p, S) === false) return false;
      p.updatedAt = Date.now(); d.version = 1; d.people = n.people; d.removed = n.removed;
    }, msg, undo, msg && msg + ' (' + copy.name + ')');
    return undo;
  }
  const pInPipe = p => PS().pipe.includes(p.stage);
  function pSilent(p) { const s = P.silentDays(p); return s == null ? '' : s === 0 ? 'heute Kontakt' : s === 1 ? 'gestern Kontakt' : `${s} Tage still`; }
  function pLine(p) {
    const T = today();
    if (p.date) return `<div class="next${p.date < T ? ' red' : p.date === T ? ' cy' : ''}">Termin ${esc(PS().short(p.stage))}: ${esc(when(p.date))}${p.time ? ' ' + esc(p.time) : ''}${p.date < T ? ', erledigt?' : ''}</div>`;
    if (p.next.text) {
      const c = p.next.date && p.next.date < T ? ' red' : p.next.date === T ? ' cy' : '';
      return `<div class="next${c}">→ ${esc(p.next.text)}${p.next.date ? ' · ' + esc(when(p.next.date)) + (p.next.time ? ' ' + esc(p.next.time) : '') : ''}</div>`;
    }
    if (pInPipe(p) && p.stage !== PS().first && !p.inactive) return '<div class="next none">kein nächster Schritt</div>';
    return '';
  }
  function pChecksTxt(p) { const c = (PS().by[p.stage] || {}).checks || []; return c.length ? `${c.filter(k => p.checks[k]).length}/${c.length} Punkte` : ''; }
  const pItem = p => {
    const meta = [p.source, p.under ? 'unter ' + p.under : '', pChecksTxt(p), pInPipe(p) ? pSilent(p) : ''].filter(Boolean);
    return `<div class="item tap" data-pid="${esc(p.id)}" data-act="p-open"><span class="tag${pInPipe(p) ? '' : ' grey'}">${esc(ptag(p.stage))}</span>
      <div class="body"><div class="tx">${esc(p.name)}</div>${pLine(p)}${meta.length ? `<div class="meta">${meta.map(esc).join(' · ')}</div>` : ''}</div></div>`;
  };
  const pPostBtns = '<button class="mini" data-act="p-post" data-d="1">Morgen</button><button class="mini" data-act="p-post" data-d="3">+3</button><button class="mini" data-act="p-post" data-d="7">+7</button>';
  function pAgendaItem(it) {
    const p = it.p;
    const w = it.overdue ? `<span class="red">${it.kind === 'meeting' ? 'war ' : 'überfällig · '}${esc(when(it.date))}</span>` : `<span class="cy">heute${it.time ? ' ' + esc(it.time) : ''}</span>`;
    const acts = it.kind === 'step' ? `<button class="mini main" data-act="p-done">✓ Erledigt</button>${pPostBtns}`
      : `${pInPipe(p) ? '<button class="mini main" data-act="p-adv">Erledigt, weiter</button>' : ''}<button class="mini" data-act="p-meet">Neuer Termin</button>`;
    return `<div class="item wrap" data-pid="${esc(p.id)}"><span class="tag">${esc(ptag(p.stage))}</span>
      <div class="body tap" data-act="p-open"><div class="tx">${esc(p.name)}</div><div class="meta">${w} · ${esc(it.text)}</div></div><div class="acts">${acts}</div></div>`;
  }
  const pBacklogItem = p => `<div class="item wrap" data-pid="${esc(p.id)}"><span class="tag">${esc(ptag(p.stage))}</span>
    <div class="body tap" data-act="p-open"><div class="tx">${esc(p.name)}</div><div class="meta">${esc(pSilent(p) || 'noch kein Kontakt')}${p.info ? ' · ' + esc(p.info) : ''}</div></div>
    <div class="acts"><button class="mini main" data-act="p-step">Nächsten Schritt planen</button><button class="mini warn" data-act="p-inactive">Inaktiv</button></div></div>`;

  function pSheet(id) {
    const p = partner(id); if (!p) return;
    const S = PS(), T = today(), checks = (S.by[p.stage] || {}).checks || [], i = S.pipe.indexOf(p.stage), nx = i >= 0 ? (S.pipe[i + 1] || S.goal) : '';
    const log = p.log.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.ts || 0) - (a.ts || 0)).slice(0, 20);
    const head = [S.name(p.stage), p.source, p.under ? 'unter ' + p.under : (S.by[p.stage] || {}).team ? 'direkt' : ''].filter(Boolean);
    const lc = P.lastContact(p);
    sheet(`<div data-pid="${esc(p.id)}"><h2>${esc(p.name)}</h2><p class="meta">${head.map(esc).join(' · ')}</p>
      ${p.inactive ? `<div class="banner"><span>Inaktiv seit ${esc(when(p.inactiveSince))}${p.inactiveReason ? ' · ' + esc(p.inactiveReason) : ''}</span><button class="mini" data-act="p-wake">Reaktivieren</button></div>` : ''}
      ${p.stage === 'absage' ? `<div class="banner"><span>Absage${p.lostReason ? ': ' + esc(p.lostReason) : ''}</span><button class="mini" data-act="p-revive">Reaktivieren</button></div>` : ''}
      ${nx ? `<div class="acts flush" style="margin-top:12px"><button class="mini main" data-act="p-adv" style="flex:1">${esc(S.short(p.stage))} erledigt → ${esc(S.name(nx))}</button></div>` : ''}
      ${p.stage !== 'absage' ? `<div class="card"><div class="lbl">Termin ${esc(S.short(p.stage))}</div>
        <div class="big${p.date && p.date < T ? ' red' : ''}">${p.date ? esc(deDate(p.date)) + (p.time ? ' · ' + esc(p.time) : '') : '<span class="meta">kein Termin</span>'}</div>
        <div class="acts"><button class="mini" data-act="p-meet">${p.date ? 'Ändern' : 'Termin eintragen'}</button></div></div>` : ''}
      ${checks.length ? `<div class="card"><div class="lbl">Prüfpunkte ${esc(S.short(p.stage))}</div><ul class="subs">${checks.map((k, n) => `<li class="tap${p.checks[k] ? ' on' : ''}" data-act="p-check" data-k="${n}"><i>${p.checks[k] ? '✓' : ''}</i><span>${esc(k)}</span>${p.checks[k] ? `<span class="v">${esc(when(p.checks[k]))}</span>` : ''}</li>`).join('')}</ul></div>` : ''}
      ${p.stage !== 'absage' ? `<div class="card"><div class="lbl">Nächster Schritt</div>
        ${p.next.text ? `<div class="big${p.next.date && p.next.date < T ? ' red' : ''}">${esc(p.next.text)}</div><div class="meta">${p.next.date ? esc(deDate(p.next.date)) + (p.next.time ? ' · ' + esc(p.next.time) : '') : 'ohne Datum'}</div>
          <div class="acts"><button class="mini main" data-act="p-done">✓ Erledigt</button>${pPostBtns}<button class="mini" data-act="p-step">Ändern</button></div>`
          : `<div class="big ${pInPipe(p) && !p.date ? 'gold' : 'meta'}">Kein nächster Schritt</div><div class="acts"><button class="mini main" data-act="p-step">Planen</button></div>`}</div>` : ''}
      <div class="acts flush" style="margin-top:10px"><button class="mini" data-act="p-contact">Kontakt gehabt</button><button class="mini" data-act="p-note">Notiz</button>${p.stage !== 'absage' && !p.inactive ? '<button class="mini warn" data-act="p-inactive">Inaktiv</button>' : ''}</div>
      <p class="meta" style="margin-top:10px">Letzter Kontakt: ${lc ? esc(deDate(lc)) + ' (' + esc(pSilent(p)) + ')' : 'noch keiner'}</p>
      ${p.info ? `<h3>Kurzinfo</h3><p class="note" style="color:var(--mute);font-size:14px;margin:0">${esc(p.info)}</p>` : ''}
      <h3>Verlauf</h3>${log.length ? '<div class="logl">' + log.map(e => `<div class="${e.kind === 'plan' ? 'plan' : ''}"><span>${esc(e.date ? e.date.slice(8, 10) + '.' + e.date.slice(5, 7) + '.' : '')}</span><p style="margin:0">${esc(e.text)}</p></div>`).join('') + '</div>' : '<p class="empty">Noch kein Verlauf.</p>'}
      <div class="actions"><button class="btn" data-close>Schließen</button></div></div>`);
  }
  const pBack = id => `<button type="button" class="btn" data-pback="${esc(id)}">Zurück</button>`;
  function pBindBack(d) { d.querySelectorAll('[data-pback]').forEach(b => { b.onclick = e => { e.preventDefault(); pSheet(b.dataset.pback); }; }); }
  function pStepDone(id) {
    const p = partner(id); if (!p || !p.next.text) return;
    const text = p.next.text, undo = partnerDo(id, p2 => p2.next.text === text && P.doneNext(p2), 'Erledigt ✓');
    pStepForm(id, { text, undo });
  }
  function pStepForm(id, after) {
    const p = partner(id); if (!p) return;
    const n = after ? { text: '', date: plus(3), time: '' } : p.next;
    sheet(`<form><h2>${after ? 'Erledigt ✓ Wie geht’s weiter?' : 'Nächster Schritt'}</h2><p class="meta">${esc(p.name)}${after ? ' · ' + esc(after.text) : ''}</p>
      <label class="field" style="margin-top:12px"><span>Was ist der nächste Schritt?</span><input name="text" value="${esc(n.text)}" placeholder="z. B. Kick-off ausmachen, zum OWE anmelden"></label>
      ${qdField('Wann?', 'date', n.date)}${timeField('time', n.time)}
      <div class="actions">${after ? '<button type="button" class="btn" data-close>Kein weiterer Schritt</button>' : pBack(id)}<button class="btn main">Speichern</button></div>${after ? afterBtns : ''}
      ${!after && p.next.text ? '<div class="actions" style="margin-top:8px"><button type="button" class="btn danger" style="flex:1" data-rm>Schritt entfernen</button></div>' : ''}</form>`, d => {
      pBindBack(d); if (after) bindAfter(d, after);
      const f = d.querySelector('form'); setTimeout(() => f.text.focus(), 250);
      const rm = d.querySelector('[data-rm]');
      if (rm) rm.onclick = () => { d.close(); partnerDo(id, p2 => P.setNext(p2, ''), 'Schritt entfernt'); };
      f.onsubmit = e => {
        e.preventDefault(); const v = formVals(f); if (!v.text) { f.text.focus(); return; }
        d.close(); partnerDo(id, p2 => P.setNext(p2, v.text, v.date, v.time), 'Nächster Schritt gespeichert');
      };
    });
  }
  function pMeetForm(id) {
    const p = partner(id); if (!p) return;
    sheet(`<form><h2>Termin ${esc(PS().short(p.stage))}</h2><p class="meta">${esc(p.name)} · z. B. Kennenlern-Call, Kick-off, OWE, Onboarding</p>
      <div style="margin-top:12px">${qdField('Datum', 'date', p.date, false)}</div>${timeField('time', p.time)}
      <div class="actions">${pBack(id)}<button class="btn main">Speichern</button></div>
      ${p.date ? '<div class="actions" style="margin-top:8px"><button type="button" class="btn danger" style="flex:1" data-rm>Termin entfernen</button></div>' : ''}</form>`, d => {
      pBindBack(d);
      const f = d.querySelector('form');
      const rm = d.querySelector('[data-rm]');
      if (rm) rm.onclick = () => { d.close(); partnerDo(id, (p2, S) => { if (!P.setDate(S, p2, '')) return false; }, 'Termin entfernt'); };
      f.onsubmit = e => { e.preventDefault(); const v = formVals(f); if (!v.date) return; d.close(); partnerDo(id, (p2, S) => { if (!P.setDate(S, p2, v.date, v.time)) return false; }, 'Termin gespeichert'); };
    });
  }
  /* Stufe erledigt → nächste Stufe; danach gleich nach dem nächsten Schritt fragen */
  function pAdvance(id) {
    const p = partner(id); if (!p) return;
    const S = PS(), i = S.pipe.indexOf(p.stage); if (i < 0) return;
    const to = S.pipe[i + 1] || S.goal;
    dlg().close();
    partnerDo(id, (p2, S2) => { if (!P.advance(S2, p2)) return false; }, `Jetzt: ${S.name(to)}`);
    if (to !== S.goal) setTimeout(() => pStepForm(id, false), 350);
  }
  function pTextForm(id, kind) {
    const p = partner(id); if (!p) return;
    const contact = kind === 'contact';
    sheet(`<form><h2>${contact ? 'Kontakt gehabt' : 'Notiz'}</h2><p class="meta">${esc(p.name)} · keine Gesundheits-, Konto- oder Steuerdaten</p>
      <label class="field" style="margin-top:12px"><span>${contact ? 'Was war? (optional)' : 'Notiz'}</span><textarea name="text" rows="${contact ? 2 : 3}" placeholder="${contact ? 'z. B. Telefoniert, will zum nächsten OWE' : ''}"></textarea></label>
      ${contact && p.stage !== 'absage' ? `<h3>Nächster Schritt</h3><label class="field"><span>Was ist der nächste Schritt?</span><input name="next" value="${esc(p.next.text)}" placeholder="z. B. Kick-off ausmachen"></label>${qdField('Wann?', 'date', p.next.text ? p.next.date : plus(3))}` : ''}
      <div class="actions">${pBack(id)}<button class="btn main">Speichern</button></div></form>`, d => {
      pBindBack(d);
      const f = d.querySelector('form'); if (!contact) setTimeout(() => f.text.focus(), 250);
      f.onsubmit = e => {
        e.preventDefault(); const v = formVals(f); if (!contact && !v.text) return; d.close();
        partnerDo(id, p2 => { if (contact) { P.contact(p2, v.text); if (v.next) P.setNext(p2, v.next, v.date, p2.next.text === v.next ? p2.next.time : ''); } else P.addLog(p2, v.text, 'note'); }, contact ? 'Kontakt vermerkt ✓' : 'Notiz gespeichert');
      };
    });
  }
  function pInactiveForm(id) {
    const p = partner(id); if (!p) return;
    sheet(`<form><h2>Auf inaktiv setzen?</h2><p class="meta">${esc(p.name)} verschwindet aus „Heute“ und dem Rückstau. Die Stufe bleibt, du kannst jederzeit reaktivieren.</p>
      <label class="field" style="margin-top:12px"><span>Grund (optional)</span><input name="reason" placeholder="z. B. meldet sich nach dem Urlaub"></label>
      <div class="actions">${pBack(id)}<button class="btn main">Inaktiv setzen</button></div></form>`, d => {
      pBindBack(d);
      const f = d.querySelector('form');
      f.onsubmit = e => { e.preventDefault(); const v = formVals(f); d.close(); partnerDo(id, (p2, S) => { if (!P.setInactive(S, p2, true, v.reason)) return false; }, 'Auf inaktiv gesetzt'); };
    });
  }
  function pNewForm() {
    if (!st.p) return toast('Partner-Datei nicht geladen.', null, true);
    const S = PS();
    sheet(`<form><h2>Neuer Partner-Kontakt</h2>
      <label class="field" style="margin-top:12px"><span>Name</span><input name="pname" required autocomplete="off"></label>
      <div class="two"><label class="field"><span>Quelle</span><input name="source" list="psrcs" placeholder="z. B. LinkedIn"><datalist id="psrcs">${P.SOURCES.map(s => `<option value="${esc(s)}">`).join('')}</datalist></label>
      <label class="field"><span>Stufe</span><select name="stage">${S.stages.map(s => `<option value="${s.key}"${s.key === (S.keys.includes('kennenlernen') ? 'kennenlernen' : S.first) ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label></div>
      <label class="field"><span>Steht unter (leer = direkt bei dir)</span><input name="under" placeholder="z. B. Max Mustermann"></label>
      <label class="field"><span>Kurzinfo</span><textarea name="info" rows="2" placeholder="Wie kennt ihr euch, was reizt die Person?"></textarea></label>
      <h3>Nächster Schritt</h3><label class="field"><span>Was ist der nächste Schritt?</span><input name="next" placeholder="z. B. Kennenlern-Call ausmachen"></label>${qdField('Wann?', 'date', plus(1))}
      <div class="actions"><button type="button" class="btn" data-close>Abbrechen</button><button class="btn main">Anlegen</button></div></form>`, d => {
      const f = d.querySelector('form'); setTimeout(() => f.elements.pname.focus(), 250);
      f.onsubmit = e => {
        e.preventDefault(); const v = formVals(f); if (!v.pname) return; d.close();
        const nid = P.uid(), n = Date.now();
        apply(FILES.p, x => {
          const nn = P.normalize(x), S2 = P.ctx(nn); if (nn.people.some(y => y.id === nid)) return false;
          const p = P.normalize({ people: [{ id: nid, name: v.pname, source: v.source, stage: v.stage, under: v.under, info: v.info, createdAt: n, updatedAt: n }], stages: nn.stages }).people[0];
          P.addLog(p, 'Angelegt' + (p.source ? ' (Quelle: ' + p.source + ')' : '') + (p.stage !== S2.first ? ' in ' + S2.name(p.stage) : ''), 'step');
          if (v.next) P.setNext(p, v.next, v.date);
          nn.people.push(p); x.version = 1; x.people = nn.people; x.removed = nn.removed;
        }, 'Partner-Kontakt angelegt');
      };
    });
  }
  function partnerListHtml() {
    const c = P.calc(st.p, today()), S = c.S, q = st.pQ.trim().toLowerCase();
    if (q) {
      const m = st.p.people.filter(p => [p.name, p.info, p.source, p.under, p.next.text].join(' ').toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name));
      return m.length ? '<h3>Treffer · ' + m.length + '</h3>' + list(m, pItem) : '<p class="empty" style="margin-top:12px">Niemand gefunden.</p>';
    }
    const v = st.pView;
    if (v === 'heute') {
      if (!st.p.people.length) return '<div class="okmsg" style="margin-top:12px">Noch keine Partner-Kontakte. Mit dem Plus legst du den ersten an.</div>';
      const h = sec('Fällig', list(c.agenda, pAgendaItem), 'hl') + sec('Rückstau · ohne nächsten Schritt', list(c.backlog, pBacklogItem), 'gold') + sec('Demnächst (7 Tage)', list(c.upcoming, pItem));
      return c.agenda.length || c.backlog.length ? h : '<div class="okmsg" style="margin-top:12px">Für heute ist alles erledigt ✓</div>' + h;
    }
    if (v === 'pipeline') {
      const act = st.p.people.filter(p => p.stage !== 'absage' && !p.inactive);
      let h = `<div class="pipe">${S.stages.map(s => `<button class="stage${st.pStage === s.key ? ' on' : ''}" data-act="pstage" data-v="${s.key}"><b>${act.filter(p => p.stage === s.key).length}</b><span>${esc(ptag(s.key))}</span></button>`).join('')}</div>`;
      for (const s of S.stages.slice().reverse()) {
        if (st.pStage && st.pStage !== s.key) continue;
        const arr = act.filter(p => p.stage === s.key).sort((a, b) => (a.date || a.next.date || '9999').localeCompare(b.date || b.next.date || '9999') || a.name.localeCompare(b.name));
        h += sec(esc(s.name) + ' · ' + arr.length, list(arr, pItem));
      }
      return h;
    }
    if (v === 'team') {
      const keys = S.stages.filter(s => s.team).map(s => s.key), arr = st.p.people.filter(p => keys.includes(p.stage) && !p.inactive);
      return `<div class="kpis" style="margin-top:12px"><div><b>${c.team}</b><span>im Team</span></div><div><b>${c.teamDirect}</b><span>direkt</span></div>${S.keys.includes('owe') ? `<div><b>${c.halfYear.owe}</b><span>OWE im Halbjahr</span></div>` : ''}</div>`
        + (arr.length ? S.stages.filter(s => s.team).reverse().map(s => sec(esc(s.name), list(arr.filter(p => p.stage === s.key), pItem))).join('') : '<p class="empty">Ab dem Onboarding zählt ein Partner hier mit.</p>');
    }
    const h = sec('Inaktiv · meldet sich gerade nicht', list(c.inactive, pItem)) + sec('Absagen', list(c.lost, pItem));
    return h || '<p class="empty" style="margin-top:12px">Niemand inaktiv, keine Absagen.</p>';
  }
  function viewPartner() {
    if (!st.p) return '<p class="empty">Partner-Datei (partner-daten.json) nicht gefunden.</p>';
    const c = P.calc(st.p, today());
    const n = { heute: c.agenda.length + c.backlog.length, pipeline: c.active, team: c.team, inaktiv: c.inactive.length + c.lost.length };
    return `<input class="search" type="search" id="pq" placeholder="Partner-Kontakt suchen …" value="${esc(st.pQ)}" autocomplete="off">
      <div class="seg">${[['heute', 'Heute'], ['pipeline', 'Pipeline'], ['team', 'Team'], ['inaktiv', 'Inaktiv']].map(([k, t]) => `<button data-act="pv" data-v="${k}" class="${st.pView === k ? 'on' : ''}">${t}${n[k] ? ` <small>${n[k]}</small>` : ''}</button>`).join('')}</div>
      <div id="plist">${partnerListHtml()}</div>`;
  }
  const modeSwitch = () => `<div class="seg mode">${[['kunden', 'Kunden'], ['partner', 'Partner']].map(([k, t]) => `<button data-act="lmode" data-v="${k}" class="${st.leadMode === k ? 'on' : ''}">${t}</button>`).join('')}</div>`;

  /* ---------- Ereignisse ---------- */
  document.addEventListener('click', e => {
    const tab = e.target.closest('#tabs button');
    if (tab) { goTab(tab.dataset.tab); return; }
    const go = e.target.closest('[data-go]');
    if (go) { const g = go.dataset.go;
      if (g === 'leads') { st.leadMode = 'kunden'; st.leadView = 'heute'; st.leadQ = ''; }
      if (g === 'partner') { st.leadMode = 'partner'; st.pView = 'heute'; st.pQ = ''; }
      if (g === 'todos') { st.todoView = 'offen'; st.todoFilter = ''; st.todoQ = ''; }
      if (g === 'zahlungen') st.hhView = 'payments';
      goTab({ partner: 'leads', zahlungen: 'haushalt' }[g] || g); return; }
    const a = e.target.closest('[data-act]'); if (!a) return;
    const act = a.dataset.act, row = a.closest('.item, .hr');
    if (row && row.classList.contains('leaving')) return; // Doppeltipp
    /* Abhaken in einer Liste: Haken kurz zeigen, dann verschwindet die Zeile */
    const tick = fn => { if (!row || row.classList.contains('done') || !a.classList.contains('check')) return fn(); a.classList.add('on'); row.classList.add('done', 'leaving'); setTimeout(fn, 260); };
    const todo = a.closest('[data-todo]'), rt = a.closest('[data-routine]'), hb = a.closest('[data-habit]'), ld = a.closest('[data-lead]'), pe = a.closest('[data-pid]');
    const pid = pe && pe.dataset.pid;
    const P_ACTS = { 'p-open': pSheet, 'p-done': pStepDone, 'p-step': id => pStepForm(id, false), 'p-meet': pMeetForm, 'p-adv': pAdvance,
      'p-contact': id => pTextForm(id, 'contact'), 'p-note': id => pTextForm(id, 'note'), 'p-inactive': pInactiveForm };
    const lid = ld && ld.dataset.lead;
    const inSheet = !!a.closest('dialog');
    const L_ACTS = { lead: leadSheet, 'l-done': leadStepDone, 'l-step': id => stepForm(id, false), 'l-meet': meetForm, 'l-complete': completeForm,
      'l-contact': contactForm, 'l-note': noteForm, 'l-inactive': inactiveForm };
    if (act === 'toggle' && todo) tick(() => toggleTodo(todo.dataset.todo));
    else if (act === 't-later' && todo) moveTodos([todo.dataset.todo], plus(1), 'Auf morgen verschoben');
    else if (act === 'tag') { const k = a.closest('[data-tag]').dataset.tag; if (k.startsWith('t:')) tick(() => tagToggle(k)); else tagToggle(k); }
    else if (act === 'flip') { st.open[a.dataset.v] = !st.open[a.dataset.v]; render(); }
    else if (act === 'eingang') eingangSheet(a.dataset.id);
    else if (act === 'lost-ok') { st.lost = []; localStorage.removeItem(LOST); render(); }
    else if (act === 'ropen' && rt) routineSheet(rt.dataset.routine);
    else if (act === 'edit' && todo) todoDialog(todo.dataset.todo);
    else if (act === 'rdone' && rt) { if (inSheet) dlg().close(); tick(() => routineDone(rt.dataset.routine)); }
    else if (act === 'habit' && hb) tickHabit(hb.dataset.habit, Number(a.dataset.i));
    else if (act === 'l-complete' && lid && lead(lid) && lead(lid).stage === 'potenzial') contactForm(lid);
    else if (L_ACTS[act] && lid) L_ACTS[act](lid);
    else if (P_ACTS[act] && pid) P_ACTS[act](pid);
    else if (act === 'p-post' && pid) { if (inSheet) dlg().close(); const n = Number(a.dataset.d); partnerDo(pid, p2 => { if (!P.postpone(p2, plus(n))) return false; }, 'Verschoben auf ' + when(plus(n))); }
    else if (act === 'p-check' && pid) { const p = partner(pid), k = ((PS().by[p.stage] || {}).checks || [])[Number(a.dataset.k)]; if (!k) return; const on = !p.checks[k]; dlg().close(); partnerDo(pid, p2 => { if (!P.setCheck(p2, k, on)) return false; }, on ? '✓ ' + k : 'Zurückgenommen: ' + k); setTimeout(() => pSheet(pid), 300); }
    else if (act === 'p-wake' && pid) { dlg().close(); partnerDo(pid, (p2, S) => { if (!P.setInactive(S, p2, false)) return false; }, 'Reaktiviert'); }
    else if (act === 'p-revive' && pid) { dlg().close(); partnerDo(pid, (p2, S) => { if (!P.move(S, p2, p2.prevStage && p2.prevStage !== 'absage' && S.keys.includes(p2.prevStage) ? p2.prevStage : S.first)) return false; }, 'Reaktiviert'); }
    else if (act === 'lmode') { st.leadMode = a.dataset.v; localStorage.setItem('tk-handy-leadmode', st.leadMode); render(); }
    else if (act === 'pv') { st.pView = a.dataset.v; st.pQ = ''; st.pStage = ''; render(); }
    else if (act === 'pstage') { st.pStage = st.pStage === a.dataset.v ? '' : a.dataset.v; render(); }
    else if (act === 'l-post' && lid) { if (inSheet) dlg().close(); postpone(lid, Number(a.dataset.d)); }
    else if (act === 'l-wake' && lid) { dlg().close(); leadDo(lid, l2 => { if (!L.setInactive(l2, false)) return false; }, 'Reaktiviert'); }
    else if (act === 'open-todo') todoDialog(a.dataset.id);
    else if (act === 'open-lead') leadSheet(a.dataset.id);
    else if (act === 'over-today') overdueToToday();
    else if (act === 'go-backlog') { st.leadMode = 'kunden'; st.leadView = 'heute'; st.leadQ = ''; goTab('leads'); }
    else if (act === 'tv') { st.todoView = a.dataset.v; render(); }
    else if (act === 'tf') { st.todoFilter = a.dataset.v; render(); }
    else if (act === 'lv') { st.leadView = a.dataset.v; st.leadQ = ''; st.leadStage = ''; render(); }
    else if (act === 'lstage') { st.leadStage = st.leadStage === a.dataset.v ? '' : a.dataset.v; render(); }
    else if (act === 'hh-view') { st.hhView = a.dataset.v; st.hhQ = ''; st.hhFilter = 'all'; render(); scrollTo(0, 0); }
    else if (act === 'hh-filter') { st.hhFilter = a.dataset.v; if (st.hhView === 'overview') { st.hhView = 'costs'; st.hhQ = ''; } render(); }
    else if (act === 'pay') { if (inSheet) dlg().close(); const id = (a.dataset.id ? a : a.closest('[data-id]')).dataset.id; tick(() => payToggle(id)); }
    else if (act === 'badge') { e.preventDefault(); badgeToggle(); }
    else if (act === 'chatlink') { e.preventDefault(); chatFrage(); }
    else if (act === 'badge-no') { localStorage.setItem(BADGE, '0'); render(); }
    else if (act === 'hh-item') { const k = a.closest('[data-k]'); hhSheet(k.dataset.k, k.dataset.id); }
    else if (act === 'hh-cat') { st.hhView = 'costs'; st.hhQ = ''; st.hhFilter = 'all'; render();
      const s = [...document.querySelectorAll('#hhlist [data-cat]')].find(x => x.dataset.cat === a.dataset.v); if (s) s.scrollIntoView({ block: 'start' }); }
    else if (act === 'sub') subToggle(a.dataset.id);
    else if (act === 'subval') subValForm(a.dataset.id);
    else if (act === 'logout') { e.preventDefault(); if (confirm('Abmelden? Der gespeicherte Stand auf dem Handy wird gelöscht.')) { D.logout(); localStorage.removeItem(CACHE); localStorage.removeItem(LOST); Object.values(wait).forEach(w => { w.length = 0; }); st.c = st.l = st.h = st.p = st.note = null; badge(); showLogin(); } }
  });
  $('#fab').onclick = () => st.tab === 'leads' ? (st.leadMode === 'partner' ? pNewForm() : newLeadForm()) : todoDialog(null);
  chatZeige();
  $('#reload').onclick = () => loadAll();
  const idle = () => !document.hidden && st.c && !dlg().open && !(document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName));
  /* Nach längerer Pause (30 Minuten oder neuer Tag) auch ohne Neustart wieder mit Heute beginnen */
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (hiddenAt && idle() && (Date.now() - hiddenAt > 30 * 60000 || !isToday(hiddenAt))) { if (st.tab !== 'heute') goTab('heute'); else { render(); scrollTo(0, 0); } }
  });
  document.addEventListener('visibilitychange', () => { if (idle() && Date.now() - st.loadedAt > 5000) loadAll(true); });
  window.addEventListener('online', () => { if (st.c) loadAll(true); });
  /* Selbst aktuell halten: „Heute“ alle 20 Sekunden, andere Ansichten jede Minute. Unveränderte Dateien werden dabei nicht neu geladen. */
  setInterval(() => { if (idle() && Date.now() - st.loadedAt > (st.tab === 'heute' ? 19000 : 59000)) { render(); loadAll(true); } }, 20000);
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
    if (!D.signedIn()) return showLogin();
    if (!D.LOKAL) { try { st.lost = JSON.parse(localStorage.getItem(LOST)) || []; } catch (e) { st.lost = []; } }
    if (!D.LOKAL && loadCache()) { st.err = false; render(); }
    loadAll();
  })();
  window.__handy = { st, render, goTab, collect, wait }; // nur zum Testen
})();
