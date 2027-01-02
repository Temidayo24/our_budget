// Budira — shows reminder and chat notifications
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

const ICON = '/icon-192.png?v=7';
const loadImg = async url => { const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) throw new Error('img'); return createImageBitmap(await r.blob()); };
const toDataURL = blob => new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = no; f.readAsDataURL(blob); });

// Android: the sender's photo in a circle (or their initial), with a small Budira logo at the bottom right
async function chatIcon(d) {
  if (typeof OffscreenCanvas === 'undefined') return ICON;
  try {
    const S = 192, c = new OffscreenCanvas(S, S), x = c.getContext('2d');
    const R = 80, cx = 84, cy = 84;
    x.save(); x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.clip();
    let drawn = false;
    if (d.av) { try { const im = await loadImg(d.av); const s = Math.min(im.width, im.height); x.drawImage(im, (im.width - s) / 2, (im.height - s) / 2, s, s, cx - R, cy - R, R * 2, R * 2); drawn = true; } catch (_) {} }
    if (!drawn) { x.fillStyle = '#D92693'; x.fillRect(0, 0, S, S); x.fillStyle = '#fff'; x.font = '700 84px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(d.ini || '?', cx, cy + 4); }
    x.restore();
    const b = 34, bx = 150, by = 150;
    x.beginPath(); x.arc(bx, by, b + 5, 0, Math.PI * 2); x.fillStyle = '#fff'; x.fill();
    try { const lg = await loadImg(ICON); x.save(); x.beginPath(); x.arc(bx, by, b, 0, Math.PI * 2); x.clip(); x.drawImage(lg, bx - b, by - b, b * 2, b * 2); x.restore(); } catch (_) {}
    return await toDataURL(await c.convertToBlob({ type: 'image/png' }));
  } catch (_) { return ICON; }
}

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data && e.data.text() }; }
  const title = d.title || 'Budira';
  e.waitUntil((async () => {
    const icon = d.kind === 'chat' ? await chatIcon(d) : ICON;
    await self.registration.showNotification(title, {
      body: d.body || 'Time for a quick look at your budget.',
      icon,
      badge: '/badge-96.png?v=1',
      tag: d.tag || 'duopurse-weekly',
      data: { url: d.url || '/' }
    });
  })());
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) { if ('focus' in c) { c.navigate && c.navigate(url); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
