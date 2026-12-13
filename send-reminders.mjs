// DuoPurse weekly reminders. Runs on GitHub Actions; also keeps Supabase active.
import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';

const { SUPABASE_URL, SUPABASE_SECRET_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;
const APP_URL = process.env.APP_URL || 'https://thearibos.vercel.app';
const DRY = process.env.DRY_RUN === '1';
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) throw new Error('Missing SUPABASE_URL or SUPABASE_SECRET_KEY secret');
if (!DRY && (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY)) throw new Error('Missing VAPID keys secrets');
const sb = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
if (!DRY) webpush.setVapidDetails(APP_URL, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

// ---- dates in Lisbon time
const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map(p => [p.type, p.value]));
const Y = +parts.year, M = +parts.month, D = +parts.day;
const MN = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const key = (y, m) => y + '-' + String(m).padStart(2, '0');
const thisM = key(Y, M), nextM = M === 12 ? key(Y + 1, 1) : key(Y, M + 1);
const label = k => MN[+k.slice(5) - 1] + ' ' + k.slice(0, 4);
const daysLeft = new Date(Date.UTC(Y, M, 0)).getUTCDate() - D;
const week = Math.floor(Date.UTC(Y, M - 1, D) / 604800000);
// payday: the 25th, or the business day before when the 25th is a Saturday or Sunday
const payday = (y, m) => { const dow = new Date(Date.UTC(y, m - 1, 25)).getUTCDay(); return dow === 6 ? 24 : dow === 0 ? 23 : 25; };
const isPayday = D === payday(Y, M);
const MODE = process.env.MODE === 'payday' || (process.env.MODE !== 'weekly' && process.env.SCHEDULE && !process.env.SCHEDULE.endsWith(' 0')) ? 'payday' : 'weekly';
const eur = n => new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: Number.isInteger(n) ? 0 : 2 }).format(n);

// ---- messages: general ones any week, data-aware ones when they fit
const general = [
  c => ({ t: 'Count the cost', b: `A wise builder counts the cost before he builds (Luke 14:28). Your tower is the budget, ${c.name}. Two minutes?` }),
  c => ({ t: 'Little by little', b: 'Whoever gathers little by little makes it grow (Prov. 13:11). Tick off what you paid this week.' }),
  c => ({ t: 'Shepherd check-in', b: 'Know well the condition of your flocks (Prov. 27:23). Today’s flock: one budget, a few euros, zero sheep.' }),
  c => ({ t: 'Two are better than one', b: 'Ecclesiastes 4:9 says two are better than one. Especially when one of them remembers to update the budget.' }),
  c => ({ t: 'Be like the ant', b: 'The ant gathers its food in summer (Prov. 6:8). No colony needed, just a quick look at DuoPurse.' }),
  c => ({ t: 'Where is your treasure?', b: 'Where your treasure is, there your heart will be also (Matt. 6:21). Let’s check the treasure went where you planned.' }),
  c => ({ t: 'Faithful in little', b: 'Faithful in little, faithful in much (Luke 16:10). Start small: tick one paid item today.' }),
  c => ({ t: 'Built by wisdom', b: 'By wisdom a house is built (Prov. 24:3). By DuoPurse it stays on budget. Quick check-in?' }),
  c => ({ t: 'Sunday reset', b: 'A day of rest, not a rest from the budget. Five minutes with DuoPurse and the week starts tidy.' }),
  c => ({ t: 'Cheerful giver', b: 'God loves a cheerful giver (2 Cor. 9:7). He also loves a giver who knows what’s left after giving.' }),
  c => ({ t: 'Daily bread, weekly check', b: 'Give us this day our daily bread. And this week, a budget that adds up.' }),
  c => c.partner ? ({ t: 'Budget date night', b: `Grab ${c.partner}, a cup of tea and DuoPurse. The only date night that saves you money.` }) : null,
];
const contextual = [
  c => !c.hasMonth ? ({ t: 'New month, new mercies', b: `His mercies are new every morning (Lam. 3:23), and ${label(thisM)} needs a budget. Add it in one tap.` }) : null,
  c => c.hasMonth && c.salaryMissing ? ({ t: 'Salary, where art thou?', b: `${MN[M - 1]}’s salary isn’t entered yet. Add it so DuoPurse can tell you what’s left.` }) : null,
  c => c.unpaid > 0 ? ({ t: `${c.unpaid} still waiting`, b: `${c.unpaid} item${c.unpaid > 1 ? 's' : ''} in ${MN[M - 1]} ${c.unpaid > 1 ? 'aren’t' : 'isn’t'} ticked yet. Paid any? Mark them so Expenses add up.` }) : null,
  c => daysLeft <= 7 && !c.hasNext ? ({ t: `${MN[+nextM.slice(5) - 1]} is around the corner`, b: `Only ${daysLeft} day${daysLeft === 1 ? '' : 's'} left in ${MN[M - 1]}. Set up ${MN[+nextM.slice(5) - 1]} now and start it with a plan.` }) : null,
  c => c.famGoal ? ({ t: 'Family pot update', b: `Family savings: ${eur(c.famPlanned)} planned toward ${eur(c.famGoal)}${c.famGoalBy ? ' by ' + label(c.famGoalBy) : ''}. Keep the pot growing together.` }) : null,
  c => !c.famGoal && c.famPlanned > 0 ? ({ t: 'Give the family pot a finish line', b: `You’ve planned ${eur(c.famPlanned)} in family savings. Set a goal so you both know where you’re heading.` }) : null,
  c => c.hasMonth && c.unpaid === 0 && c.items > 0 ? ({ t: 'All ticked', b: `Everything in ${MN[M - 1]} is marked paid. Well done, good and faithful steward.` }) : null,
];

