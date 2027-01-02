// Budira: gives a chat notification the sender's profile photo.
// Only works with the signed, short-lived link that chat-push.js puts in the notification.
const { createClient } = require('@supabase/supabase-js');
const crypto = require('crypto');

module.exports = async (req, res) => {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) return res.status(500).end();
  const u = String(req.query.u || ''), e = String(req.query.e || ''), s = String(req.query.s || '');
  if (!/^[0-9a-f-]{36}$/i.test(u) || !/^\d{10}$/.test(e) || !/^[0-9a-f]{32}$/.test(s)) return res.status(400).end();
  if (+e < Date.now() / 1000) return res.status(410).end();
  const want = crypto.createHmac('sha256', SUPABASE_SECRET_KEY).update(u + '.' + e).digest('hex').slice(0, 32);
  if (!crypto.timingSafeEqual(Buffer.from(want), Buffer.from(s))) return res.status(403).end();

  const sb = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
  const r = await sb.from('profiles').select('avatar').eq('id', u).maybeSingle();
  const m = String((r.data && r.data.avatar) || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return res.status(404).end();
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 400000) return res.status(413).end();
  res.setHeader('Content-Type', m[1]);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(200).send(buf);
};
