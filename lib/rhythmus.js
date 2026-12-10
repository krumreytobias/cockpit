/* Rhythmus-Logik für rollierende Aufgaben.
   Wird vom Cockpit (Browser, als window.Rhythmus) und von werkzeuge/todo.mjs (Node, per require) genutzt.

   Regel (rule):
     { every: 'daily', workdays: true|false }            täglich / nur werktags
     { every: 'weekdays', days: [1, 3, 5] }              bestimmte Wochentage (1 = Mo … 7 = So)
     { every: 'weekly', day: 1 }                         wöchentlich an einem Tag
     { every: 'monthly', days: [13, 28, 'last', 'wd1'] } monatlich (Tag, 'last' = letzter Tag, 'wd1' = 1. Arbeitstag)
     { every: 'quarterly',  month: 1..3,  day, until }   quartalsweise (welcher Monat im Quartal)
     { every: 'halfyearly', month: 1..6,  day, until }   halbjährlich (welcher Monat im Halbjahr)
     { every: 'yearly',     month: 1..12, day, until }   jährlich
   day = Zahl | 'last' | 'wd1'; until = optional letzter Tag der Frist im selben Monat (z. B. 10 → „bis 10.“).
   Arbeitstag = Mo–Fr ohne bundesweite Feiertage. */
(function (root) {
  'use strict';
  const pad = n => String(n).padStart(2, '0');
  const key = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parse = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const dayStart = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const wd = d => (d.getDay() + 6) % 7 + 1; // 1 = Mo … 7 = So
  const WD = ['', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  const WDL = ['', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
  const MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

  function easter(y) { // Gauß/Anonymer gregorianischer Algorithmus
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
      g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4,
      l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
      month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(y, month - 1, day);
  }
  const holCache = {};
  function holidays(y) {
    if (!holCache[y]) {
      const e = easter(y);
      holCache[y] = new Set([new Date(y, 0, 1), addDays(e, -2), addDays(e, 1), new Date(y, 4, 1), addDays(e, 39), addDays(e, 50),
        new Date(y, 9, 3), new Date(y, 11, 25), new Date(y, 11, 26)].map(key));
    }
    return holCache[y];
  }
  const isWorkday = d => wd(d) <= 5 && !holidays(d.getFullYear()).has(key(d));
  const lastDay = (y, m) => new Date(y, m + 1, 0).getDate();
  function firstWorkday(y, m) { let d = new Date(y, m, 1); while (!isWorkday(d)) d = addDays(d, 1); return d.getDate(); }
  function dayMatches(spec, d) {
    const y = d.getFullYear(), m = d.getMonth(), n = d.getDate();
    if (spec === 'last') return n === lastDay(y, m);
    if (spec === 'wd1') return n === firstWorkday(y, m);
    const k = Number(spec); if (!k) return false;
    return n === Math.min(k, lastDay(y, m)); // 31. im Februar → letzter Tag
  }
  const PERIOD = { quarterly: 3, halfyearly: 6, yearly: 12 };

  function isStart(r, d) {
    switch (r && r.every) {
      case 'daily': return !r.workdays || isWorkday(d);
      case 'weekdays': return (r.days || []).map(Number).includes(wd(d));
      case 'weekly': return wd(d) === (Number(r.day) || 1);
      case 'monthly': return (r.days || []).some(s => dayMatches(s, d));
      default: {
        const p = PERIOD[r && r.every]; if (!p) return false;
        if (d.getMonth() % p !== ((Number(r.month) || 1) - 1)) return false;
        return dayMatches(r.day == null ? 1 : r.day, d);
      }
    }
  }
  function occEnd(r, start) {
    const u = Number(r.until);
    if (!u) return start;
    const e = new Date(start.getFullYear(), start.getMonth(), Math.min(u, lastDay(start.getFullYear(), start.getMonth())));
    return e < start ? start : e;
  }
  function prevStart(r, d) { for (let i = 0; i <= 400; i++) { const x = addDays(d, -i); if (isStart(r, x)) return x; } return null; }
  function nextStart(r, d) { for (let i = 1; i <= 400; i++) { const x = addDays(d, i); if (isStart(r, x)) return x; } return null; }

  /* Zustand einer rollierenden Aufgabe am Tag `today`:
     state 'overdue' | 'due' | 'ok'; occ = Termin (JJJJ-MM-TT), den ein Abhaken erledigt;
     doneNow = für den aktuellen Termin erledigt; next = nächster Termin, wenn nichts offen ist. */
  function status(t, today) {
    const T = dayStart(today || new Date());
    const r = t.rule || {};
    const created = t.createdAt ? dayStart(new Date(t.createdAt)) : null;
    const done = k => !!t.doneFor && t.doneFor >= k;
    const p = prevStart(r, T);
    const cur = p && (!created || p >= created) ? p : null;
    if (cur && !done(key(cur))) {
      const end = occEnd(r, cur);
      const late = Math.round((T - end) / 864e5);
      return { state: late > 0 ? 'overdue' : 'due', occ: key(cur), start: key(cur), end: key(end), late, doneNow: false, next: '' };
    }
    let n = nextStart(r, T);
    while (n && done(key(n))) n = nextStart(r, n);
    return { state: 'ok', occ: n ? key(n) : '', start: '', end: '', late: 0, doneNow: !!cur, next: n ? key(n) : '' };
  }

  const daySpec = s => s === 'last' ? 'letzter Tag' : s === 'wd1' ? '1. Arbeitstag' : Number(s) + '.';
  const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' und ' + a[a.length - 1];
  function describe(r) {
    r = r || {};
    const frist = r.until ? '–' + Number(r.until) + '.' : '';
    switch (r.every) {
      case 'daily': return r.workdays ? 'täglich, werktags' : 'täglich';
      case 'weekdays': return 'wöchentlich ' + list((r.days || []).map(Number).sort((a, b) => a - b).map(n => WD[n]));
      case 'weekly': return 'wöchentlich am ' + WDL[Number(r.day) || 1];
      case 'monthly': return 'monatlich am ' + list((r.days || []).map(s => s === 'last' ? 'letzten Tag' : daySpec(s)));
      case 'quarterly': return 'quartalsweise, ' + (Number(r.month) || 1) + '. Monat, ' + daySpec(r.day == null ? 1 : r.day) + frist;
      case 'halfyearly': return 'halbjährlich, ' + (Number(r.month) || 1) + '. Monat, ' + daySpec(r.day == null ? 1 : r.day) + frist;
      case 'yearly': return 'jährlich, ' + daySpec(r.day == null ? 1 : r.day) + frist + ' ' + MON[(Number(r.month) || 1) - 1];
      default: return 'ohne Rhythmus';
    }
  }
  /* „heute“, „morgen“, „Mo 15.12.“ */
  function fmt(k, today) {
    const T = dayStart(today || new Date()), d = parse(k), n = Math.round((d - T) / 864e5);
    if (n === 0) return 'heute';
    if (n === 1) return 'morgen';
    if (n === -1) return 'gestern';
    return WD[wd(d)] + ' ' + pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.';
  }

  const api = { status, describe, fmt, isWorkday, key, parse, nextStart, prevStart, WD, WDL, MON };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Rhythmus = api;
})(typeof window !== 'undefined' ? window : globalThis);
