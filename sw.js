/* Hält nur die App-Dateien für den Start bereit (zuerst aus dem Netz, bei schlechtem Empfang nach 4 Sekunden aus dem Speicher).
   Daten aus dem OneDrive werden nie zwischengespeichert. */
const CACHE = 'cockpit-handy-v10';
/* Beim Einrichten alle Dateien der neuen Version holen, danach alte Versionen löschen */
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil((async () => {
  const c = await caches.open(CACHE), r = await fetch('./', { cache: 'no-store' }); if (!r.ok) throw new Error('Start');
  const files = [...(await r.clone().text()).matchAll(/(?:src|href)="((?!https?:|#)[^"]+)"/g)].map(m => m[1]).concat('lib/sora.woff2', 'lib/manrope.woff2');
  await c.put('./', r); await Promise.all([...new Set(files)].map(f => c.add(f)));
})()); });
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('cockpit-handy-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.search.includes('code=')) return;
  const net = fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); } return r; });
  const saved = () => caches.match(e.request).then(r => r || (e.request.mode === 'navigate' ? caches.match('./') : undefined));
  e.respondWith(Promise.race([net, new Promise(ok => setTimeout(ok, 4000))]).then(r => r || saved().then(x => x || net)).catch(() => saved().then(r => r || Response.error())));
});