const paydayMsgs = [
  c => c.salaryMissing || !c.hasMonth ? ({ t: 'Payday!', b: `It’s payday, ${c.name}. Enter ${MN[M - 1]}’s salary so DuoPurse can show what’s left.` }) : null,
  c => c.hasTithe ? ({ t: 'Firstfruits first', b: 'Honour the Lord with your wealth and with the firstfruits (Prov. 3:9). Payday’s here: tithe first, then the plan.' }) : null,
  c => ({ t: 'A good and perfect gift', b: 'Every good and perfect gift is from above (James 1:17). Today’s gift has landed. Give it a job in DuoPurse.' }),
  c => ({ t: 'Payday, plan day', b: 'Salary’s in. Before it wanders off, tick what you’ve paid and set aside the savings.' }),
  c => c.hasJoint ? ({ t: 'Feed the family pot', b: `Payday! Move this month’s joint savings before the shops notice. The family pot is at ${eur(c.famPlanned)} planned.` }) : null,
];
function pickPayday(c, i) {
  const all = paydayMsgs.map(f => f(c)).filter(Boolean);
  if (c.salaryMissing || !c.hasMonth) return all[0];
  return all[(M + i) % all.length];
}
function pick(c, i) {
  const ctx = contextual.map(f => f(c)).filter(Boolean);
  const gen = general.map(f => f(c)).filter(Boolean);
  const pool = (week + i) % 2 === 0 && ctx.length ? ctx : gen;
  return pool[(week + i * 5) % pool.length];
}

if (MODE === 'payday' && !isPayday && process.env.FORCE !== '1') {
  // not payday: still touch the database so Supabase sees activity, then stop
  const r = await sb.from('family_settings').select('id').limit(1); if (r.error) throw r.error;
  console.log(`Not payday today (payday this month is the ${payday(Y, M)}th). Supabase checked.`); process.exit(0);
}

// ---- load data (these reads also count as activity for Supabase)
const must = r => { if (r.error) throw r.error; return r.data; };
const subs = must(await sb.from('push_subs').select('endpoint,user_id,subscription'));
const profiles = must(await sb.from('profiles').select('id,display_name'));
const contribs = must(await sb.from('contribs').select('user_id,months'));
const fam = must(await sb.from('family_settings').select('*').eq('id', 1).maybeSingle()) || {};
const docs = must(await sb.from('user_docs').select('user_id,doc_id,data').or(`doc_id.like.m_%_${thisM},doc_id.like.m_%_${nextM}`));
const nameOf = id => ((profiles.find(p => p.id === id) || {}).display_name || '').split(' ')[0];
const famPlanned = Math.round(contribs.reduce((a, r) => a + Object.values(r.months || {}).reduce((x, v) => x + (+v.planned || 0), 0), 0) * 100) / 100;

const users = [...new Set(subs.map(s => s.user_id))];
const sent = { ok: 0, gone: 0, failed: 0 };
for (const [i, uid] of users.entries()) {
  const mine = docs.filter(d => d.user_id === uid);
  const cur = mine.filter(d => d.doc_id.endsWith('_' + thisM)).map(d => d.data);
  let unpaid = 0, items = 0, hasTithe = false, hasJoint = false;
  cur.forEach(d => (d.items || []).forEach(it => { items++; if (/tithe/i.test(it.name)) hasTithe = true; if (it.kind === 'joint' || (it.subs || []).some(x => x.kind === 'joint')) hasJoint = true; const subsI = it.subs || []; const paid = subsI.length ? subsI.every(x => x.paid) : it.paid; if (!paid) unpaid++; }));
  const c = {
    name: nameOf(uid) || 'friend',
    partner: profiles.filter(p => p.id !== uid).map(p => (p.display_name || '').split(' ')[0]).filter(Boolean)[0] || '',
    hasMonth: cur.length > 0, hasNext: mine.some(d => d.doc_id.endsWith('_' + nextM)),
    salaryMissing: cur.length > 0 && cur.every(d => d.salary == null),
    unpaid, items, hasTithe, hasJoint, famPlanned, famGoal: fam.goal != null ? +fam.goal : null, famGoalBy: fam.goal_by || null,
  };
  const msg = MODE === 'payday' ? pickPayday(c, i) : pick(c, i);
  console.log(`user ${i + 1}: "${msg.t}" — ${msg.b}`);
  if (DRY) continue;
  for (const s of subs.filter(s => s.user_id === uid)) {
    try { await webpush.sendNotification(s.subscription, JSON.stringify({ title: msg.t, body: msg.b, url: '/' })); sent.ok++; }
    catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) { await sb.from('push_subs').delete().eq('endpoint', s.endpoint); sent.gone++; }
      else { sent.failed++; console.error('send failed', e.statusCode, e.body || e.message); }
    }
  }
}
console.log(`[${MODE}] Supabase checked (${subs.length} phone(s) signed up). Sent ${sent.ok}, removed ${sent.gone} old, failed ${sent.failed}.`);
