/* Partner-Pipeline: Daten-Grundlagen und Prozesslogik (Partneraufbau / Recruiting).
   Wird vom Cockpit (Browser, als window.Partner), von werkzeuge/partner.mjs (Node) und von der Handy-App genutzt.
   Aufbau wie assets/leads-rechnen.js, aber die Stufen sind frei: Sie stehen optional in der Datei (stages[]),
   sonst gelten die Standardstufen unten. So kann jeder die Pipeline an seinen eigenen Ablauf anpassen.

   Datei partner-daten.json:
     stages[] (optional) { key, name, short, hint, checks: ['Prüfpunkt', …], team: true|false }
       Die letzte Stufe ist das Ziel („Aktive Partner“): kein Rückstau, zählt fürs Team.
     people[] { id, name, source, stage, under ('' = direkt bei mir, sonst Name des Partners darüber), date, time
               (Termin dieser Stufe), info, checks { 'Prüfpunkt': 'JJJJ-MM-TT' }, done { stufe: 'JJJJ-MM-TT' },
               next { text, date, time }, contactAt, inactive, inactiveSince, inactiveReason, lostReason, prevStage,
               log [{ id, ts, date, kind: 'step'|'note'|'plan', text }], createdAt, updatedAt }
     removed { id: Zeitpunkt } · savedAt
   Feste Zusatzstufe: 'absage'. kind 'plan' zählt nicht als Kontakt. */
