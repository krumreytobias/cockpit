/* Handy-Cockpit: Ansichten und Bedienung. Daten liest/schreibt daten.js (OneDrive), Logik kommt aus lib/ (wie im Cockpit). */
(function () {
  'use strict';
  const R = window.Rhythmus, L = window.Leads, H = window.Haushalt, D = window.Daten;
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const FILES = { c: 'cockpit-daten.json', l: 'leadbase-daten.json', h: 'haushalt-daten.json' };
  const st = { tab: localStorage.getItem('tk-handy-tab') || 'heute', c: null, l: null, h: null, loadedAt: 0, busy: false };
  const TITLES = { heute: 'Heute', todos: 'To-dos', leads: 'LeadBase', ziele: 'Ziele', geld: 'Haushalt' };
  const PRIO = { 1: 'hoch', 2: 'mittel', 3: 'niedrig' };
  const CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>';

  /* ---------- Hilfen ---------- */
  const now = () => new Date();
  const today = () => R.key(now());
  const deDate = k => { const d = R.parse(k); return R.WD[(d.getDay() + 6) % 7 + 1] + ' ' + String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.'; };
  const when = k => { const f = R.fmt(k, now()); return ['heute', 'morgen', 'gestern'].includes(f) ? f : deDate(k); };
  const days = (a, b) => Math.round((R.parse(b) - R.parse(a)) / 864e5);
  const euro = n => (Math.round(n) || 0).toLocaleString('de-DE') + ' €';
  const goals = () => (st.c && st.c.board && st.c.board.goals) || [];
  const goalName = id => (goals().find(g => g.id === id) || {}).title || '';
  const isoWeek = d => { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return { y: t.getUTCFullYear(), w: Math.ceil(((t - y0) / 864e5 + 1) / 7) }; };
  const WK = () => { const w = isoWeek(now()); return w.y + '-W' + w.w; };

  let toastTimer;
  function toast(msg, undo, err) {
    const t = $('#toast'); clearTimeout(toastTimer);
    t.className = 'toast' + (err ? ' err' : ''); t.innerHTML = `<span>${esc(msg)}</span>` + (undo ? '<button>Rückgängig</button>' : '');
    t.hidden = false;
    if (undo) t.querySelector('button').onclick = () => { t.hidden = true; undo(); };
    toastTimer = setTimeout(() => { t.hidden = true; }, undo ? 5000 : 3500);
  }

  /* ---------- Laden ---------- */
  async function loadAll(quiet) {
    if (st.busy) return;
    st.busy = true; $('#reload').classList.add('spin');
    try {
      const [c, l, h] = await Promise.all([D.load(FILES.c), D.load(FILES.l).catch(() => null), D.load(FILES.h).catch(() => null)]);
      if (!c) throw new Error('Die Datei cockpit-daten.json wurde im OneDrive nicht gefunden.');
      st.c = c.data; st.c.todos = st.c.todos || []; st.c.routines = st.c.routines || [];
      st.l = l ? L.normalize(l.data) : null; st.h = h ? H.normalize(h.data) : null; st.loadedAt = Date.now();
      render();
    } catch (e) {
      if (e.login) return showLogin();
      if (!quiet || !st.c) toast(e.message, null, true);
    } finally { st.busy = false; $('#reload').classList.remove('spin'); }
  }
  /* Ändern: sofort anzeigen, dann im OneDrive speichern (dort frisch geladen und nur die eine Änderung angewendet). */
  async function apply(file, mutate, msg, undo) {
    const key = file === FILES.c ? 'c' : file === FILES.l ? 'l' : 'h';
    mutate(st[key]); render();
    try {
      const r = await D.change(file, mutate);
      if (r.data) st[key] = key === 'l' ? L.normalize(r.data) : key === 'h' ? H.normalize(r.data) : r.data;
      render();
      toast(r.lokal ? msg + ' (Testmodus, nicht gespeichert)' : msg, undo);
    } catch (e) {
      if (e.login) return showLogin();
      toast(e.message, null, true); loadAll(true);
    }
  }

  /* ---------- To-dos ---------- */
  const openTodos = () => st.c.todos.filter(t => !t.done);
  function groupTodos(list) {
    const T = today(), g = { over: [], today: [], week: [], later: [], none: [] };
    for (const t of list) {
      if (!t.due) g.none.push(t); else if (t.due < T) g.over.push(t); else if (t.due === T) g.today.push(t);
      else if (days(T, t.due) <= 7) g.week.push(t); else g.later.push(t);
    }
    const byDue = (a, b) => a.due.localeCompare(b.due) || (a.prio || 2) - (b.prio || 2);
    ['over', 'today', 'week', 'later'].forEach(k => g[k].sort(byDue));
    g.none.sort((a, b) => (a.order ?? 1e15) - (b.order ?? 1e15));
    return g;
  }
  const todoItem = t => {
    const meta = [t.due ? (t.due < today() && !t.done ? `<span class="red">${esc(when(t.due))}</span>` : esc(when(t.due))) : '', esc(t.area), esc(goalName(t.goal))].filter(Boolean).join(' · ');
    return `<div class="item${t.done ? ' done' : ''}" data-todo="${esc(t.id)}"><button class="check p${t.prio || 2}${t.done ? ' on' : ''}" data-act="toggle" aria-label="erledigt">${CHECK}</button>
      <div class="body" data-act="edit"><div class="tx">${esc(t.text)}</div>${meta ? `<div class="meta">${meta}</div>` : ''}${t.notes ? `<div class="note clamp">${esc(t.notes)}</div>` : ''}</div></div>`;
  };
  const block = (title, list, cls, fn) => list.length ? `<h3 class="${cls || ''}">${title} · ${list.length}</h3><div class="list">${list.map(fn).join('')}</div>` : '';

  function toggleTodo(id) {
    const t0 = st.c.todos.find(t => t.id === id); if (!t0) return;
    const to = !t0.done;
    const set = v => d => { const t = (d.todos || []).find(x => x.id === id); if (!t) return false; t.done = v; t.doneAt = v ? Date.now() : 0; t.updatedAt = Date.now(); };
    apply(FILES.c, set(to), to ? 'Erledigt ✓' : 'Wieder offen', () => apply(FILES.c, set(!to), 'Zurückgenommen'));
  }

  function todoDialog(id) {
    const t = id ? st.c.todos.find(x => x.id === id) : null;
    const v = t || { text: '', prio: 2, due: '', area: '', goal: '', notes: '' };
    const areas = [...new Set(st.c.todos.map(x => x.area).filter(Boolean))].sort();
    const dlg = $('#dlg');
    dlg.innerHTML = `<form method="dialog"><h2>${t ? 'To-do bearbeiten' : 'Neues To-do'}</h2>
      <label class="field"><span>Was ist zu tun?</span><textarea name="text" required>${esc(v.text)}</textarea></label>
      <div class="field"><span>Priorität</span><div class="seg" data-prio="${v.prio || 2}">${[1, 2, 3].map(p => `<button type="button" data-p="${p}" class="${(v.prio || 2) === p ? 'on' : ''}">${PRIO[p]}</button>`).join('')}</div></div>
      <div class="two"><label class="field"><span>Fällig</span><input type="date" name="due" value="${esc(v.due)}"></label>
      <label class="field"><span>Bereich</span><input name="area" list="areas" value="${esc(v.area)}"><datalist id="areas">${areas.map(a => `<option value="${esc(a)}">`).join('')}</datalist></label></div>
      <label class="field"><span>Ziel</span><select name="goal"><option value="">–</option>${goals().map(g => `<option value="${esc(g.id)}"${g.id === v.goal ? ' selected' : ''}>${esc(g.title)}</option>`).join('')}</select></label>
      <label class="field"><span>Notiz</span><textarea name="notes">${esc(v.notes)}</textarea></label>
      <div class="actions">${t ? '<button type="button" class="btn danger" data-del>Löschen</button>' : ''}<button type="button" class="btn" data-close>Abbrechen</button><button class="btn main">Speichern</button></div></form>`;
    const f = dlg.querySelector('form');
    f.querySelectorAll('.seg button').forEach(b => b.onclick = () => { f.querySelectorAll('.seg button').forEach(x => x.classList.toggle('on', x === b)); f.querySelector('.seg').dataset.prio = b.dataset.p; });
    f.querySelector('[data-close]').onclick = () => dlg.close();
    const del = f.querySelector('[data-del]');
    if (del) del.onclick = () => {
      if (!confirm('Dieses To-do löschen?')) return;
      dlg.close();
      apply(FILES.c, d => { const before = (d.todos || []).length; d.todos = (d.todos || []).filter(x => x.id !== id); if (d.todos.length === before) return false; d.removed = d.removed || {}; d.removed[id] = Date.now(); }, 'Gelöscht');
    };
    f.onsubmit = e => {
      e.preventDefault();
      const fd = new FormData(f), text = String(fd.get('text')).trim(); if (!text) return;
      const vals = { text, prio: Number(f.querySelector('.seg').dataset.prio) || 2, due: String(fd.get('due') || ''), area: String(fd.get('area') || '').trim(), goal: String(fd.get('goal') || ''), notes: String(fd.get('notes') || '').trim() };
      dlg.close();
      if (t) apply(FILES.c, d => { const x = (d.todos || []).find(y => y.id === id); if (!x) return false; Object.assign(x, vals, { updatedAt: Date.now() }); }, 'Gespeichert');
      else {
        const n = Date.now(), nt = { id: 'm' + n.toString(36), ...vals, done: false, doneAt: 0, createdAt: n, updatedAt: n, by: '' };
        apply(FILES.c, d => { d.todos = d.todos || []; if (d.todos.some(x => x.id === nt.id)) return false; const x = { ...nt }; if (!x.due) x.order = Math.max(0, ...d.todos.map(y => Number(y.order) || 0)) + 1; d.todos.unshift(x); }, 'To-do angelegt');
      }
    };
    dlg.showModal();
  }

  /* ---------- Rollierende Aufgaben ---------- */
  const rank = { overdue: 0, due: 1, ok: 2 };
  const openRoutines = () => st.c.routines.map(t => [t, R.status(t, now())]).filter(([, s]) => s.state !== 'ok')
    .sort(([a, x], [b, y]) => rank[x.state] - rank[y.state] || y.late - x.late || (a.prio || 2) - (b.prio || 2));
  const routineItem = ([t, s]) => {
    const stx = s.state === 'overdue' ? `<span class="red">überfällig${s.late > 1 ? ' seit ' + s.late + ' Tagen' : ' seit gestern'}</span>` : s.end !== s.start ? 'fällig bis ' + esc(when(s.end)) : 'heute fällig';
    return `<div class="item" data-routine="${esc(t.id)}"><button class="check p${t.prio || 2}" data-act="rdone" aria-label="abhaken">${CHECK}</button>
      <div class="body"><div class="tx">${esc(t.text)}</div><div class="meta">${stx} · ${esc(R.describe(t.rule))}</div></div></div>`;
  };
  function routineDone(id) {
    const done = d => { const t = (d.routines || []).find(x => x.id === id); if (!t) return false; const s = R.status(t, now()); if (s.state === 'ok') return false;
      t.doneFor = s.occ; t.log = (t.log || []).concat({ for: s.occ, at: Date.now() }).slice(-30); t.updatedAt = Date.now(); };
    const undo = d => { const t = (d.routines || []).find(x => x.id === id); if (!t || !(t.log || []).length) return false;
      t.log.pop(); t.doneFor = t.log.length ? t.log[t.log.length - 1].for : ''; t.updatedAt = Date.now(); };
    apply(FILES.c, done, 'Abgehakt ✓', () => apply(FILES.c, undo, 'Zurückgenommen'));
  }

  /* ---------- Wochenziele ---------- */
  function habitsHtml() {
    const w = (st.c.progress && st.c.progress.weeks && st.c.progress.weeks[WK()]) || {};
    const hs = (st.c.board && st.c.board.habits) || [];
    if (!hs.length) return '<p class="empty">Keine Wochenziele.</p>';
    return '<div class="list">' + hs.map(h => {
      const n = Number(w[h.id]) || 0, g = Number(h.goal) || 1;
      return `<div class="habit" data-habit="${esc(h.id)}"><div class="row"><div><div class="tx"><b>${esc(h.title)}</b></div>${h.note ? `<div class="meta">${esc(h.note)}</div>` : ''}</div><b class="${n >= g ? 'ok' : ''}">${n} / ${g}</b></div>
        <div class="dots">${Array.from({ length: g }, (_, i) => `<button data-act="habit" data-i="${i}" class="${i < n ? 'on' : ''}" aria-label="${i + 1}"></button>`).join('')}</div></div>`;
    }).join('') + '</div>';
  }
  function tickHabit(hid, i) {
    const key = WK();
    const set = d => { d.progress = d.progress || {}; d.progress.weeks = d.progress.weeks || {}; const w = d.progress.weeks[key] = d.progress.weeks[key] || {};
      const cur = Number(w[hid]) || 0; w[hid] = i < cur ? i : i + 1; w._h = ((d.board && d.board.habits) || []).map(h => ({ id: h.id, title: h.title, goal: h.goal })); };
    apply(FILES.c, set, 'Wochenziel aktualisiert');
  }

  /* ---------- Leads ---------- */
  const leadMeta = l => [l.date ? when(l.date) + (l.time ? ' ' + l.time : '') : (L.MEETINGS.includes(l.stage) || l.stage === 'gespraech' ? 'Termin offen' : ''), l.source,
    l.stage === 't1' && l.t1via ? 'T1 ' + l.t1via : '', l.stage === 't3' && !l.mailSent ? 'Konzept-Mail offen' : '', l.t2plus ? 'T2+' : ''].filter(Boolean).map(esc).join(' · ');
  const leadItem = l => `<div class="item" data-lead="${esc(l.id)}"><span class="tag${L.PIPE.includes(l.stage) ? '' : ' grey'}">${esc(L.SHORT[l.stage])}</span>
    <div class="body" data-act="lead"><div class="tx">${esc(l.name)}</div><div class="meta">${leadMeta(l)}</div>${l.info ? `<div class="note clamp">${esc(l.info)}</div>` : ''}</div></div>`;
  function leadDialog(id) {
    const l = st.l.leads.find(x => x.id === id); if (!l) return;
    const log = (l.log || []).slice().sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 12);
    const dlg = $('#dlg');
    dlg.innerHTML = `<h2>${esc(l.name)}</h2><p class="meta">${esc(L.NAME[l.stage])}${leadMeta(l) ? ' · ' + leadMeta(l) : ''}</p>
      ${l.info ? `<p class="note">${esc(l.info)}</p>` : ''}${l.service && l.service.date ? `<p class="meta">Wiedervorlage ${esc(when(l.service.date))}${l.service.topic ? ' · ' + esc(l.service.topic) : ''}</p>` : ''}
      <h3>Verlauf</h3>${log.length ? '<div class="list">' + log.map(e => `<div class="item"><div class="body"><div class="meta">${esc(L.de(e.date) || '')}</div><div>${esc(e.text)}</div></div></div>`).join('') + '</div>' : '<p class="empty">Noch kein Verlauf.</p>'}
      <p class="meta" style="margin-top:12px">Ändern: einfach Claude im Handy-Chat schreiben.</p>
      <div class="actions"><button class="btn" data-close>Schließen</button></div>`;
    dlg.querySelector('[data-close]').onclick = () => dlg.close();
    dlg.showModal();
  }

  /* ---------- Ansichten ---------- */
  function viewHeute() {
    const g = groupTodos(openTodos()), r = openRoutines();
    let h = '';
    h += block('Überfällig', g.over, 'red', todoItem) + block('Heute', g.today, 'hl', todoItem);
    if (!g.over.length && !g.today.length) h += '<h3 class="hl">Heute</h3><p class="empty">Keine To-dos für heute fällig.</p>';
    h += `<h2>Rollierende Aufgaben <small>${r.length} offen</small></h2>` + (r.length ? '<div class="list">' + r.map(routineItem).join('') + '</div>' : '<p class="empty">Nichts offen.</p>');
    if (st.l) {
      const lc = L.calc(st.l, today());
      const soon = lc.thisWeek.filter(l => days(today(), l.date) <= 2);
      if (lc.overdue.length || soon.length) h += '<h2>Leads <small>Termine</small></h2>' + block('Termin vorbei – stattgefunden?', lc.overdue, 'red', leadItem) + block('Heute bis übermorgen', soon, 'hl', leadItem);
    }
    h += `<h2>Wochenziele <small>KW ${isoWeek(now()).w}</small></h2>` + habitsHtml();
    h += block('Nächste 7 Tage', g.week, '', todoItem);
    return h;
  }
  function viewTodos() {
    const g = groupTodos(openTodos());
    const done = st.c.todos.filter(t => t.done && t.doneAt && Date.now() - t.doneAt < 3 * 864e5).sort((a, b) => b.doneAt - a.doneAt);
    const h = block('Überfällig', g.over, 'red', todoItem) + block('Heute', g.today, 'hl', todoItem) + block('Nächste 7 Tage', g.week, '', todoItem)
      + block('Später', g.later, '', todoItem) + block('Ohne Datum', g.none, '', todoItem) + block('Zuletzt erledigt', done, '', todoItem);
    return h ? '<p class="hint">Kreis = erledigt · Text antippen = bearbeiten</p>' + h : '<p class="empty">Alles erledigt. Stark!</p>';
  }
  function viewLeads() {
    if (!st.l) return '<p class="empty">LeadBase-Datei nicht gefunden.</p>';
    const lc = L.calc(st.l, today());
    let h = `<div class="pipe">${L.PIPE.map(k => `<div class="stage"><b>${lc.byStage[k] || 0}</b><span>${esc(L.SHORT[k])}</span></div>`).join('')}</div>`;
    h += block('Termin vorbei – stattgefunden?', lc.overdue, 'red', leadItem) + block('Nächste 7 Tage', lc.thisWeek, 'hl', leadItem)
      + block('Termin offen', lc.openDate, '', leadItem) + block('Service: Wiedervorlage bald', lc.serviceDue, '', leadItem);
    for (const k of L.PIPE.slice().reverse()) {
      const list = st.l.leads.filter(l => l.stage === k).sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || a.name.localeCompare(b.name));
      h += block(L.NAME[k], list, '', leadItem);
    }
    const svc = st.l.leads.filter(l => l.stage === 'service');
    h += block('Service', svc, '', leadItem);
    return h;
  }
  function viewZiele() {
    const b = st.c.board || {}, subs = (st.c.progress && st.c.progress.subs) || {};
    let h = `<h2>Wochenziele <small>KW ${isoWeek(now()).w}</small></h2>` + habitsHtml();
    h += `<h2>Ziele${b.deadline ? ` <small>bis ${esc(L.de(b.deadline))}</small>` : ''}</h2><div class="list">`;
    h += goals().map(g => {
      const d = g.due ? days(today(), g.due) : null;
      return `<div class="goal"><div class="row" style="display:flex;justify-content:space-between;gap:8px"><b>${esc(g.title)}</b><span class="meta">${d != null ? (d > 0 ? 'noch ' + d + ' Tage' : 'Frist erreicht') : ''}</span></div>
        ${g.why ? `<div class="meta">${esc(g.why)}</div>` : ''}<ul>${(g.subs || []).map(s => { const v = subs[s.id]; const ok = s.type === 'check' ? !!v : (s.target && Number(v) >= Number(s.target));
          return `<li class="${ok ? 'done' : ''}">${ok ? '✓' : '○'} ${esc(s.text)}${s.type === 'value' && v != null && v !== '' && v !== true ? ` <span class="meta">(${esc(v)} ${esc(s.unit || '')})</span>` : ''}</li>`; }).join('')}</ul></div>`;
    }).join('') + '</div>';
    return h;
  }
  function viewGeld() {
    if (!st.h) return '<p class="empty">Haushaltsplan-Datei nicht gefunden.</p>';
    const k = H.calc(st.h);
    const pays = st.h.payments.filter(p => !p.done).sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999')).slice(0, 8);
    return `<div class="kpis">
      <div class="kpi"><span>Einnahmen / Monat</span><b>${euro(k.incomeMonth)}</b></div><div class="kpi"><span>Kosten / Monat</span><b>${euro(k.costMonth)}</b></div>
      <div class="kpi"><span>Überschuss / Monat</span><b class="${k.balance < 0 ? 'red' : 'ok'}">${euro(k.balance)}</b></div><div class="kpi"><span>Nettovermögen</span><b>${euro(k.net)}</b></div>
      <div class="kpi"><span>Notfallrücklage (Ziel)</span><b>${euro(k.reserve)}</b></div><div class="kpi"><span>Liquide</span><b class="${k.liquid < k.reserve ? 'red' : 'ok'}">${euro(k.liquid)}</b></div>
      <div class="kpi"><span>Konsumkonto / Monat</span><b>${euro(k.consumer)}</b></div><div class="kpi"><span>Offene Extrazahlungen</span><b>${euro(k.paymentsOpen)}</b></div></div>
      <h2>Anstehende Zahlungen</h2>${pays.length ? '<div class="list">' + pays.map(p => `<div class="item"><div class="body"><div class="tx">${esc(p.name)} · ${euro(H.num(p.amount))}</div><div class="meta">${p.date ? esc(when(p.date)) : 'Datum offen'}${p.notes ? ' · ' + esc(p.notes) : ''}</div></div></div>`).join('') + '</div>' : '<p class="empty">Keine offenen Zahlungen.</p>'}
      <p class="meta" style="margin-top:14px">Nur Kennzahlen. Ändern im Cockpit am PC oder über Claude.</p>`;
  }

  function render() {
    if (!st.c) return;
    const views = { heute: viewHeute, todos: viewTodos, leads: viewLeads, ziele: viewZiele, geld: viewGeld };
    $('#title').textContent = TITLES[st.tab];
    const d = now().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
    $('#sub').textContent = d + ' · aktualisiert ' + new Date(st.loadedAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    $('#main').innerHTML = (D.LOKAL ? '<p class="testmode">Testmodus: Daten vom PC, Änderungen werden nicht gespeichert.</p>' : '') + views[st.tab]();
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === st.tab));
    $('#tabs').hidden = false; $('#fab').hidden = !(st.tab === 'heute' || st.tab === 'todos');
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
    if (tab) { $('#toast').hidden = true; st.tab = tab.dataset.tab; localStorage.setItem('tk-handy-tab', st.tab); render(); scrollTo(0, 0); return; }
    const a = e.target.closest('[data-act]'); if (!a) return;
    const todo = a.closest('[data-todo]'), rt = a.closest('[data-routine]'), hb = a.closest('[data-habit]'), ld = a.closest('[data-lead]');
    if (a.dataset.act === 'toggle' && todo) toggleTodo(todo.dataset.todo);
    else if (a.dataset.act === 'edit' && todo) todoDialog(todo.dataset.todo);
    else if (a.dataset.act === 'rdone' && rt) routineDone(rt.dataset.routine);
    else if (a.dataset.act === 'habit' && hb) tickHabit(hb.dataset.habit, Number(a.dataset.i));
    else if (a.dataset.act === 'lead' && ld) leadDialog(ld.dataset.lead);
  });
  $('#fab').onclick = () => todoDialog(null);
  const CHAT = (window.HANDY_CONFIG || {}).chatUrl;
  if (CHAT) { $('#chat').href = CHAT; $('#chat').hidden = false; }
  $('#reload').onclick = () => loadAll();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && st.c && Date.now() - st.loadedAt > 20000) loadAll(true); });
  setInterval(() => { if (!document.hidden && st.c && !$('#dlg').open) loadAll(true); }, 60000);
  if ('serviceWorker' in navigator && !D.LOKAL && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

  (async () => {
    try { await D.handleRedirect(); } catch (e) { return showLogin(e.message); }
    if (await D.signedIn()) loadAll(); else showLogin();
  })();
})();
