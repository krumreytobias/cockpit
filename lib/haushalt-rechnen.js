/* Haushaltsplan: Daten-Grundlagen und Rechnungen (wie im früheren Google Sheet).
   Wird vom Cockpit (Browser, als window.Haushalt) und von werkzeuge/haushalt.mjs (Node, per require) genutzt.

   Datei haushalt-daten.json:
     costs[]    { id, name, amount, cycle, category, next, notes, paused, pausedSince, resumeAt, flex, createdAt, updatedAt }   Kostenpunkte
     income[]   { id, name, kind, amount, cycle, notes, … }                                 Einkommen
     assets[]   { id, name, group, amount, notes, … }                                       Vermögen, Schulden, Forderungen
     payments[] { id, name, amount, date, monthly, done, check, cat, notes, … }             anstehende Zahlungen
     settings   { safety: 'Risikobereit'|'Sicher'|'Selbstständig', consumerCats: [Kategorien fürs Konsumkonto], updatedAt }
     removed    { id: Zeitpunkt }  ·  savedAt
   amount = Beitrag in Euro je Zahlung; cycle = Zahlweise (Texte wie im Sheet); next = nächste Fälligkeit JJJJ-MM-TT.
   paused = vorübergehend pausiert (Betrag bleibt stehen, zählt aber nicht mit); pausedSince = seit wann;
   resumeAt = läuft wieder ab JJJJ-MM-TT (optional, ab dann zählt der Posten automatisch wieder).
   flex = „nach Bedarf“: bewusst kein festes Budget (gilt nicht als „Betrag fehlt“; ein Betrag zählt als Richtwert).
   Zahlung mit cat = mit einer Kategorie verknüpft: Betrag = Summe der aktiven Kostenpunkte dieser Kategorie pro Monat. */
