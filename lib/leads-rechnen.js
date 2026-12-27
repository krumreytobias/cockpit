/* LeadBase: Daten-Grundlagen und Prozesslogik (T0–T3).
   Wird vom Cockpit (Browser, als window.Leads) und von werkzeuge/leads.mjs (Node, per require) genutzt.

   Datei leadbase-daten.json:
     leads[] { id, name, source (Quelle = Kanal), refBy (Empfehlungsgeber mit Vertrag, bekommt Provision), direkt (kam ohne Empfehlungsgeber),
               tipp (Kunde, der empfohlen hat: nur Vermerk, zählt als eigenes Geschäft), bestand (Bestandskunde), stage, date, time, info, t2plus, mailSent, t1via: ''|'persönlich'|'website', done: { t0: 'JJJJ-MM-TT', … },
               log: [{ id, ts, date, kind: 'step'|'note'|'plan', text }], service: { date, topic }, lostReason, prevStage,
               next: { text, date, time } (nächster Schritt), contactAt (letzter Kontakt, von Hand), inactive, inactiveSince,
               inactiveReason, createdAt, updatedAt }
     sources[] { id (Name klein geschrieben), name, von: [Empfehlungsgeber dieser Quelle], at } gepflegte Quellen (Reiter „Quellen“).
               Quellen und Empfehlungsgeber, die nur an Kontakten stehen, zählen auch ohne Eintrag dazu (quellen()).
     removed { id: Zeitpunkt } (auch gelöschte Verlaufseinträge, gelöschte Quellen als „q:“ + id) · savedAt
   stage = Stufe, in der der Kontakt gerade steht. date/time = Termin dieser Stufe (bei T0–T3) bzw. nächster Kontakt.
   Ein Termin, der stattgefunden hat, wird in done[stufe] mit Datum vermerkt; der Kontakt rückt eine Stufe weiter
   und hat dort „Termin offen“, bis der nächste Termin eingetragen ist.
   Terminmanagement (Idee aus Arians LeadBase): Jeder aktive Kontakt hat einen Termin oder einen nächsten Schritt.
   Wer keins von beidem hat, steht im „Rückstau“ (längste Funkstille zuerst). „Heute“ zeigt alles Fällige.
   kind 'plan' = Planungseintrag im Verlauf (zählt nicht als Kontakt). Inaktiv = ghostet gerade, Stufe bleibt erhalten. */
