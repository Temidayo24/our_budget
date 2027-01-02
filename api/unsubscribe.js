// Budira: turns off the new-month reminder emails from the link in the email.
// The link is signed, so it only works for the person it was sent to.
const { createClient } = require('@supabase/supabase-js');
const crypto = require('crypto');

const page = (title, msg) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Budira</title></head><body style="margin:0;background:#F7F7FA;font-family:Arial,Helvetica,sans-serif;color:#141216"><div style="max-width:440px;margin:60px auto;padding:28px 24px;background:#fff;border:1px solid #E7E5EC;border-radius:14px"><p style="font-size:24px;font-weight:700;margin:0 0 14px">Budira</p><h1 style="font-size:20px;margin:0 0 10px">${title}</h1><p style="line-height:1.5;margin:0 0 20px">${msg}</p><a href="/home#reminders" style="color:#D92693;font-weight:700">Open Reminders in Budira</a></div></body></html>`;

module.exports = async (req, res) => {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) return res.status(500).send(page('Something went wrong', 'Please try again later.'));
  const u = String((req.query && req.query.u) || ''), s = String((req.query && req.query.s) || '');
  const want = crypto.createHmac('sha256', SUPABASE_SECRET_KEY).update('unsub.' + u).digest('hex').slice(0, 32);
  if (!/^[0-9a-f-]{36}$/i.test(u) || !/^[0-9a-f]{32}$/.test(s) || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(s))) return res.status(400).send(page('This link doesn’t work', 'You can turn the emails off yourself in Budira: Menu > Reminders.'));
  const sb = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
  const r = await sb.from('user_docs').select('data').eq('user_id', u).eq('doc_id', 'meta').maybeSingle();
  if (r.error || !r.data) return res.status(404).send(page('Account not found', 'If you still get these emails, write to hello@budira.app.'));
  const meta = r.data.data || {};
  meta.reminders = { ...(meta.reminders || {}), email: false };
  const w = await sb.from('user_docs').update({ data: meta, updated_at: new Date().toISOString() }).eq('user_id', u).eq('doc_id', 'meta');
  if (w.error) return res.status(500).send(page('Something went wrong', 'Please try again, or turn the emails off in Budira: Menu > Reminders.'));
  return res.status(200).send(page('You’re unsubscribed', 'You won’t get emails about setting up your next month any more. You can turn them back on any time in Budira: Menu > Reminders.'));
};
