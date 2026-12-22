/* Anmeldung (Microsoft, OAuth mit PKCE) und Zugriff auf die Cockpit-Dateien im OneDrive (Microsoft Graph).
   Testmodus: auf localhost mit ?lokal werden die Dateien über den Vorschau-Server gelesen und nicht gespeichert. */
(function () {
  'use strict';
  const CFG = window.HANDY_CONFIG || {};
  const LOKAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).has('lokal');
  const AUTH = `https://login.microsoftonline.com/${CFG.tenant || 'consumers'}/oauth2/v2.0`;
  const SCOPE = 'Files.ReadWrite offline_access openid';
  const REDIRECT = location.origin + location.pathname.replace(/index\.html$/, '');
  const GRAPH = 'https://graph.microsoft.com/v1.0';
  const TK = 'tk-handy-token', FK = 'tk-handy-ordner';

  const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const rand = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
  const sha256 = async s => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  const getTok = () => { try { return JSON.parse(localStorage.getItem(TK)) || null; } catch { return null; } };
  const setTok = t => t ? localStorage.setItem(TK, JSON.stringify(t)) : localStorage.removeItem(TK);

  async function login() {
    if (!CFG.clientId) throw new Error('Die App ist noch nicht mit Microsoft verbunden (clientId fehlt in config.js).');
    const verifier = rand(64), state = rand(16);
    sessionStorage.setItem('tk-handy-pkce', JSON.stringify({ verifier, state }));
    const q = new URLSearchParams({ client_id: CFG.clientId, response_type: 'code', redirect_uri: REDIRECT, response_mode: 'query',
      scope: SCOPE, state, code_challenge: b64url(await sha256(verifier)), code_challenge_method: 'S256' });
    location.assign(`${AUTH}/authorize?${q}`);
  }
  /* Netzfehler (kein Empfang, OneDrive kurz gestört) erkennen: dann nie abmelden und nichts verwerfen, sondern später noch einmal. */
  const netErr = msg => Object.assign(new Error(msg || 'Kein Internet.'), { net: true });
  const http = (url, opt) => fetch(url, opt).catch(() => { throw netErr(); });
  const busyStatus = s => s >= 500 || s === 429;
  async function tokenRequest(params) {
    const r = await http(`${AUTH}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CFG.clientId, scope: SCOPE, ...params }) });
    if (busyStatus(r.status)) throw netErr('Microsoft antwortet gerade nicht.');
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error_description || j.error || 'Anmeldung fehlgeschlagen');
    setTok({ access: j.access_token, refresh: j.refresh_token || (getTok() || {}).refresh, exp: Date.now() + (j.expires_in - 120) * 1000 });
  }
  /* Nach der Rückkehr von Microsoft: Code gegen Token tauschen. */
  async function handleRedirect() {
    const q = new URLSearchParams(location.search);
    if (q.get('error')) { history.replaceState(null, '', REDIRECT); throw new Error(q.get('error_description') || q.get('error')); }
    if (!q.get('code')) return;
    const saved = JSON.parse(sessionStorage.getItem('tk-handy-pkce') || '{}');
    history.replaceState(null, '', REDIRECT);
    if (!saved.state || saved.state !== q.get('state')) throw new Error('Anmeldung abgebrochen, bitte noch einmal.');
    sessionStorage.removeItem('tk-handy-pkce');
    await tokenRequest({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: REDIRECT, code_verifier: saved.verifier });
  }
  let renewing = null; // nur eine Verlängerung gleichzeitig, auch wenn mehrere Dateien parallel laden
  async function token() {
    const t = getTok();
    if (t && t.access && Date.now() < t.exp) return t.access;
    if (!t || !t.refresh) return null;
    renewing = renewing || tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh }).finally(() => { renewing = null; });
    try { await renewing; return (getTok() || {}).access || null; }
    catch (e) { if (e.net) throw e; setTok(null); return null; } // ohne Empfang angemeldet bleiben
  }
  const signedIn = () => LOKAL || !!getTok();
  const logout = () => { setTok(null); for (const k in seen) delete seen[k]; localStorage.removeItem(FK); };

  async function gfetch(path, opt = {}) {
    const tk = await token();
    if (!tk) { const e = new Error('Bitte neu anmelden.'); e.login = true; throw e; }
    const r = await http(path.startsWith('http') ? path : GRAPH + path, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + tk } });
    if (r.status === 401) { setTok(null); const e = new Error('Bitte neu anmelden.'); e.login = true; throw e; }
    if (busyStatus(r.status)) throw netErr('OneDrive antwortet gerade nicht (' + r.status + ').');
    return r;
  }
  const enc = p => p.split('/').map(encodeURIComponent).join('/');
  /* Ordner mit den Cockpit-Dateien finden (einmal, danach gemerkt). */
  async function itemFor(name) {
    const known = localStorage.getItem(FK);
    const bases = [known, CFG.folder && `/me/drive/root:/${enc(CFG.folder)}`, `/me/drive/special/documents:/Cockpit`,
      `/me/drive/root:/${enc('Dokumente/Cockpit')}`, `/me/drive/root:/Documents/Cockpit`, `/me/drive/root:/Cockpit`].filter(Boolean);
    for (const base of [...new Set(bases)]) {
      const r = await gfetch(`${base}/${encodeURIComponent(name)}`);
      if (r.ok) { localStorage.setItem(FK, base); return r.json(); }
      if (r.status !== 404 && r.status !== 400) throw new Error('OneDrive antwortet nicht (' + r.status + ').');
    }
    return null;
  }
  /* Unlesbare oder unvollständige Dateien nie weiterverwenden: So wird auch nie etwas darüber gespeichert. */
  const NEED = { 'cockpit-daten.json': 'todos', 'leadbase-daten.json': 'leads', 'partner-daten.json': 'people', 'haushalt-daten.json': 'payments' };
  function read(name, txt) {
    let d = null; try { d = JSON.parse(txt); } catch { /* unten */ }
    if (!d || typeof d !== 'object' || (NEED[name] && !Array.isArray(d[NEED[name]]))) throw new Error('Die Datei ' + name + ' ist gerade nicht lesbar. Es wurde nichts überschrieben.');
    return d;
  }
  const seen = {}; // zuletzt geladener Text je Datei: unverändert (gleiches eTag) wird nicht noch einmal geladen
  async function load(name) {
    if (LOKAL) { const r = await fetch('../' + name, { cache: 'no-store' }); return r.ok ? { data: read(name, await r.text()) } : null; }
    const it = await itemFor(name);
    if (!it) return null;
    const alt = seen[name];
    if (alt && it.eTag && alt.etag === it.eTag) return { id: it.id, etag: it.eTag, data: read(name, alt.txt) };
    const r = await http(it['@microsoft.graph.downloadUrl'], { cache: 'no-store' });
    if (!r.ok) throw new Error('Datei ließ sich nicht laden: ' + name);
    const txt = await r.text().catch(() => { throw netErr(); });
    const data = read(name, txt); seen[name] = { etag: it.eTag, txt };
    return { id: it.id, etag: it.eTag, data };
  }
  /* Eine Notiz aus dem Vault lesen (nur lesen, wird nie geändert), Pfad ab dem Cockpit-Ordner. null = gibt es (noch) nicht */
  async function note(path) {
    if (LOKAL) { const r = await fetch('../' + enc(path), { cache: 'no-store' }); return r.ok ? r.text() : null; }
    const base = localStorage.getItem(FK); if (!base) return null; // den Ordner findet load()
    const r = await gfetch(base + '/' + enc(path));
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('Notiz nicht lesbar (' + r.status + ').');
    const it = await r.json(), alt = seen.note;
    if (alt && it.eTag && alt.etag === it.eTag) return alt.txt;
    const f = await http(it['@microsoft.graph.downloadUrl'], { cache: 'no-store' });
    if (!f.ok) throw new Error('Notiz nicht lesbar (' + f.status + ').');
    const txt = await f.text().catch(() => { throw netErr(); });
    seen.note = { etag: it.eTag, txt }; return txt;
  }
  /* Ändern: immer frisch laden, Änderung anwenden, nur speichern, wenn die Datei inzwischen nicht verändert wurde. */
  async function change(name, mutate) {
    if (LOKAL) return { lokal: true };
    for (let i = 0; i < 4; i++) {
      const f = await load(name);
      if (!f) throw new Error('Datei nicht gefunden: ' + name);
      const res = mutate(f.data);
      if (res === false) return { data: f.data };
      f.data.savedAt = Date.now();
      const r = await gfetch(`/me/drive/items/${f.id}/content`, { method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'If-Match': f.etag }, body: JSON.stringify(f.data, null, 2) });
      if (r.ok) return { data: f.data };
      if (r.status !== 412 && r.status !== 409) throw new Error('Speichern fehlgeschlagen (' + r.status + ').');
      await new Promise(res => setTimeout(res, 400 * (i + 1)));
    }
    throw new Error('Die Datei wird gerade woanders geändert. Bitte gleich noch einmal.');
  }

  window.Daten = { LOKAL, login, logout, handleRedirect, signedIn, load, note, change };
})();
