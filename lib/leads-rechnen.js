/* LeadBase: Daten-Grundlagen und Prozesslogik (T0–T3).
   Wird vom Cockpit (Browser, als window.Leads) und von werkzeuge/leads.mjs (Node, per require) genutzt.

   Datei leadbase-daten.json:
     leads[] { id, name, source, stage, date, time, info, t2plus, mailSent, t1via: ''|'persönlich'|'website', done: { t0: 'JJJJ-MM-TT', … },
               log: [{ id, ts, date, kind: 'step'|'note'|'plan', text }], service: { date, topic }, lostReason, prevStage,
               next: { text, date, time } (nächster Schritt), contactAt (letzter Kontakt, von Hand), inactive, inactiveSince,
               inactiveReason, createdAt, updatedAt }
     removed { id: Zeitpunkt } (auch gelöschte Verlaufseinträge) · savedAt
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
  const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

  function normalize(d) {
    if (!d || typeof d !== 'object') return null;
    const leads = (Array.isArray(d.leads) ? d.leads : []).filter(x => x && x.name).map(x => {
      const o = Object.assign({ id: '', name: '', source: '', stage: 'potenzial', date: '', time: '', info: '', t2plus: false, mailSent: false, t1via: '',
        done: {}, log: [], service: { date: '', topic: '' }, lostReason: '', prevStage: '', next: null, contactAt: '', inactive: false,
        inactiveSince: '', inactiveReason: '', createdAt: 0, updatedAt: 0 }, x);
      o.id = o.id || uid();
      if (!KEYS.includes(o.stage)) o.stage = 'potenzial';
      if (!isDate(o.date)) o.date = '';
      if (!/^\d{2}:\d{2}$/.test(o.time || '')) o.time = '';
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
    const out = { version: 1, leads, removed: {}, savedAt: Number(d.savedAt) || 0 };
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
    const newer = (b.savedAt || 0) > (a.savedAt || 0) ? b : a;
    return { version: 1, leads, removed, savedAt: newer.savedAt };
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
    daysBetween, lastContact, silentDays, nextText, setNext, doneNext, postpone, contact, setInactive, sameStep, linkTodo, todoDone, stepTodos, syncTodos, needsStep, agenda, backlog, upcomingSteps };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Leads = api;
})(typeof window !== 'undefined' ? window : globalThis);
