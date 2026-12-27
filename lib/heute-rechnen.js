/* Cockpit · Regeln für „Heute“ (22.12.2026), gemeinsam genutzt von assets/heute.js, assets/cockpit.js und den Werkzeugen heute.mjs, offen.mjs, todo.mjs.
   Dazu Eingang und Aufräum-Runde (unten).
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

  /* ---------- Eingang (22.12.2026) ----------
     Eine schnell diktierte Notiz liegt als Eintrag in data.todos mit eingang: true. So kommt sie sicher zwischen PC und Handy an, zählt aber
     nirgends als Aufgabe. Im Check-up verteilt Claude sie (werkzeuge/todo.mjs eingang): done = verteilt, wohin = wohin sie gewandert ist. */
  const aufgabe = t => !t.eingang;
  const eingang = todos => (todos || []).filter(t => t.eingang && !t.done).sort((a, b) => a.createdAt - b.createdAt);
  const neuerEingang = (text, id, at, by) => ({ id, text: String(text).trim(), eingang: true, prio: 2, due: '', goal: '', area: 'Eingang', notes: '', done: false, doneAt: 0, createdAt: at, updatedAt: at, by: by || '' });

  /* ---------- Aufräum-Runde (22.12.2026) ----------
     Was liegt schon länger? Überfälliges zuerst (Ältestes vorn), dann Kontakte ohne nächsten Schritt, dann alte To-dos ohne Datum.
     Wer mit „So lassen“ bestätigt wurde (geprueftAt), hat 14 Tage Ruhe. Haken je Tag: data.tag.items['a:<id>'] */
  const RUNDE = 5, RUHE = 14, OHNE_DATUM = 21, STILL = 14;
  const tage = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  function altes(todos, lb, T, L) {
    const ruht = x => x.geprueftAt && Date.now() - x.geprueftAt < RUHE * 864e5, out = [];
    const schritte = lb ? L.agenda(lb, T).filter(it => it.kind === 'step' && it.date < T) : [];
    schritte.filter(it => !ruht(it.l)).forEach(it => out.push({ art: 'schritt', id: it.l.id, x: it.l, rang: 0, tage: tage(it.date, T) }));
    (todos || []).filter(t => aufgabe(t) && !t.done && !ruht(t)).forEach(t => {
      if (t.due) { if (t.due < T && !schritte.some(it => L.sameStep(t, it.l))) out.push({ art: 'todo', id: t.id, x: t, rang: 0, tage: tage(t.due, T) }); return; }
      const alt = t.createdAt ? tage(tag(new Date(Math.max(t.createdAt, t.geprueftAt || 0))), T) : OHNE_DATUM;
      if (alt >= OHNE_DATUM) out.push({ art: 'ohne', id: t.id, x: t, rang: 2, tage: alt });
    });
    if (lb) L.backlog(lb).filter(l => !ruht(l)).forEach(l => { const k = L.lastContact(l), n = k ? tage(k, T) : null; if (n === null || n >= STILL) out.push({ art: 'still', id: l.id, x: l, rang: l.stage === 'potenzial' ? 3 : 1, tage: n || 0 }); });
    return out.sort((a, b) => a.rang - b.rang || b.tage - a.tage);
  }
  const altesHeute = (t, T) => t && t.datum === T && t.items ? Object.keys(t.items).filter(k => k.startsWith('a:') && t.items[k].on).length : 0;

  const api = { aufgabe, eingang, neuerEingang, RUNDE, altes, altesHeute, tag, ziele, fragen, vaultOrdner, vaultNotiz, termine, vonHeute, checkup, zielWahl, block, inhalt, mische };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.HeuteRegeln = api;
})(typeof self !== 'undefined' ? self : this);