(function (root) {
  'use strict';
  const STAGES = [ // [Schlüssel, Spaltenname, Kurzname, Erklärung]
    ['potenzial', 'Potenziale', 'Potenzial', 'Noch nicht angesprochen'],
    ['gespraech', 'In Gesprächen', 'In Gesprächen', 'Im Austausch, Termin ausstehend'],
    ['t0', 'T0 · Kennenlernen', 'T0', 'Kurz informieren, Themen der Beratung'],
    ['t1', 'T1 · Erstberatung', 'T1', 'Analyse, alle Infos aufnehmen'],
    ['t2', 'T2 · Konzept', 'T2', 'Konzeptvorstellung, danach Mail'],
    ['t3', 'T3 · Umsetzung', 'T3', 'Konzeptumsetzung'],
    ['service', 'Service', 'Service', 'Abgeschlossen, Wiedervorlage'],
    ['absage', 'Absagen', 'Absage', 'Vorerst kein Interesse']
  ];
  const KEYS = STAGES.map(s => s[0]);
  const NAME = Object.fromEntries(STAGES.map(s => [s[0], s[1]]));
  const SHORT = Object.fromEntries(STAGES.map(s => [s[0], s[2]]));
  const PIPE = ['potenzial', 'gespraech', 't0', 't1', 't2', 't3'];
  const MEETINGS = ['t0', 't1', 't2', 't3'];
  const T1_VIA = [['persönlich', 'Persönlich', 'Erstberatung im Gespräch mit Tobias'], ['website', 'Website', 'Basisdatenblatt selbst auf der Website ausgefüllt']];
  const viaName = v => (T1_VIA.find(x => x[0] === v) || [, ''])[1];
  const SOURCES = ['Persönlich', 'Empfehlung', 'LinkedIn', 'Instagram', 'Website', 'Event', 'Sonstiges'];

  const uid = () => Math.random().toString(36).slice(2, 9);
  const pad = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const addDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); const t = new Date(y, m - 1, d + n); return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate()); };
  const de = iso => { const [y, m, d] = String(iso || '').split('-'); return d ? `${d}.${m}.${y}` : ''; };
  const sauber = s => String(s || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  const qid = s => sauber(s).toLowerCase();
  const einmal = l => { const da = new Set(); return l.map(sauber).filter(x => x && !da.has(qid(x)) && da.add(qid(x))); };
  const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

  function normalize(d) {
    if (!d || typeof d !== 'object') return null;
    const leads = (Array.isArray(d.leads) ? d.leads : []).filter(x => x && x.name).map(x => {
      const o = Object.assign({ id: '', name: '', source: '', refBy: '', direkt: false, tipp: '', bestand: false, stage: 'potenzial', date: '', time: '', info: '', t2plus: false, mailSent: false, t1via: '',
        done: {}, log: [], service: { date: '', topic: '' }, lostReason: '', prevStage: '', next: null, contactAt: '', inactive: false,
        inactiveSince: '', inactiveReason: '', createdAt: 0, updatedAt: 0 }, x);
      o.id = o.id || uid();
      if (!KEYS.includes(o.stage)) o.stage = 'potenzial';
      if (!isDate(o.date)) o.date = '';
      if (!/^\d{2}:\d{2}$/.test(o.time || '')) o.time = '';
      o.source = sauber(o.source); o.refBy = sauber(o.refBy); o.tipp = sauber(o.tipp); o.bestand = !!o.bestand;
      if (qid(o.source) === 'bestand') { o.source = ''; o.bestand = true; } // früher stand „Bestand“ als Quelle
      o.direkt = !!o.direkt && !!o.source && !o.refBy;
      o.t2plus = !!o.t2plus; o.mailSent = !!o.mailSent;
      if (!T1_VIA.some(v => v[0] === o.t1via)) o.t1via = '';
      o.done = Object.fromEntries(Object.entries(o.done && typeof o.done === 'object' ? o.done : {}).filter(([k]) => MEETINGS.includes(k)));
      o.log = (Array.isArray(o.log) ? o.log : []).filter(e => e && e.text).map(e => Object.assign({ id: uid(), ts: 0, date: '', kind: 'note' }, e));
      o.service = Object.assign({ date: '', topic: '' }, o.service || {});
      const nx = o.next && typeof o.next === 'object' ? o.next : {};
      o.next = { text: String(nx.text || '').trim(), date: isDate(nx.date) ? nx.date : '', time: /^\d{2}:\d{2}$/.test(nx.time || '') ? nx.time : '' };
      if (!o.next.text) o.next = { text: '', date: '', time: '' };
      if (!isDate(o.contactAt)) o.contactAt = '';
      o.inactive = !!o.inactive && PIPE.includes(o.stage);
      if (!o.inactive) { o.inactiveSince = ''; o.inactiveReason = ''; } else if (!isDate(o.inactiveSince)) o.inactiveSince = '';
      o.inactiveReason = String(o.inactiveReason || '');
      o.updatedAt = Number(o.updatedAt) || Number(o.createdAt) || 0;
      return o;
    });
    const sources = new Map();
    (Array.isArray(d.sources) ? d.sources : []).forEach(q => { const name = sauber(q && q.name), id = qid(name); if (id && !sources.has(id)) sources.set(id, { id, name, von: einmal(Array.isArray(q.von) ? q.von : []), at: Number(q.at) || 0 }); });
    const out = { version: 1, leads, sources: [...sources.values()], removed: {}, savedAt: Number(d.savedAt) || 0 };
    const old = Date.now() - 60 * 864e5; // Gelöschtes 60 Tage merken
    Object.entries(d.removed && typeof d.removed === 'object' ? d.removed : {}).forEach(([k, ts]) => { if (Number(ts) > old) out.removed[k] = Number(ts); });
    return out;
  }

  /* Zwei Stände zusammenführen: je Kontakt gewinnt der neuer bearbeitete, Verlaufseinträge werden vereinigt. */
  function merge(a, b) {
    if (!a) return b; if (!b) return a;
    const removed = Object.assign({}, a.removed);
    Object.entries(b.removed).forEach(([k, v]) => { removed[k] = Math.max(removed[k] || 0, v); });
    const byId = new Map();
    [a, b].forEach(s => s.leads.forEach(l => {
      const o = byId.get(l.id);
      if (!o) { byId.set(l.id, JSON.parse(JSON.stringify(l))); return; }
      const win = l.updatedAt > o.updatedAt ? JSON.parse(JSON.stringify(l)) : o, other = win === o ? l : o;
      const ids = new Set(win.log.map(e => e.id));
      other.log.forEach(e => { if (!ids.has(e.id)) win.log.push(JSON.parse(JSON.stringify(e))); });
      byId.set(l.id, win);
    }));
    const leads = [...byId.values()].filter(l => !(removed[l.id] >= l.updatedAt)).map(l => {
      l.log = l.log.filter(e => !removed[e.id]).sort((x, y) => (x.date || '').localeCompare(y.date || '') || x.ts - y.ts);
      return l;
    });
    const newer = (b.savedAt || 0) > (a.savedAt || 0) ? b : a, qs = new Map();
    [a, b].forEach(s => (s.sources || []).forEach(q => { const o = qs.get(q.id); if (!o || q.at > o.at) qs.set(q.id, JSON.parse(JSON.stringify(q))); }));
    const sources = [...qs.values()].filter(q => !(removed['q:' + q.id] >= q.at)).sort((x, y) => x.id.localeCompare(y.id));
    return { version: 1, leads, sources, removed, savedAt: newer.savedAt };
  }

  function addLog(l, text, kind = 'note', date = today()) {
    const e = { id: uid(), ts: Date.now(), date: isDate(date) ? date : today(), kind, text: String(text).trim() };
    if (e.text) l.log.push(e);
    return e;
  }
  const meetingText = (l, s) => s === 't2' && l.t2plus ? 'T2+' : s === 't1' && l.t1via ? `T1 (${l.t1via === 'website' ? 'Basisdatenblatt über Website' : 'persönlich'})` : SHORT[s];

  /* Termin der aktuellen Stufe eintragen (protokolliert „Termin vereinbart“). */
  function setDate(l, date, time = '') {
    date = isDate(date) ? date : ''; time = /^\d{2}:\d{2}$/.test(time || '') ? time : '';
    if (date === l.date && time === l.time) return false;
    l.date = date; l.time = time;
    if (date) addLog(l, (MEETINGS.includes(l.stage) ? `Termin ${meetingText(l, l.stage)} vereinbart` : 'Nächster Kontakt geplant') + `: ${de(date)}${time ? ' ' + time : ''}`, 'step');
    return true;
  }

  /* In eine andere Stufe verschieben (Ziehen im Board oder Auswahl im Dialog). Vorwärts über eine Terminstufe
     hinweg gilt dieser Termin als stattgefunden. */
  function move(l, to, opt = {}) {
    const from = l.stage; if (!KEYS.includes(to) || from === to) return false;
    const day = today(), fi = PIPE.indexOf(from), ti = PIPE.indexOf(to);
    let text;
    if (MEETINGS.includes(from) && fi >= 0 && (ti > fi || to === 'service') && !l.done[from]) {
      l.done[from] = l.date && l.date <= day ? l.date : day;
      text = `${meetingText(l, from)} stattgefunden (${de(l.done[from])})`;
    }
    if (to === 'absage') { l.prevStage = from; l.lostReason = opt.reason !== undefined ? String(opt.reason) : l.lostReason; text = 'Absage' + (l.lostReason ? ': ' + l.lostReason : ''); }
    else if (to === 'service') { l.service = { date: opt.serviceDate || l.service.date || '', topic: opt.topic !== undefined ? opt.topic : l.service.topic || '' }; text = (text ? text + ' · ' : '') + 'abgeschlossen → Service' + (l.service.date ? ` (Wiedervorlage ${de(l.service.date)})` : ''); }
    else if (from === 'absage') text = `Reaktiviert → ${NAME[to]}`;
    else if (from === 'service') text = `Neues Thema → ${NAME[to]}` + (l.service.topic ? ` (${l.service.topic})` : '');
    else text = (text ? text + ' → ' : (ti < fi ? 'Zurück zu ' : 'Weiter zu ')) + NAME[to];
    l.stage = to; l.date = ''; l.time = '';
    if (!PIPE.includes(to)) { l.inactive = false; l.inactiveSince = ''; l.inactiveReason = ''; }
    if (to === 'absage') l.next = { text: '', date: '', time: '' };
    if (to !== 't2') l.t2plus = false;
    if (to === 't3' && from === 't2') l.mailSent = !!(opt.mailSent ?? l.mailSent);
    if (to === 't2' && fi < PIPE.indexOf('t2')) l.mailSent = false;
    addLog(l, text, 'step', day);
    return true;
  }

  /* Der Termin der aktuellen Stufe hat stattgefunden: eine Stufe weiter (bei T2 wahlweise T2+, bei T3 in den Service). */
  function complete(l, opt = {}) {
    const s = l.stage, day = today();
    if (!PIPE.includes(s)) return false;
    if (!MEETINGS.includes(s)) return move(l, PIPE[PIPE.indexOf(s) + 1]);
    const when = l.date && l.date <= day ? l.date : day, label = meetingText(l, s);
    if (s === 't2' && opt.t2plus) {
      l.done.t2 = when; l.t2plus = true; l.date = ''; l.time = '';
      addLog(l, `${label} stattgefunden (${de(when)}) → T2+ nötig`, 'step', when);
      return true;
    }
    if (s === 't1' && opt.via !== undefined) l.t1via = T1_VIA.some(v => v[0] === opt.via) ? opt.via : '';
    l.done[s] = when; l.date = ''; l.time = '';
    if (s === 't3') {
      l.stage = 'service'; l.t2plus = false;
      l.service = { date: opt.serviceDate || '', topic: opt.topic || '' };
      addLog(l, `T3 stattgefunden (${de(when)}) → abgeschlossen, Service` + (l.service.date ? ` (Wiedervorlage ${de(l.service.date)})` : ''), 'step', when);
      return true;
    }
    const nx = PIPE[PIPE.indexOf(s) + 1];
    l.stage = nx; l.t2plus = false;
    if (nx === 't3') l.mailSent = !!(opt.mailSent ?? l.mailSent);
    if (nx === 't2') l.mailSent = false;
    addLog(l, `${meetingText(l, s)} stattgefunden (${de(when)}) → weiter zu ${NAME[nx]}`, 'step', when);
    return true;
  }

  /* ---------- Terminmanagement: nächster Schritt, letzter Kontakt, Inaktiv ---------- */
  const daysBetween = (a, b) => { const p = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); }; return Math.round((p(b) - p(a)) / 864e5); };
  /* Letzter Kontakt: von Hand vermerkt, stattgefundene Termine oder Verlaufseinträge (ohne „Angelegt“ und Planung) */
  function lastContact(l) {
    let best = l.contactAt || '';
    Object.values(l.done).forEach(x => { if (x > best) best = x; });
    l.log.forEach(e => { if (e.kind !== 'plan' && !/^Angelegt/.test(e.text) && e.date > best) best = e.date; });
    return best;
  }
  const silentDays = (l, day = today()) => { const c = lastContact(l); return c ? Math.max(0, daysBetween(c, day)) : null; };
  const nextText = n => n.text + (n.date ? ` (${de(n.date)}${n.time ? ' ' + n.time : ''})` : '');
  /* Nächsten Schritt setzen ("" = entfernen) */
  function setNext(l, text, date = '', time = '') {
    text = String(text || '').trim(); date = isDate(date) ? date : ''; time = date && /^\d{2}:\d{2}$/.test(time || '') ? time : '';
    const n = text ? { text, date, time } : { text: '', date: '', time: '' };
    if (n.text === l.next.text && n.date === l.next.date && n.time === l.next.time) return false;
    const had = l.next.text; l.next = n;
    addLog(l, n.text ? 'Nächster Schritt: ' + nextText(n) : 'Nächster Schritt entfernt' + (had ? ': ' + had : ''), 'plan');
    return true;
  }
  /* Nächster Schritt erledigt: zählt als Kontakt, danach ist der Kontakt ohne Schritt (→ neuen festlegen) */
  function doneNext(l, date = today()) {
    if (!l.next.text) return false;
    addLog(l, 'Erledigt: ' + l.next.text, 'step', date);
    if (!l.contactAt || date > l.contactAt) l.contactAt = date;
    l.next = { text: '', date: '', time: '' };
    return true;
  }
  /* Nächsten Schritt verschieben: Zahl = Tage ab heute, sonst Datum */
  function postpone(l, to) {
    if (!l.next.text) return false;
    const date = typeof to === 'number' ? addDays(today(), to) : isDate(to) ? to : '';
    if (!date) return false;
    l.next = Object.assign({}, l.next, { date });
    addLog(l, `Verschoben: ${l.next.text} → ${de(date)}`, 'plan');
    return true;
  }
  /* Kontakt gehabt (Anruf, Nachricht …) */
  function contact(l, text = '', date = today()) {
    date = isDate(date) ? date : today();
    addLog(l, String(text || '').trim() || 'Kontakt gehabt', 'step', date);
    if (!l.contactAt || date > l.contactAt) l.contactAt = date;
    return true;
  }
  /* Inaktiv: ghostet gerade / antwortet nicht. Stufe bleibt, jederzeit reaktivierbar. */
  function setInactive(l, on, reason = '') {
    if (!PIPE.includes(l.stage) || !!on === l.inactive) return false;
    l.inactive = !!on;
    if (on) { l.inactiveSince = today(); l.inactiveReason = String(reason || '').trim(); addLog(l, 'Inaktiv' + (l.inactiveReason ? ': ' + l.inactiveReason : ' (meldet sich nicht)'), 'plan'); }
    else { l.inactiveSince = ''; l.inactiveReason = ''; addLog(l, 'Reaktiviert (' + SHORT[l.stage] + ')', 'plan'); }
    return true;
  }
  /* ---------- Verknüpfte To-dos: ein To-do kann zu einem Kontakt gehören ----------
     todo.lead = Kontakt-ID, todo.leadStep = Text des nächsten Schritts, der dieselbe Aufgabe ist (leer = gehört nur zum Kontakt).
     Einmal abhaken gilt für beide. Hat der Kontakt inzwischen einen anderen Schritt, bleibt der unberührt (nur Vermerk im Verlauf). */
  const sameStep = (t, l) => !!(t && l && t.lead === l.id && l.next.text && t.leadStep === l.next.text);
  function linkTodo(t, l) { t.lead = l ? l.id : ''; t.leadStep = l ? l.next.text : ''; return t; }
  /* To-do erledigt → beim Kontakt nachziehen */
  function todoDone(l, t, date = today()) {
    if (sameStep(t, l)) return doneNext(l, date);
    addLog(l, 'Erledigt: ' + t.text, 'step', date);
    return true;
  }
  /* Offene To-dos, die genau der aktuelle nächste Schritt sind (vor doneNext aufrufen) */
  const stepTodos = (todos, l) => (todos || []).filter(t => !t.done && sameStep(t, l));
  /* Schritt geändert oder verschoben → To-dos folgen (old = nächster Schritt vorher). Liefert die geänderten To-dos. */
  function syncTodos(todos, l, old) {
    if (!old || !old.text) return [];
    return (todos || []).filter(t => !t.done && t.lead === l.id && t.leadStep === old.text && (l.next.text !== old.text || l.next.date !== old.date)).map(t => {
      t.leadStep = l.next.text; if (l.next.date && l.next.date !== old.date) t.due = l.next.date;
      t.updatedAt = Date.now(); return t;
    });
  }
  /* Aktiver Kontakt ohne Termin und ohne Schritt: dann nach dem nächsten Schritt fragen */
  const needsStep = l => PIPE.includes(l.stage) && !l.inactive && !l.date && !l.next.text;

  /* „Heute“: Fälliges in Reihenfolge überfällig → heute (nach Uhrzeit), weiter im Prozess zuerst.
     Arten: meeting (Termin vorbei oder heute), step (nächster Schritt), service (Wiedervorlage) */
  function agenda(d, day = today()) {
    const items = [];
    d.leads.forEach(l => {
      if (l.inactive) return;
      if (PIPE.includes(l.stage) && l.date && l.date <= day) items.push({ l, kind: 'meeting', date: l.date, time: l.time, text: (MEETINGS.includes(l.stage) ? 'Termin ' + meetingText(l, l.stage) : 'Kontakt geplant') });
      if (l.stage !== 'absage' && l.next.text && l.next.date && l.next.date <= day) items.push({ l, kind: 'step', date: l.next.date, time: l.next.time, text: l.next.text });
      if (l.stage === 'service' && l.service.date && l.service.date <= day) items.push({ l, kind: 'service', date: l.service.date, time: '', text: 'Wiedervorlage' + (l.service.topic ? ': ' + l.service.topic : '') });
    });
    const rank = it => PIPE.indexOf(it.l.stage) < 0 ? -1 : PIPE.indexOf(it.l.stage);
    return items.map(it => Object.assign(it, { overdue: it.date < day, late: it.date === day && !!it.time }))
      .sort((a, b) => (b.overdue - a.overdue) || (a.overdue ? a.date.localeCompare(b.date) : (a.time || '99').localeCompare(b.time || '99')) || rank(b) - rank(a));
  }
  /* Rückstau: aktive Kontakte ohne Termin und ohne nächsten Schritt; längste Funkstille zuerst, Potenziale zuletzt */
  function backlog(d) {
    return d.leads.filter(l => PIPE.includes(l.stage) && !l.inactive && !l.date && !l.next.text)
      .sort((a, b) => ((a.stage === 'potenzial') - (b.stage === 'potenzial')) || (lastContact(a) || '0').localeCompare(lastContact(b) || '0') || a.createdAt - b.createdAt);
  }
  /* Kommende nächste Schritte (nach heute) */
  const upcomingSteps = (d, day = today(), until = addDays(day, 7)) => d.leads.filter(l => !l.inactive && l.stage !== 'absage' && l.next.text && l.next.date > day && l.next.date <= until)
    .sort((a, b) => (a.next.date + a.next.time).localeCompare(b.next.date + b.next.time));

  /* ---------- Quellen und Empfehlungsgeber ----------
     Quelle = Kanal (z. B. ein Unternehmen oder LinkedIn), darunter die Empfehlungsgeber, die Provision bekommen.
     Empfiehlt ein Kunde jemanden, ist das eigenes Geschäft: Quelle „Empfehlung“, der Kunde steht nur als Vermerk in „tipp“. */
  const weit = (x, s) => !!x.done[s] || x.stage === 'service' || (PIPE.includes(x.stage) && PIPE.indexOf(x.stage) > PIPE.indexOf(s));
  /* n = alle Kontakte, bestand = davon Bestandskunden; t1 und fertig zählen nur die neuen, sonst sähe jede Quelle mit Bestand zu gut aus */
  function zaehle(leads, key) {
    const m = new Map();
    leads.forEach(x => { const name = key(x); if (name === null) return; const k = qid(name), a = m.get(k) || { name, n: 0, neu: 0, bestand: 0, t1: 0, fertig: 0 }; a.n++; if (x.bestand) a.bestand++; else { a.neu++; if (weit(x, 't1')) a.t1++; if (weit(x, 't3')) a.fertig++; } m.set(k, a); });
    return [...m.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  }
  /* Alle Quellen: gepflegte und solche, die nur an Kontakten stehen. von = [{ name, n, … }] */
  function quellen(d) {
    const m = new Map((d.sources || []).map(q => [q.id, { id: q.id, name: q.name, von: q.von.slice() }]));
    d.leads.forEach(l => { const k = qid(l.source); if (!k) return; if (!m.has(k)) m.set(k, { id: k, name: l.source, von: [] }); const q = m.get(k); if (l.refBy && !q.von.some(v => qid(v) === qid(l.refBy))) q.von.push(l.refBy); });
    const leer = { n: 0, neu: 0, bestand: 0, t1: 0, fertig: 0 }, zahl = new Map(zaehle(d.leads, x => x.source || null).map(z => [qid(z.name), z]));
    return [...m.values()].map(q => {
      const je = new Map(zaehle(d.leads.filter(l => qid(l.source) === q.id), l => l.refBy || null).map(z => [qid(z.name), z]));
      return Object.assign({}, leer, zahl.get(q.id), q, { von: q.von.map(v => Object.assign({}, leer, je.get(qid(v)), { name: v })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)) });
    }).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  }
  const quelle = (d, name) => quellen(d).find(q => q.id === qid(name)) || null;
  /* Namen für Auswahllisten: erst die benutzten, dann die üblichen */
  const quellenNamen = d => einmal(quellen(d).map(q => q.name).concat(SOURCES));
  const alleGeber = d => einmal(quellen(d).flatMap(q => q.von.map(v => v.name)));
  /* Passt schon etwas? genau = gleicher Name (Groß- und Kleinschreibung egal), aehnlich = Tippfehler oder ein Name steckt im anderen */
  function abstand(a, b) { let v = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const w = [i]; for (let j = 1; j <= b.length; j++) w[j] = Math.min(v[j] + 1, w[j - 1] + 1, v[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); v = w; } return v[b.length]; }
  function finde(namen, text) {
    const t = qid(text); if (!t) return { genau: '', aehnlich: [] };
    const glatt = s => qid(s).replace(/[^a-z0-9äöüß]+/g, ' ').trim(), g = glatt(t), worte = s => glatt(s).split(' ').filter(w => w.length > 3);
    const nah = n => { const x = glatt(n); if (!x || !g) return false; if (x.replace(/ /g, '') === g.replace(/ /g, '') || (Math.min(x.length, g.length) > 2 && (' ' + x + ' ').includes(' ' + g + ' ')) || (' ' + g + ' ').includes(' ' + x + ' ')) return true; if (abstand(x, g) <= (Math.min(x.length, g.length) > 7 ? 2 : Math.min(x.length, g.length) > 3 ? 1 : 0)) return true; const w = worte(n); return worte(text).some(a => w.includes(a)); };
    return { genau: namen.find(n => qid(n) === t) || '', aehnlich: namen.filter(n => qid(n) !== t && nah(n)) };
  }
  const findeQuelle = (d, text) => finde(quellenNamen(d), text);
  const findeGeber = (d, text) => finde(alleGeber(d), text);
  /* Quelle und Empfehlungsgeber in die Liste aufnehmen, falls sie dort noch fehlen */
  function merkeQuelle(d, name, geber = []) {
    name = sauber(name); const id = qid(name); if (!id) return null; geber = einmal([].concat(geber)); d.sources = d.sources || [];
    let q = d.sources.find(x => x.id === id);
    if (!q) { const da = quelle(d, name); q = { id, name: da ? da.name : name, von: da ? da.von.map(v => v.name) : [], at: 0 }; d.sources.push(q); }
    const neu = geber.filter(g => !q.von.some(v => qid(v) === qid(g)));
    if (neu.length || !q.at) { q.von = q.von.concat(neu); q.at = Date.now(); delete d.removed['q:' + id]; }
    return q;
  }
  /* Angaben zur Herkunft vereinheitlichen. Ohne Quelle, aber mit Empfehlungsgeber: die Quelle, unter der er steht */
  function vonWem(d, h) {
    let source = sauber(h.source), refBy = sauber(h.refBy), tipp = sauber(h.tipp), bestand = !!h.bestand;
    if (qid(source) === 'bestand') { source = ''; bestand = true; }
    if (d && refBy) refBy = findeGeber(d, refBy).genau || refBy;
    if (d && !source && refBy) { const q = quellen(d).filter(x => x.von.some(v => qid(v.name) === qid(refBy))); if (q.length === 1) source = q[0].name; }
    if (!source && tipp) source = 'Empfehlung';
    if (d && source) source = findeQuelle(d, source).genau || source;
    return { source, refBy, direkt: !!h.direkt && !!source && !refBy, tipp, bestand };
  }
  const herkunftText = l => [l.source, l.refBy].filter(Boolean).join(' · ');
  const angelegtText = l => 'Angelegt' + (l.source ? ` (Quelle: ${l.source}${l.refBy ? ', Empfehlungsgeber: ' + l.refBy : ''}${l.tipp ? ', empfohlen von ' + l.tipp : ''})` : '');
  /* Quelle ändern: umbenennen, mit einer anderen zusammenlegen (neuer Name = vorhandene Quelle), Empfehlungsgeber umbenennen oder ergänzen.
     geber = [{ alt: bisheriger Name oder '', neu: Name }], fehlt = bleibt wie es ist. Wer noch Kontakte hat, bleibt immer in der Liste. Liefert die Zahl der geänderten Kontakte. */
  function aendereQuelle(d, alt, neu, geber) {
    const q = quelle(d, alt), name = sauber(neu); if (!q || !name) return 0;
    const id = qid(name), ziel = id !== q.id && quelle(d, name), g = geber || q.von.map(v => ({ alt: v.name, neu: v.name }));
    const um = new Map(g.filter(x => sauber(x.alt) && sauber(x.neu)).map(x => [qid(x.alt), sauber(x.neu)])), zielName = ziel ? ziel.name : name, jetzt = Date.now();
    const von = einmal([...(ziel ? ziel.von.map(v => v.name) : []), ...g.map(x => x.neu), ...q.von.filter(v => v.n && !um.has(qid(v.name))).map(v => v.name)]);
    const genau = n => von.find(v => qid(v) === qid(n)) || n; let zahl = 0;
    d.leads.forEach(l => { if (qid(l.source) !== q.id) return; const r = l.refBy ? genau(um.get(qid(l.refBy)) || l.refBy) : ''; if (l.source === zielName && l.refBy === r) return; l.source = zielName; l.refBy = r; l.updatedAt = jetzt; zahl++; });
    d.sources = (d.sources || []).filter(x => x.id !== q.id && x.id !== id); d.sources.push({ id, name: zielName, von, at: jetzt });
    if (id !== q.id) d.removed['q:' + q.id] = jetzt; delete d.removed['q:' + id];
    return zahl;
  }
  /* Nur eine unbenutzte Quelle lässt sich löschen, sonst zusammenlegen */
  function loescheQuelle(d, name) { const q = quelle(d, name); if (!q || q.n) return false; d.sources = (d.sources || []).filter(x => x.id !== q.id); d.removed['q:' + q.id] = Date.now(); return true; }
  /* Kontakten eine Herkunft geben */
  function ordneZu(d, leads, h) {
    const v = vonWem(d, h); if (!v.source) return 0; if (v.refBy || !findeQuelle(d, v.source).genau) merkeQuelle(d, v.source, v.refBy);
    leads.forEach(l => { l.source = v.source; l.refBy = v.refBy; l.direkt = v.direkt; l.tipp = v.tipp; l.updatedAt = Date.now(); }); return leads.length;
  }
  /* Was noch zuzuordnen ist. geber: Die Quelle hat Empfehlungsgeber, beim Kontakt steht keiner und auch nicht „kam direkt“ */
  function offeneHerkunft(d) {
    const mit = new Set(quellen(d).filter(q => q.von.length && q.id !== 'empfehlung').map(q => q.id));
    return { quelle: d.leads.filter(l => !l.source && !l.bestand), geber: d.leads.filter(l => mit.has(qid(l.source)) && !l.refBy && !l.direkt && !l.tipp), bestand: d.leads.filter(l => !l.source && l.bestand) };
  }
  /* Stand der Zuordnungen merken und zurückholen („Rückgängig“) */
  const HK = ['source', 'refBy', 'direkt', 'tipp', 'bestand'];
  const quellenStand = d => ({ sources: JSON.parse(JSON.stringify(d.sources || [])), leads: new Map(d.leads.map(l => [l.id, HK.map(k => l[k])])) });
  function quellenZurueck(d, s) {
    const jetzt = Date.now(), da = new Set(s.sources.map(q => q.id));
    (d.sources || []).forEach(q => { if (!da.has(q.id)) d.removed['q:' + q.id] = jetzt; });
    d.sources = s.sources.map(q => Object.assign({}, q, { von: q.von.slice(), at: jetzt })); d.sources.forEach(q => { delete d.removed['q:' + q.id]; });
    d.leads.forEach(l => { const v = s.leads.get(l.id); if (v && HK.some((k, i) => l[k] !== v[i])) { HK.forEach((k, i) => { l[k] = v[i]; }); l.updatedAt = jetzt; } });
  }
  /* Woher die Kontakte kommen und wie weit die neuen gekommen sind. Bestandskunden zählen bei ihrer Quelle mit, sobald dort eine steht.
     n = neue Kontakte, bestand = Bestandskunden, davon bestandOhne ohne Quelle · eigen = von Kunden empfohlen · t1 = hatte ein T1 oder steht dahinter · fertig = T3 war oder Service */
  function herkunft(d) {
    const alt = d.leads.filter(x => x.bestand), l = d.leads.filter(x => !x.bestand || x.source);
    return { n: d.leads.length - alt.length, bestand: alt.length, bestandOhne: alt.filter(x => !x.source).length, eigen: d.leads.filter(x => !x.refBy && (x.tipp || qid(x.source) === 'empfehlung')).length, quellen: zaehle(l, x => x.source), geber: zaehle(l, x => x.refBy || null) };
  }

  /* Kennzahlen für Kopfzeile, Check-up und Werkzeug */
  function calc(d, day = today()) {
    const act = d.leads.filter(l => PIPE.includes(l.stage) && !l.inactive);
    const week = addDays(day, 7), soon = addDays(day, 14);
    return {
      active: act.length,
      byStage: Object.fromEntries(KEYS.map(k => [k, d.leads.filter(l => l.stage === k).length])),
      openDate: act.filter(l => (MEETINGS.includes(l.stage) || l.stage === 'gespraech') && !l.date),
      overdue: act.filter(l => l.date && l.date < day),
      thisWeek: act.filter(l => l.date && l.date >= day && l.date <= week).sort((x, y) => (x.date + x.time).localeCompare(y.date + y.time)),
      mailOpen: act.filter(l => l.stage === 't3' && !l.mailSent),
      serviceDue: d.leads.filter(l => l.stage === 'service' && l.service.date && l.service.date <= soon).sort((x, y) => x.service.date.localeCompare(y.service.date)),
      agenda: agenda(d, day),
      backlog: backlog(d),
      upcoming: upcomingSteps(d, day),
      inactive: d.leads.filter(l => l.inactive)
    };
  }

  const api = { STAGES, KEYS, NAME, SHORT, PIPE, MEETINGS, SOURCES, T1_VIA, viaName, uid, today, addDays, de, isDate, normalize, merge, addLog, setDate, move, complete, calc,
    daysBetween, lastContact, silentDays, nextText, setNext, doneNext, postpone, contact, setInactive, sameStep, linkTodo, todoDone, stepTodos, syncTodos, needsStep, agenda, backlog, upcomingSteps,
    qid, quellen, quelle, quellenNamen, alleGeber, findeQuelle, findeGeber, merkeQuelle, vonWem, herkunftText, angelegtText, aendereQuelle, loescheQuelle, ordneZu, offeneHerkunft, quellenStand, quellenZurueck, herkunft };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Leads = api;
})(typeof window !== 'undefined' ? window : globalThis);
