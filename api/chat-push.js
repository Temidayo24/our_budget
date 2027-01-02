// Budira: sends a phone notification to your partner when you send a chat message.
// Runs on Vercel. Needs these in Vercel > Settings > Environment Variables:
// SUPABASE_URL, SUPABASE_SECRET_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY
const { createClient } = require('@supabase/supabase-js');
const webpush = require('web-push');
const crypto = require('crypto');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return res.status(500).json({ error: 'Chat notifications are not set up yet' });
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Not signed in' });
  let body = req.body || {};
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (_) { body = {}; } }
  const id = String(body.id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Bad message id' });

  const sb = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
  const u = await sb.auth.getUser(token);
  const me = u.data && u.data.user;
  if (u.error || !me) return res.status(401).json({ error: 'Not signed in' });

  // the message must be yours and just sent
  const m = await sb.from('messages').select('id,user_id,body,created_at').eq('id', id).maybeSingle();
  if (m.error || !m.data || m.data.user_id !== me.id) return res.status(404).json({ error: 'Message not found' });
  if (Date.now() - new Date(m.data.created_at).getTime() > 2 * 60 * 1000) return res.status(409).json({ error: 'Too old' });

  // your partner = the other person in your household
  const hu = await sb.from('household_users').select('household_id').eq('user_id', me.id).maybeSingle();
  if (hu.error || !hu.data) return res.status(200).json({ sent: 0 });
  const mates = await sb.from('household_users').select('user_id').eq('household_id', hu.data.household_id);
  const partners = (mates.data || []).map(x => x.user_id).filter(x => x !== me.id);
  if (!partners.length) return res.status(200).json({ sent: 0 });

  const pr = await sb.from('profiles').select('display_name,avatar').eq('id', me.id).maybeSingle();
  const name = ((pr.data && pr.data.display_name) || 'Your partner').trim();
  // a signed link to the sender's photo, valid for 1 hour (used by Android to show the photo)
  let av = '';
  if (pr.data && pr.data.avatar) {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const sig = crypto.createHmac('sha256', SUPABASE_SECRET_KEY).update(me.id + '.' + exp).digest('hex').slice(0, 32);
    av = '/api/avatar?u=' + me.id + '&e=' + exp + '&s=' + sig;
  }
  const text = m.data.body.length > 140 ? m.data.body.slice(0, 137) + '…' : m.data.body;

  const subs = await sb.from('push_subs').select('endpoint,subscription').in('user_id', partners);
  webpush.setVapidDetails('mailto:hello@budira.app', VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  let sent = 0;
  for (const s of subs.data || []) {
    try {
      await webpush.sendNotification(s.subscription, JSON.stringify({ title: name, body: text, tag: 'duopurse-chat', url: '/#chat', kind: 'chat', av, ini: name.charAt(0).toUpperCase() }), { TTL: 3600 });
      sent++;
    } catch (e) {
      if (e && (e.statusCode === 404 || e.statusCode === 410)) await sb.from('push_subs').delete().eq('endpoint', s.endpoint);
    }
  }
  return res.status(200).json({ sent });
};
