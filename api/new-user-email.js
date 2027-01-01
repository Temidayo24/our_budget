// DuoPurse: emails the app owner when a new user joins, with the account type they chose.
// Runs on Vercel. Needs these in Vercel > Settings > Environment Variables:
// SUPABASE_URL, SUPABASE_SECRET_KEY (already there for chat), and
// RESEND_API_KEY (from resend.com) and ADMIN_EMAIL (the email that should get the alerts).
// Optional: EMAIL_FROM, once you have your own domain set up in Resend.
const { createClient } = require('@supabase/supabase-js');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, RESEND_API_KEY, ADMIN_EMAIL, EMAIL_FROM } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY || !RESEND_API_KEY || !ADMIN_EMAIL) return res.status(200).json({ sent: 0, note: 'not set up' });
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Not signed in' });

  const sb = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
  const u = await sb.auth.getUser(token);
  const me = u.data && u.data.user;
  if (u.error || !me) return res.status(401).json({ error: 'Not signed in' });
  const admins = ADMIN_EMAIL.split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  if (admins.includes(String(me.email || '').toLowerCase())) return res.status(200).json({ sent: 0 });
  // only for accounts made in the last day
  if (Date.now() - new Date(me.created_at).getTime() > 24 * 3600 * 1000) return res.status(200).json({ sent: 0 });

  // what kind of account is it?
  const hu = await sb.from('household_users').select('household_id').eq('user_id', me.id).maybeSingle();
  if (hu.error || !hu.data) return res.status(200).json({ sent: 0 });
  const hh = await sb.from('households').select('id,mode,created_by').eq('id', hu.data.household_id).maybeSingle();
  if (hh.error || !hh.data) return res.status(200).json({ sent: 0 });
  const mates = await sb.from('household_users').select('user_id').eq('household_id', hh.data.id);
  const n = (mates.data || []).length;
  let kind, line;
  const pr = await sb.from('profiles').select('display_name').eq('id', me.id).maybeSingle();
  const name = ((pr.data && pr.data.display_name) || (me.user_metadata && me.user_metadata.name) || 'Someone').trim();
  if (hh.data.mode === 'individual') { kind = 'individual'; line = 'Individual account'; }
  else if (n < 2) {
    kind = 'couple';
    const inv = await sb.from('invites').select('email').eq('household_id', hh.data.id).is('used_at', null).order('created_at', { ascending: false }).limit(1);
    line = 'Couple account' + (inv.data && inv.data[0] ? ', invited ' + inv.data[0].email : '');
  } else if (hh.data.created_by !== me.id) {
    kind = 'joined';
    const op = await sb.from('profiles').select('display_name').eq('id', hh.data.created_by).maybeSingle();
    line = 'Joined ' + (((op.data && op.data.display_name) || 'their partner').split(' ')[0]) + '’s household (Couple)';
  } else { kind = 'couple'; line = 'Couple account'; }

  // email the owner once per person
  const ins = await sb.from('signup_notices').insert({ user_id: me.id, kind });
  if (ins.error) return res.status(200).json({ sent: 0 }); // already told, or table missing

  const when = new Date(me.created_at).toLocaleString('en-GB', { timeZone: 'Europe/Lisbon', dateStyle: 'medium', timeStyle: 'short' });
  const esc = x => String(x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: EMAIL_FROM || 'DuoPurse <onboarding@resend.dev>',
      to: admins,
      subject: 'New DuoPurse user: ' + name + ' (' + (kind === 'individual' ? 'Individual' : 'Couple') + ')',
      text: 'A new user joined DuoPurse.\n\nName: ' + name + '\nEmail: ' + me.email + '\nAccount: ' + line + '\nJoined: ' + when + ' (Lisbon time)\n',
      html: '<p>A new user joined DuoPurse.</p><p><b>Name:</b> ' + esc(name) + '<br><b>Email:</b> ' + esc(me.email) + '<br><b>Account:</b> ' + esc(line) + '<br><b>Joined:</b> ' + esc(when) + ' (Lisbon time)</p>',
    }),
  });
  if (!r.ok) { await sb.from('signup_notices').delete().eq('user_id', me.id); return res.status(502).json({ error: 'Email not sent' }); }
  return res.status(200).json({ sent: 1 });
};