(function (root) {
  'use strict';
  const DEFAULT_STAGES = [
    { key: 'kontakt', name: 'Kontakte', short: 'Kontakt', hint: 'Möglicher Partner, noch nicht aufs Geschäft angesprochen' },
    { key: 'kennenlernen', name: 'Kennenlernen', short: 'Kennenlernen', hint: 'Angesprochen: Kennenlern-Call oder Impulstermin' },
    { key: 'kickoff', name: 'Kick-off', short: 'Kick-off', hint: 'Kick-off-Gespräch mit Bewertungsbogen (Pflicht fürs OWE)', checks: ['Bewertungsbogen ausgefüllt'] },
    { key: 'owe', name: 'OWE', short: 'OWE', hint: 'Orientierungswochenende: angemeldet, dann teilgenommen', checks: ['Zum OWE angemeldet'] },
    { key: 'onboarding', name: 'Onboarding', short: 'Onboarding', hint: 'Vertrag über das Dashboard, Onboarding-Termin', checks: ['Vertrag verschickt', 'Onboarding abgeschlossen', 'Onboarding-Termin'], team: true },
    { key: 'ausbildung', name: 'Ausbildung', short: 'Ausbildung', hint: 'Prüfungen und erste eigene Termine', checks: ['Impulsgespräch-Prüfung', 'T1-Prüfung', 'JB-Prüfung', '§ 34d', '§ 34f'], team: true },
    { key: 'aktiv', name: 'Aktive Partner', short: 'Aktiv', hint: 'Arbeitet selbst, regelmäßig begleiten', team: true }
  ];
  const LOST = { key: 'absage', name: 'Absagen', short: 'Absage', hint: 'Vorerst kein Interesse' };
  const SOURCES = ['Persönlich', 'Empfehlung', 'Kunde', 'LinkedIn', 'Instagram', 'Website', 'Event', 'Sonstiges'];

  const uid = () => Math.random().toString(36).slice(2, 9);
  const pad = n => String(n).padStart(2, '0');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const addDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); const t = new Date(y, m - 1, d + n); return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate()); };
  const de = iso => { const [y, m, d] = String(iso || '').split('-'); return d ? `${d}.${m}.${y}` : ''; };
  const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  const isTime = s => /^\d{2}:\d{2}$/.test(s || '');
  const daysBetween = (a, b) => { const p = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); }; return Math.round((p(b) - p(a)) / 864e5); };
  const EMPTY_NEXT = () => ({ text: '', date: '', time: '' });

  /* Stufen aus der Datei (oder Standard) → Hilfsobjekt S */
  function cleanStages(list) {
    const seen = new Set();
    const out = (Array.isArray(list) ? list : []).filter(s => s && s.key && s.name && s.key !== 'absage' && !seen.has(s.key) && seen.add(s.key))
      .map(s => ({ key: String(s.key), name: String(s.name), short: String(s.short || s.name), hint: String(s.hint || ''),
        checks: (Array.isArray(s.checks) ? s.checks : []).map(String).filter(Boolean), team: !!s.team }));
    return out.length >= 2 ? out : null;
  }
  function ctx(d) {
    const stages = (d && cleanStages(d.stages)) || DEFAULT_STAGES.map(s => Object.assign({ checks: [], team: false }, s));
    const all = stages.concat([Object.assign({ checks: [], team: false }, LOST)]);
    const by = Object.fromEntries(all.map(s => [s.key, s]));
    const goal = stages[stages.length - 1].key;
    return { stages, all, by, keys: all.map(s => s.key), pipe: stages.slice(0, -1).map(s => s.key), goal,
      first: stages[0].key, name: k => (by[k] || {}).name || k, short: k => (by[k] || {}).short || k };
  }

  function normalize(d) {
    if (!d || typeof d !== 'object') d = {};
    const S = ctx(d);
    const people = (Array.isArray(d.people) ? d.people : []).filter(x => x && x.name).map(x => {
      const o = Object.assign({ id: '', name: '', source: '', stage: S.first, under: '', date: '', time: '', info: '', checks: {}, done: {},
        next: null, contactAt: '', inactive: false, inactiveSince: '', inactiveReason: '', lostReason: '', prevStage: '', log: [], createdAt: 0, updatedAt: 0 }, x);
      o.id = o.id || uid();
      o.name = String(o.name).trim(); o.source = String(o.source || ''); o.under = String(o.under || '').trim(); o.info = String(o.info || '');
      if (!S.keys.includes(o.stage)) o.stage = S.first;
      if (!isDate(o.date)) o.date = '';
      if (!isTime(o.time)) o.time = '';
      o.checks = Object.fromEntries(Object.entries(o.checks && typeof o.checks === 'object' ? o.checks : {}).filter(([, v]) => isDate(v)));
      o.done = Object.fromEntries(Object.entries(o.done && typeof o.done === 'object' ? o.done : {}).filter(([, v]) => isDate(v)));
      const nx = o.next && typeof o.next === 'object' ? o.next : {};
      o.next = { text: String(nx.text || '').trim(), date: isDate(nx.date) ? nx.date : '', time: isTime(nx.time) ? nx.time : '' };
      if (!o.next.text) o.next = EMPTY_NEXT();
      if (!isDate(o.contactAt)) o.contactAt = '';
      o.inactive = !!o.inactive && o.stage !== 'absage';
      if (!o.inactive) { o.inactiveSince = ''; o.inactiveReason = ''; } else if (!isDate(o.inactiveSince)) o.inactiveSince = '';
      o.inactiveReason = String(o.inactiveReason || ''); o.lostReason = String(o.lostReason || '');
      o.log = (Array.isArray(o.log) ? o.log : []).filter(e => e && e.text).map(e => Object.assign({ id: uid(), ts: 0, date: '', kind: 'note' }, e));
      o.updatedAt = Number(o.updatedAt) || Number(o.createdAt) || 0;
      return o;
    });
    const out = { version: 1, people, removed: {}, savedAt: Number(d.savedAt) || 0 };
    if (cleanStages(d.stages)) out.stages = d.stages;
    const old = Date.now() - 60 * 864e5;
    Object.entries(d.removed && typeof d.removed === 'object' ? d.removed : {}).forEach(([k, ts]) => { if (Number(ts) > old) out.removed[k] = Number(ts); });
    return out;
  }

  /* Zwei Stände zusammenführen: je Person gewinnt der neuer bearbeitete, Verlaufseinträge werden vereinigt. */
  function merge(a, b) {
    if (!a) return b; if (!b) return a;
    const removed = Object.assign({}, a.removed);
    Object.entries(b.removed).forEach(([k, v]) => { removed[k] = Math.max(removed[k] || 0, v); });
    const byId = new Map();
    [a, b].forEach(s => s.people.forEach(p => {
      const o = byId.get(p.id);
      if (!o) { byId.set(p.id, JSON.parse(JSON.stringify(p))); return; }
      const win = p.updatedAt > o.updatedAt ? JSON.parse(JSON.stringify(p)) : o, other = win === o ? p : o;
      const ids = new Set(win.log.map(e => e.id));
      other.log.forEach(e => { if (!ids.has(e.id)) win.log.push(JSON.parse(JSON.stringify(e))); });
      byId.set(p.id, win);
    }));
    const people = [...byId.values()].filter(p => !(removed[p.id] >= p.updatedAt)).map(p => {
      p.log = p.log.filter(e => !removed[e.id]).sort((x, y) => (x.date || '').localeCompare(y.date || '') || x.ts - y.ts);
      return p;
    });
    const newer = (b.savedAt || 0) > (a.savedAt || 0) ? b : a;
    const out = { version: 1, people, removed, savedAt: newer.savedAt };
    if (newer.stages || a.stages || b.stages) out.stages = newer.stages || a.stages || b.stages;
    return out;
  }

  function addLog(p, text, kind = 'note', date = today()) {
    const e = { id: uid(), ts: Date.now(), date: isDate(date) ? date : today(), kind, text: String(text).trim() };
    if (e.text) p.log.push(e);
    return e;
  }
  /* Termin der aktuellen Stufe (Kennenlern-Call, Kick-off, OWE, Onboarding-Termin …) */
  function setDate(S, p, date, time = '') {
    date = isDate(date) ? date : ''; time = date && isTime(time) ? time : '';
    if (date === p.date && time === p.time) return false;
    p.date = date; p.time = time;
    addLog(p, date ? `Termin ${S.short(p.stage)}: ${de(date)}${time ? ' ' + time : ''}` : `Termin ${S.short(p.stage)} entfernt`, 'plan');
    return true;
  }
  /* In eine Stufe verschieben. Vorwärts gilt die alte Stufe als erledigt (done). */
  function move(S, p, to, opt = {}) {
    const from = p.stage; if (!S.keys.includes(to) || from === to) return false;
    const day = today(), fi = S.keys.indexOf(from), ti = S.keys.indexOf(to);
    let text;
    if (to === 'absage') { p.prevStage = from; p.lostReason = opt.reason !== undefined ? String(opt.reason).trim() : p.lostReason; p.next = EMPTY_NEXT(); text = 'Absage' + (p.lostReason ? ': ' + p.lostReason : ''); }
    else if (from === 'absage') text = 'Reaktiviert → ' + S.name(to);
    else if (ti > fi) { p.done[from] = p.date && p.date <= day ? p.date : day; text = `${S.short(from)} erledigt → ${S.name(to)}`; }
    else text = 'Zurück zu ' + S.name(to);
    p.stage = to; p.date = ''; p.time = '';
    if (to === 'absage') { p.inactive = false; p.inactiveSince = ''; p.inactiveReason = ''; }
    addLog(p, text, 'step', day);
    if (!p.contactAt || day > p.contactAt) p.contactAt = day;
    return true;
  }
  /* Eine Stufe weiter (✓ auf der Karte) */
  function advance(S, p) {
    const i = S.pipe.indexOf(p.stage);
    if (i < 0) return false;
    return move(S, p, S.pipe[i + 1] || S.goal);
  }
  /* Prüfpunkt der Stufe abhaken (Bewertungsbogen, Vertrag verschickt, T1-Prüfung …) */
  function setCheck(p, label, on, date = today()) {
    label = String(label || '').trim(); if (!label || !!p.checks[label] === !!on) return false;
    if (on) { p.checks[label] = isDate(date) ? date : today(); addLog(p, '✓ ' + label, 'step', p.checks[label]); }
    else { delete p.checks[label]; addLog(p, 'Zurückgenommen: ' + label, 'plan'); }
    return true;
  }

  /* ---------- nächster Schritt, letzter Kontakt, Inaktiv (wie LeadBase) ---------- */
  function lastContact(p) {
    let best = p.contactAt || '';
    p.log.forEach(e => { if (e.kind !== 'plan' && !/^Angelegt/.test(e.text) && e.date > best) best = e.date; });
    return best;
  }
  const silentDays = (p, day = today()) => { const c = lastContact(p); return c ? Math.max(0, daysBetween(c, day)) : null; };
  const nextText = n => n.text + (n.date ? ` (${de(n.date)}${n.time ? ' ' + n.time : ''})` : '');
  function setNext(p, text, date = '', time = '') {
    text = String(text || '').trim(); date = isDate(date) ? date : ''; time = date && isTime(time) ? time : '';
    const n = text ? { text, date, time } : EMPTY_NEXT();
    if (n.text === p.next.text && n.date === p.next.date && n.time === p.next.time) return false;
    const had = p.next.text; p.next = n;
    addLog(p, n.text ? 'Nächster Schritt: ' + nextText(n) : 'Nächster Schritt entfernt' + (had ? ': ' + had : ''), 'plan');
    return true;
  }
  function doneNext(p, date = today()) {
    if (!p.next.text) return false;
    addLog(p, 'Erledigt: ' + p.next.text, 'step', date);
    if (!p.contactAt || date > p.contactAt) p.contactAt = date;
    p.next = EMPTY_NEXT();
    return true;
  }
  function postpone(p, to) {
    if (!p.next.text) return false;
    const date = typeof to === 'number' ? addDays(today(), to) : isDate(to) ? to : '';
    if (!date) return false;
    p.next = Object.assign({}, p.next, { date });
    addLog(p, `Verschoben: ${p.next.text} → ${de(date)}`, 'plan');
    return true;
  }
  function contact(p, text = '', date = today()) {
    date = isDate(date) ? date : today();
    addLog(p, String(text || '').trim() || 'Kontakt gehabt', 'step', date);
    if (!p.contactAt || date > p.contactAt) p.contactAt = date;
    return true;
  }
  function setInactive(S, p, on, reason = '') {
    if (p.stage === 'absage' || !!on === p.inactive) return false;
    p.inactive = !!on;
    if (on) { p.inactiveSince = today(); p.inactiveReason = String(reason || '').trim(); addLog(p, 'Inaktiv' + (p.inactiveReason ? ': ' + p.inactiveReason : ' (meldet sich nicht)'), 'plan'); }
    else { p.inactiveSince = ''; p.inactiveReason = ''; addLog(p, 'Reaktiviert (' + S.short(p.stage) + ')', 'plan'); }
    return true;
  }

  /* „Heute“: Termine (vorbei oder heute) und fällige nächste Schritte; überfällig zuerst, weiter im Prozess zuerst */
  function agenda(d, day = today()) {
    const S = ctx(d), items = [];
    d.people.forEach(p => {
      if (p.inactive || p.stage === 'absage') return;
      if (p.date && p.date <= day) items.push({ p, kind: 'meeting', date: p.date, time: p.time, text: 'Termin ' + S.short(p.stage) });
      if (p.next.text && p.next.date && p.next.date <= day) items.push({ p, kind: 'step', date: p.next.date, time: p.next.time, text: p.next.text });
    });
    const rank = it => S.keys.indexOf(it.p.stage);
    return items.map(it => Object.assign(it, { overdue: it.date < day }))
      .sort((a, b) => (b.overdue - a.overdue) || (a.overdue ? a.date.localeCompare(b.date) : (a.time || '99').localeCompare(b.time || '99')) || rank(b) - rank(a));
  }
  /* Rückstau: in der Pipeline (nicht Ziel-Stufe), ohne Termin und ohne nächsten Schritt; längste Funkstille zuerst */
  function backlog(d) {
    const S = ctx(d);
    return d.people.filter(p => S.pipe.includes(p.stage) && !p.inactive && !p.date && !p.next.text)
      .sort((a, b) => ((a.stage === S.first) - (b.stage === S.first)) || (lastContact(a) || '0').localeCompare(lastContact(b) || '0') || a.createdAt - b.createdAt);
  }
  const upcoming = (d, day = today(), until = addDays(day, 7)) => d.people.filter(p => !p.inactive && p.stage !== 'absage' && ((p.next.text && p.next.date > day && p.next.date <= until) || (p.date > day && p.date <= until)))
    .sort((a, b) => ((a.date > day ? a.date + a.time : '') || a.next.date + a.next.time).localeCompare((b.date > day ? b.date + b.time : '') || b.next.date + b.next.time));
  /* Halbjahr (1.1.–30.6. bzw. 1.7.–31.12.), passend zur Halbjahresplanung */
  const halfStart = (day = today()) => day.slice(0, 4) + (day.slice(5, 7) <= '06' ? '-01-01' : '-07-01');

  function calc(d, day = today()) {
    const S = ctx(d), live = d.people.filter(p => p.stage !== 'absage' && !p.inactive);
    const teamKeys = S.stages.filter(s => s.team).map(s => s.key);
    const team = live.filter(p => teamKeys.includes(p.stage)), hs = halfStart(day);
    return {
      S,
      active: live.filter(p => S.pipe.includes(p.stage)).length,
      byStage: Object.fromEntries(S.keys.map(k => [k, d.people.filter(p => p.stage === k && !p.inactive).length])),
      goal: live.filter(p => p.stage === S.goal).length,
      team: team.length,
      teamDirect: team.filter(p => !p.under).length,
      /* je Stufe: wie viele haben sie in diesem Halbjahr abgeschlossen (z. B. OWE-Teilnehmer) */
      halfYear: Object.fromEntries(S.stages.map(s => [s.key, d.people.filter(p => p.done[s.key] && p.done[s.key] >= hs).length])),
      halfStart: hs,
      agenda: agenda(d, day),
      backlog: backlog(d),
      upcoming: upcoming(d, day),
      inactive: d.people.filter(p => p.inactive),
      lost: d.people.filter(p => p.stage === 'absage')
    };
  }

  const api = { DEFAULT_STAGES, SOURCES, ctx, uid, today, addDays, de, isDate, daysBetween, normalize, merge, addLog, setDate, move, advance, setCheck,
    lastContact, silentDays, nextText, setNext, doneNext, postpone, contact, setInactive, agenda, backlog, upcoming, halfStart, calc };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Partner = api;
})(typeof window !== 'undefined' ? window : globalThis);