(function (root) {
  'use strict';
  const CYCLES = [ // [Name, Monate je Zahlung]
    ['monatlich', 1], ['vierteljährlich', 3], ['halbjährlich', 6], ['jährlich', 12],
    ['zweijährlich', 24], ['dreijährlich', 36], ['Pauschale mtl.', 1], ['Pauschale Jahr', 12]
  ];
  const MONTHS = Object.fromEntries(CYCLES);
  const CATEGORIES = ['Wohnen', 'Versicherungen', 'täglicher Bedarf', 'Sparpläne', 'Konsum', 'Gesundheit & Weiterbildung',
    'Freizeit & Urlaub', 'Betriebsausgaben', 'Auto und Transport', 'Abos & Mitgliedschaften'];
  const INCOME_KINDS = ['Gehalt', 'Gewerbe', 'Vergütung', 'Minijob', 'Pauschale', 'Unterhalt', 'Geschenk', 'Sozialleistung'];
  const ASSET_GROUPS = [ // [Schlüssel, Name, Art]
    ['liquide', 'Liquides Vermögen', 'plus'], ['investiert', 'Investiertes Vermögen', 'plus'],
    ['weitere', 'Weitere Vermögenswerte', 'plus'], ['sachwerte', 'Sachwerte', 'plus'],
    ['schulden', 'Schulden', 'minus'], ['forderungen', 'Wird mir geschuldet', 'info']
  ];
  const SAFETY = { Risikobereit: 2, Sicher: 4, 'Selbstständig': 6 };
  const DEFAULT_SETTINGS = () => ({ safety: 'Sicher', consumerCats: ['täglicher Bedarf', 'Konsum', 'Freizeit & Urlaub'] });

  const num = v => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/\s|€/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return isFinite(n) ? Math.round(n * 100) / 100 : 0; };
  const monthly = x => MONTHS[x.cycle] ? num(x.amount) / MONTHS[x.cycle] : 0;
  const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);
  const euro = (n, sign) => (sign && n > 0 ? '+' : '') + Number(n || 0).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
  const uid = () => Math.random().toString(36).slice(2, 9);
  const pad = n => String(n).padStart(2, '0');
  const ymd = (dt = new Date()) => typeof dt === 'string' ? dt : dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate());
  /* pausiert? (mit „läuft wieder ab“ endet die Pause an diesem Tag von selbst) */
  const isPaused = (x, today) => !!(x && x.paused) && !(x.resumeAt && x.resumeAt <= ymd(today));
  const isMissing = (x, today) => !isPaused(x, today) && !x.flex && !num(x.amount);
  const active = (costs, today) => costs.filter(c => !isPaused(c, today));
  /* Monatsbetrag einer Kategorie (nur aktive Posten) und Betrag einer Zahlung (verknüpft = Kategoriesumme) */
  const catMonth = (h, name, today) => Math.round(sum(active(h.costs, today).filter(c => c.category === name), monthly) * 100) / 100;
  const payAmount = (h, p, today) => p && p.cat ? catMonth(h, p.cat, today) : num(p && p.amount);

  function normalize(d) {
    if (!d || typeof d !== 'object') return null;
    const base = { id: '', name: '', amount: 0, notes: '', createdAt: 0, updatedAt: 0 };
    const list = (a, extra, fix) => (Array.isArray(a) ? a : []).filter(x => x && x.name).map(x => {
      const o = Object.assign({}, base, extra, x);
      o.id = o.id || uid(); o.amount = num(o.amount); o.updatedAt = Number(o.updatedAt) || Number(o.createdAt) || 0;
      if (fix) fix(o); return o;
    });
    const out = {
      version: 1,
      costs: list(d.costs, { cycle: 'monatlich', category: CATEGORIES[0], next: '', paused: false, pausedSince: '', resumeAt: '', flex: false }, o => {
        if (!(o.cycle in MONTHS)) o.cycle = ''; o.paused = !!o.paused; o.flex = !!o.flex; o.pausedSince = String(o.pausedSince || ''); o.resumeAt = String(o.resumeAt || '');
      }),
      income: list(d.income, { kind: 'Pauschale', cycle: 'monatlich' }, o => { if (!(o.cycle in MONTHS)) o.cycle = 'monatlich'; }),
      assets: list(d.assets, { group: 'liquide' }, o => { if (!ASSET_GROUPS.some(g => g[0] === o.group)) o.group = 'liquide'; }),
      payments: list(d.payments, { date: '', monthly: false, done: false, check: false, cat: '' }, o => { o.monthly = !!o.monthly; o.done = !!o.done; o.check = !!o.check; o.cat = String(o.cat || ''); if (o.cat) o.monthly = true; }),
      settings: Object.assign(DEFAULT_SETTINGS(), d.settings || {}),
      removed: {},
      savedAt: Number(d.savedAt) || 0
    };
    if (!(out.settings.safety in SAFETY)) out.settings.safety = 'Sicher';
    if (!Array.isArray(out.settings.consumerCats)) out.settings.consumerCats = DEFAULT_SETTINGS().consumerCats;
    const old = Date.now() - 60 * 864e5; // gelöschte Einträge 60 Tage merken
    Object.entries(d.removed && typeof d.removed === 'object' ? d.removed : {}).forEach(([k, ts]) => { if (Number(ts) > old) out.removed[k] = Number(ts); });
    return out;
  }

  /* Zwei Stände zusammenführen: Einträge einzeln (neuere Änderung gewinnt, Gelöschtes bleibt gelöscht),
     Einstellungen vom zuletzt gespeicherten Stand. */
  function merge(a, b) {
    const [base, other] = (b.savedAt > a.savedAt) ? [b, a] : [a, b];
    const removed = Object.assign({}, other.removed);
    Object.entries(base.removed || {}).forEach(([id, ts]) => { removed[id] = Math.max(ts, removed[id] || 0); });
    const mergeList = (A, B) => {
      const byId = new Map(); A.forEach(t => byId.set(t.id, t));
      B.forEach(t => { const x = byId.get(t.id); if (!x || t.updatedAt > x.updatedAt) byId.set(t.id, t); });
      const order = A.map(t => t.id).concat(B.map(t => t.id).filter(id => !A.some(t => t.id === id)));
      return order.map(id => JSON.parse(JSON.stringify(byId.get(id)))).filter(t => !(removed[t.id] >= t.updatedAt));
    };
    const m = JSON.parse(JSON.stringify(base));
    ['costs', 'income', 'assets', 'payments'].forEach(k => { m[k] = mergeList(base[k] || [], other[k] || []); });
    if ((Number(other.settings && other.settings.updatedAt) || 0) > (Number(base.settings && base.settings.updatedAt) || 0)) m.settings = JSON.parse(JSON.stringify(other.settings));
    m.removed = removed; m.savedAt = Math.max(a.savedAt, b.savedAt);
    return normalize(m);
  }

  /* nächste Fälligkeit ab heute (das gespeicherte Datum wird im Rhythmus der Zahlweise weitergezählt) */
  function nextDue(c, today = new Date()) {
    if (!c.next || !MONTHS[c.cycle] || /^Pauschale/.test(c.cycle)) return '';
    if (typeof today === 'string') today = new Date(today + 'T12:00');
    if (isPaused(c, today)) { if (!c.resumeAt) return ''; today = new Date(c.resumeAt + 'T12:00'); } // pausiert: erst ab „läuft wieder ab“
    const [y, m, d] = c.next.split('-').map(Number); if (!y) return '';
    const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const at = k => { const mm = m - 1 + k * MONTHS[c.cycle]; return new Date(y, mm, Math.min(d, new Date(y, mm + 1, 0).getDate())); };
    let k = 0, dt = at(0);
    while (dt < t0 && k < 400) dt = at(++k);
    return dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate());
  }

  /* alle Kennzahlen (Rechenwege wie im Sheet; „Pauschale mtl.“ zählt jetzt in die Gesamtkosten mit) */
  function calc(h, today = new Date()) {
    const all = h.costs, costs = active(all, today), paused = all.filter(c => isPaused(c, today));
    const byCycle = CYCLES.map(([name, n]) => { const l = costs.filter(c => c.cycle === name); return { name, perKind: sum(l, c => num(c.amount)), perMonth: sum(l, c => num(c.amount)) / n, count: l.length }; });
    const costMonth = sum(costs, monthly);
    const incomeMonth = sum(h.income, monthly);
    const cats = CATEGORIES.concat([...new Set(all.map(c => c.category))].filter(c => c && !CATEGORIES.includes(c)))
      .map(name => { const l = costs.filter(c => c.category === name), pz = paused.filter(c => c.category === name);
        return { name, perMonth: sum(l, monthly), count: l.length + pz.length, paused: pz.length, pausedMonth: sum(pz, monthly), consumer: h.settings.consumerCats.includes(name),
          pays: h.payments.filter(p => p.cat === name) }; });
    const consumer = sum(cats.filter(c => c.consumer), c => c.perMonth);
    const groups = Object.fromEntries(ASSET_GROUPS.map(([k]) => [k, sum(h.assets.filter(a => a.group === k), a => num(a.amount))]));
    const assetsPlus = groups.liquide + groups.investiert + groups.weitere + groups.sachwerte;
    const reserveMonths = SAFETY[h.settings.safety] || 4;
    const openPay = h.payments.filter(p => !p.done);
    return {
      byCycle, cats, costMonth, costYear: costMonth * 12, incomeMonth, balance: incomeMonth - costMonth, consumer,
      reserveMonths, reserve: costMonth * reserveMonths, liquid: groups.liquide,
      groups, assetsPlus, debts: groups.schulden, claims: groups.forderungen, net: assetsPlus - groups.schulden,
      missing: all.filter(c => isMissing(c, today)), noCycle: costs.filter(c => !c.cycle && !c.flex),
      paused, pausedMonth: sum(paused, monthly), flex: all.filter(c => c.flex),
      paymentsOpen: sum(openPay, p => payAmount(h, p, today)), paymentsCheck: openPay.filter(p => p.check || !p.date).length
    };
  }

  const api = { CYCLES, MONTHS, CATEGORIES, INCOME_KINDS, ASSET_GROUPS, SAFETY, DEFAULT_SETTINGS, num, monthly, euro, uid, ymd, isPaused, isMissing, catMonth, payAmount, normalize, merge, nextDue, calc };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Haushalt = api;
})(typeof window !== 'undefined' ? window : globalThis);
