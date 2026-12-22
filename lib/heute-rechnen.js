/* Cockpit · Regeln für „Heute“ (22.12.2026), gemeinsam genutzt von assets/heute.js, assets/cockpit.js und den Werkzeugen heute.mjs, offen.mjs, todo.mjs.
   Heute-Block (data.heute): { datum, at, claude, ziele, notiz, termine, fragen, hinweis }
     at      letzte Änderung (Cockpit oder Claude), der neuere Block gewinnt
     claude  wann Claude ihn zuletzt geschrieben hat (Check-up). 0 = an diesem Tag nur vom Cockpit selbst
     notiz   Tagesziele, wie sie dabei in der Tagesnotiz standen. Ändert sich die Notiz, gelten die Ziele aus der Notiz */
(function (root) {
  'use strict';
  const VAULT_OHNE = ['99 Vorlagen', '90 Archiv'];                 // Ordner ohne offene Fragen
  const PRIVAT = /^(schlafen|ready machen|essen)$/i;               // feste private Blöcke, zählen nicht als Termin
  const pad = n => String(n).padStart(2, '0');
  const tag = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const uhr = d => pad(d.getHours()) + ':' + pad(d.getMinutes());

  /* „## Tagesziele …“ aus der Tagesnotiz: Spiegelstriche bis zur nächsten Überschrift */
  function ziele(text) {
    const out = []; let on = false;
    for (const l of String(text).split(/\r?\n/)) {
      if (/^#{1,6} /.test(l)) { on = /^## Tagesziele/i.test(l); continue; }
      if (!on) continue;
      if (/^\s*[-*] /.test(l) && l.replace(/^\s*[-*] /, '').trim()) { if (/^[-*] /.test(l)) out.push(l.slice(2).trim()); else if (out.length) out[out.length - 1] += ' ' + l.trim().replace(/^[-*] /, ''); }
      else if (/^\s+\S/.test(l) && out.length) out[out.length - 1] += ' ' + l.trim();
    }
    return out.map(z => z.replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, '$2').replace(/\*\*/g, ''));
  }
  /* Offene Punkte einer Notiz: Abschnitte „## Offen“ und „## Offene Fragen …“ */
  function fragen(text) {
    let on = false; const items = [];
    for (const l of String(text).split(/\r?\n/)) {
      if (/^## /.test(l)) { on = /^## (Offen|Offene Fragen.*)\s*$/i.test(l); continue; }
      if (!on) continue;
      if (/^- /.test(l) && l.slice(2).trim()) items.push(l.slice(2).trim());
      else if (/^\s+\S/.test(l) && items.length) items[items.length - 1] += ' ' + l.trim();
    }
    return items;
  }
  const vaultOrdner = name => !name.startsWith('.') && !VAULT_OHNE.includes(name);
  const vaultNotiz = name => !name.startsWith('.') && name.endsWith('.md') && name !== 'CLAUDE.md';

  /* Kalendereinträge → Termine für heute. e: { titel, start, ende (Date), ganz, weg (abgesagt) } */
  function termine(liste, heute) {
    const a = new Date(heute.getFullYear(), heute.getMonth(), heute.getDate()), b = new Date(heute.getFullYear(), heute.getMonth(), heute.getDate() + 1);
    return liste.filter(e => !e.weg && !PRIVAT.test(e.titel.trim()) && (e.ganz ? e.start < b && e.ende > a : e.start >= a && e.start < b))
      .map(e => ({ zeit: e.ganz ? '' : uhr(e.start), bis: e.ganz ? '' : e.ende >= b ? '24:00' : e.ende > e.start ? uhr(e.ende) : '', titel: e.titel.trim() || 'Ohne Titel' }))
      .sort((x, y) => (x.zeit || '00:00').localeCompare(y.zeit || '00:00') || x.titel.localeCompare(y.titel));
  }

  const vonHeute = (h, T) => h && typeof h === 'object' && h.datum === T ? h : null;
  /* Zeitpunkt des Check-ups (0 = heute noch keiner). Ältere Blöcke ohne „claude“ hat immer Claude geschrieben. */
  const checkup = (h, T) => vonHeute(h, T) ? Number('claude' in h ? h.claude : h.at) || 0 : 0;
  const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  /* notiz: Ziele aus der Tagesnotiz, null = nicht lesbar oder noch keine da */
  function zielWahl(notiz, h) {
    const alt = (h && h.ziele || []).filter(Boolean);
    if (!notiz) return alt;
    if (h && (h.notiz ? gleich(h.notiz, notiz) : alt.length)) return alt;
    return notiz;
  }
  /* Neuer Block aus dem, was das Cockpit selbst gelesen hat. null = nicht gelesen, dann bleibt der alte Wert */
  function block(alt, T, neu, at) {
    const h = vonHeute(alt, T);
    return { datum: T, at, claude: checkup(h, T), ziele: zielWahl(neu.notiz, h), notiz: neu.notiz || (h && h.notiz) || null, termine: neu.termine || (h && h.termine) || null, // null = Kalender noch nicht gelesen
     
      fragen: neu.fragen != null ? neu.fragen : alt && alt.fragen != null ? alt.fragen : null, hinweis: (h && h.hinweis) || '' };
  }
  const inhalt = h => h ? JSON.stringify([h.datum, h.claude || 0, h.ziele || [], h.notiz || null, h.termine || null, h.fragen == null ? null : h.fragen, h.hinweis || '']) : '';
  /* Zwei Stände: der neuere gewinnt. Hat Claude am selben Tag später geschrieben als der Gewinner wusste, bleiben seine Ziele und sein Hinweis erhalten. */
  function mische(a, b) {
    const [x, y] = [a, b].filter(Boolean).sort((p, q) => (q.at || 0) - (p.at || 0)); if (!x) return null;
    const m = JSON.parse(JSON.stringify(x));
    if (y && y.datum === x.datum && checkup(y, y.datum) > checkup(x, x.datum)) { m.claude = checkup(y, y.datum); ['ziele', 'notiz', 'hinweis'].forEach(k => { if (y[k] === undefined) delete m[k]; else m[k] = JSON.parse(JSON.stringify(y[k])); }); }
    return m;
  }

  const api = { tag, ziele, fragen, vaultOrdner, vaultNotiz, termine, vonHeute, checkup, zielWahl, block, inhalt, mische };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.HeuteRegeln = api;
})(typeof self !== 'undefined' ? self : this);
