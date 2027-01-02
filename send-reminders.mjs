// Budira weekly reminders. Runs on GitHub Actions; also keeps Supabase active.
import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';
import crypto from 'crypto';

const { SUPABASE_URL, SUPABASE_SECRET_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;
const APP_URL = process.env.APP_URL || 'https://www.budira.app';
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
// payday: each person sets their own day in Profile (default the 25th, moved to the Friday before if it falls on a weekend)
const dimOf = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const paydayFor = (y, m, p) => { if (p && p.mode && p.mode !== 'day') return 1; const day = Math.min(+(p && p.day) || 25, dimOf(y, m)); const wk = !p || p.wk !== false; if (!wk) return day; const dow = new Date(Date.UTC(y, m - 1, day)).getUTCDay(); return dow === 6 ? day - 1 : dow === 0 ? day - 2 : day; };
// each person's budget month follows their payday: before payday you are still in last month's salary
const prevKey = k => { let y = +k.slice(0, 4), m = +k.slice(5) - 1; if (!m) { m = 12; y--; } return key(y, m); };
const nextKey = k => { let y = +k.slice(0, 4), m = +k.slice(5) + 1; if (m > 12) { m = 1; y++; } return key(y, m); };
const periodFor = p => {
  p = p || {}; const mode = p.mode || 'day';
  if (mode !== 'day') return { ck: thisM, nk: nextM, shift: false, days: daysLeft };
  const pd = paydayFor(Y, M, p); const ck = D < pd ? prevKey(thisM) : thisM, nk = nextKey(ck);
  const ny = +nk.slice(0, 4), nm = +nk.slice(5); const nextPay = Date.UTC(ny, nm - 1, paydayFor(ny, nm, p));
  const days = Math.max(0, Math.round((nextPay - Date.UTC(Y, M - 1, D)) / 86400000) - 1);
  return { ck, nk, shift: (+p.day || 25) >= 15, days };
};
const spendName = (k, shift) => MN[+(shift ? nextKey(k) : k).slice(5) - 1];
const spendLabel = (k, shift) => label(shift ? nextKey(k) : k);
const MODE = process.env.MODE === 'payday' || (process.env.MODE !== 'weekly' && process.env.SCHEDULE && !process.env.SCHEDULE.endsWith(' 0')) ? 'payday' : 'weekly';
// amounts use each household's chosen currency (symbol only, no conversion)
const LOC = { EUR: 'en-IE', GBP: 'en-GB', USD: 'en-US', NGN: 'en-NG', GHS: 'en-GH', KES: 'en-KE', ZAR: 'en-ZA', CAD: 'en-CA', AUD: 'en-AU', CHF: 'de-CH', INR: 'en-IN', BRL: 'pt-BR' };
let CUR = 'EUR';
const eur = n => new Intl.NumberFormat(LOC[CUR] || 'en-IE', { style: 'currency', currency: LOC[CUR] ? CUR : 'EUR', maximumFractionDigits: Number.isInteger(n) ? 0 : 2 }).format(n);

// ---- messages: general ones any week, data-aware ones when they fit
const general = [
  c => ({ t: 'Count the cost', b: `A wise builder counts the cost before he builds (Luke 14:28). Your tower is the budget, ${c.name}. Two minutes?` }),
  c => ({ t: 'Little by little', b: 'Whoever gathers little by little makes it grow (Prov. 13:11). Tick off what you paid this week.' }),
  c => ({ t: 'Shepherd check-in', b: 'Know well the condition of your flocks (Prov. 27:23). Today’s flock: one budget, a few euros, zero sheep.' }),
  c => ({ t: 'Two are better than one', b: 'Ecclesiastes 4:9 says two are better than one. Especially when one of them remembers to update the budget.' }),
  c => ({ t: 'Be like the ant', b: 'The ant gathers its food in summer (Prov. 6:8). No colony needed, just a quick look at Budira.' }),
  c => ({ t: 'Where is your treasure?', b: 'Where your treasure is, there your heart will be also (Matt. 6:21). Let’s check the treasure went where you planned.' }),
  c => ({ t: 'Faithful in little', b: 'Faithful in little, faithful in much (Luke 16:10). Start small: tick one paid item today.' }),
  c => ({ t: 'Built by wisdom', b: 'By wisdom a house is built (Prov. 24:3). By Budira it stays on budget. Quick check-in?' }),
  c => ({ t: 'Sunday reset', b: 'A day of rest, not a rest from the budget. Five minutes with Budira and the week starts tidy.' }),
  c => ({ t: 'Cheerful giver', b: 'God loves a cheerful giver (2 Cor. 9:7). He also loves a giver who knows what’s left after giving.' }),
  c => ({ t: 'Daily bread, weekly check', b: 'Give us this day our daily bread. And this week, a budget that adds up.' }),
  c => c.partner ? ({ t: 'Budget date night', b: `Grab ${c.partner}, a cup of tea and Budira. The only date night that saves you money.` }) : null,
];
const contextual = [
  c => !c.hasMonth ? ({ t: 'New month, new mercies', b: `His mercies are new every morning (Lam. 3:23), and ${c.curLabel} needs a budget. Add it in one tap.` }) : null,
  c => c.hasMonth && c.salaryMissing ? ({ t: 'Salary, where art thou?', b: `${c.salName}’s ${c.income ? 'income' : 'salary'} isn’t entered yet. Add it so Budira can tell you what’s left.` }) : null,
  c => c.unpaid > 0 ? ({ t: `${c.unpaid} still waiting`, b: `${c.unpaid} item${c.unpaid > 1 ? 's' : ''} in ${c.curName} ${c.unpaid > 1 ? 'aren’t' : 'isn’t'} ticked yet. Paid any? Mark them so Expenses add up.` }) : null,
  c => c.daysLeft <= 7 && !c.hasNext ? ({ t: `${c.nextName} is around the corner`, b: `Only ${c.daysLeft} day${c.daysLeft === 1 ? '' : 's'} left in ${c.curName}. Set up ${c.nextName} now and start it with a plan.` }) : null,
  c => c.famGoal ? ({ t: 'Family pot update', b: `Family savings: ${eur(c.famPlanned)} planned toward ${eur(c.famGoal)}${c.famGoalBy ? ' by ' + label(c.famGoalBy) : ''}. Keep the pot growing together.` }) : null,
  c => !c.famGoal && c.famPlanned > 0 ? ({ t: 'Give the family pot a finish line', b: `You’ve planned ${eur(c.famPlanned)} in family savings. Set a goal so you both know where you’re heading.` }) : null,
  c => c.hasMonth && c.unpaid === 0 && c.items > 0 ? ({ t: 'All ticked', b: `Everything in ${c.curName} is marked paid. Well done, good and faithful steward.` }) : null,
];

const paydayMsgs = [
  c => c.salaryMissing || !c.hasMonth ? ({ t: 'Payday!', b: `It’s payday, ${c.name}. Enter ${c.salName}’s ${c.income ? 'income' : 'salary'} so Budira can show what’s left.` }) : null,
  c => c.hasTithe ? ({ t: 'Firstfruits first', b: 'Honour the Lord with your wealth and with the firstfruits (Prov. 3:9). Payday’s here: tithe first, then the plan.' }) : null,
  c => ({ t: 'A good and perfect gift', b: 'Every good and perfect gift is from above (James 1:17). Today’s gift has landed. Give it a job in Budira.' }),
  c => ({ t: 'Payday, plan day', b: 'Salary’s in. Before it wanders off, tick what you’ve paid and set aside the savings.' }),
  c => c.hasJoint ? ({ t: 'Feed the family pot', b: `Payday! Move this month’s joint savings before the shops notice. The family pot is at ${eur(c.famPlanned)} planned.` }) : null,
];
function pickPayday(c, i) {
  if (c.income) return { t: 'Monthly check-in', b: `Time for your monthly check-in, ${c.name}. Add ${MN[M - 1]}’s income and plan your budget.` };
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

// ---- recurring items: remind the day before and on the day
const ord = n => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
const mDiff = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5) - +a.slice(5));
const tmr = new Date(Date.UTC(Y, M - 1, D + 1)); const TY = tmr.getUTCFullYear(), TM = tmr.getUTCMonth() + 1, TD = tmr.getUTCDate();
const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const dueOn = (it, y, m) => Math.min(+it.due, dim(y, m));
function dueItems(allDocs, uid, y, m, d) {
  const k = key(y, m), out = [];
  const mine = allDocs.filter(x => x.user_id === uid);
  const budgets = [...new Set(mine.map(x => x.doc_id.replace(/^m_(.*)_\d{4}-\d{2}$/, '$1')))];
  for (const b of budgets) {
    const ms = mine.filter(x => x.doc_id.startsWith('m_' + b + '_')).sort((p, q) => p.doc_id.localeCompare(q.doc_id));
    const exact = ms.find(x => x.doc_id === 'm_' + b + '_' + k);
    const src = exact || ms.filter(x => x.doc_id.slice(-7) < k).pop(); if (!src) continue;
    const look = it => {
      if (!it.recurring || !it.due) return;
      if (it.rMonths && it.rStart && mDiff(it.rStart, k) + 1 > +it.rMonths) return;
      if (dueOn(it, y, m) !== d) return;
      if (exact && it.paid) return;
      out.push(it.name + ' (' + eur(+it.amount || 0) + ')');
    };
    (src.data.items || []).forEach(it => { if ((it.subs || []).length) { if (!(exact && it.paid)) it.subs.forEach(look) } else look(it) });
  }
  return out;
}
const joinNames = a => a.length === 1 ? a[0] : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];

const META = {};
if (MODE === 'payday') {
  const pr = await sb.rpc('purge_closed_households');
  if (pr.error) { if (!/purge_closed_households/.test(pr.error.message || '')) console.error('purge failed', pr.error.message); }
  else if (pr.data) console.log(`Closed households deleted: ${pr.data}.`);
  const must0 = r => { if (r.error) throw r.error; return r.data; };
  const subs0 = must0(await sb.from('push_subs').select('endpoint,user_id,subscription'));
  const raw = must0(await sb.from('user_docs').select('user_id,doc_id,data'));
  const all = raw.filter(x => /^m_.+_\d{4}-\d{2}$/.test(x.doc_id));
  raw.filter(x => x.doc_id === 'meta').forEach(x => { META[x.user_id] = x.data || {} });
  const hu0 = await sb.from('household_users').select('user_id,household_id'); const fs0 = await sb.from('family_settings').select('*');
  const curOf = uid => { const fs = fs0.data || []; if (hu0.error) return (fs.find(f => f.id === 1) || {}).currency || 'EUR'; const h = ((hu0.data || []).find(x => x.user_id === uid) || {}).household_id; return (fs.find(f => f.household_id === h) || {}).currency || 'EUR'; };
  let n = 0;
  for (const uid of [...new Set(subs0.map(s => s.user_id))]) {
    CUR = ((META[uid] || {}).currency) || curOf(uid);
    const rem = (META[uid] || {}).reminders || {};
    const today = rem.due === false ? [] : dueItems(all, uid, Y, M, D), soon = rem.due === false ? [] : dueItems(all, uid, TY, TM, TD);
    const msgs = [];
    // savings nudge: tomorrow is this person's payday and this month's savings aren't all ticked
    if (rem.save !== false && TD === paydayFor(TY, TM, (META[uid] || {}).payday)) {
      const isS = x => x && ['joint', 'personal', 'savings'].includes(x.kind);
      const pf0 = periodFor((META[uid] || {}).payday); const left = all.filter(x => x.user_id === uid && x.doc_id.endsWith('_' + pf0.ck)).some(x => (x.data.items || []).some(it => { const sb2 = it.subs || []; return sb2.length ? sb2.some(y => (isS(y) || isS(it)) && !(y.paid || it.paid)) : isS(it) && !it.paid; }));
      const incU = (((META[uid] || {}).budgets) || []).length > 0 && ((META[uid] || {}).budgets || []).every(b => b.kind === 'income');
      if (left) msgs.push({ t: 'Savings first', b: `${incU ? 'Your check-in is tomorrow' : 'Payday is tomorrow'}. ${spendName(pf0.ck, pf0.shift)}’s savings aren’t ticked yet. Don’t forget to put them away.`, tag: 'duopurse-savings' });
    }
    if (today.length) msgs.push({ t: 'Due today', b: joinNames(today) + (today.length > 1 ? ' are due today. Tick them once they’re paid.' : ' is due today. Tick it once it’s paid.'), tag: 'duopurse-due-today' });
    if (soon.length) msgs.push({ t: 'Due tomorrow', b: joinNames(soon) + (soon.length > 1 ? ' are' : ' is') + ' due tomorrow.', tag: 'duopurse-due-tomorrow' });
    for (const msg of msgs) {
      console.log('due reminder:', msg.b); n++;
      if (DRY) continue;
      for (const s of subs0.filter(s => s.user_id === uid)) {
        try { await webpush.sendNotification(s.subscription, JSON.stringify({ title: 'Budira', body: msg.b, url: '/', tag: msg.tag })); }
        catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await sb.from('push_subs').delete().eq('endpoint', s.endpoint); else console.error('send failed', e.statusCode, e.body || e.message); }
      }
    }
  }
  console.log(`Recurring reminders: ${n}.`);

  // ---- new-month emails: 2 days before payday, and on payday, if the next budget isn't set up yet
  const RESEND = process.env.RESEND_API_KEY, FROM = process.env.EMAIL_FROM || 'Budira <hello@budira.app>';
  if (!RESEND && !DRY) console.log('New-month emails skipped: add the RESEND_API_KEY secret in GitHub to send them.');
  else {
    const mailed = {}; raw.filter(x => x.doc_id === 'mail_nm').forEach(x => { mailed[x.user_id] = (x.data && x.data.sent) || []; });
    const pro = await sb.from('profiles').select('id,display_name'); const nm = id => (((pro.data || []).find(x => x.id === id) || {}).display_name || '').split(' ')[0];
    let people = [];
    for (let page = 1; page < 50; page++) { const r = await sb.auth.admin.listUsers({ page, perPage: 1000 }); if (r.error) { console.error('listUsers failed', r.error.message); break; } people = people.concat(r.data.users || []); if ((r.data.users || []).length < 1000) break; }
    let e = 0;
    for (const u of people) {
      const m = META[u.id]; if (!u.email || !m || !(m.budgets || []).length) continue;
      if ((m.reminders || {}).email === false) continue;
      const p = m.payday || {}, dayMode = (p.mode || 'day') === 'day';
      const pf = periodFor(p), nk = nextKey(pf.ck);
      const daysTo = Math.round((Date.UTC(+nk.slice(0, 4), +nk.slice(5) - 1, paydayFor(+nk.slice(0, 4), +nk.slice(5), p)) - Date.UTC(Y, M - 1, D)) / 86400000);
      let target = null, when = null;
      if (daysTo === 2) { target = nk; when = 'pre'; }
      else if (pf.ck === thisM && D === paydayFor(Y, M, p)) { target = thisM; when = 'day'; }
      if (!target) continue;
      if ((m.budgets || []).every(b => all.some(x => x.user_id === u.id && x.doc_id === 'm_' + b.id + '_' + target))) continue;
      const tag = target + ':' + when; if ((mailed[u.id] || []).includes(tag)) continue;
      const shift = dayMode && (+p.day || 25) >= 15, mon = spendName(target, shift), who = nm(u.id) || 'there';
      const lead = when === 'pre' ? (dayMode ? 'Payday is in 2 days' : 'A new month starts in 2 days') : (dayMode ? 'It’s payday' : 'A new month has started');
      const subject = when === 'pre' ? `Get ready for ${mon}: set up your budget` : (dayMode ? `It’s payday. Set up your ${mon} budget` : `A new month: set up your ${mon} budget`);
      const unsub = APP_URL + '/api/unsubscribe?u=' + u.id + '&s=' + crypto.createHmac('sha256', SUPABASE_SECRET_KEY).update('unsub.' + u.id).digest('hex').slice(0, 32);
      const manage = APP_URL + '/home#reminders';
      const ticks = ['Add your income or salary', 'Copy over last month’s budget', 'Decide what to do with any unticked items'];
      const text = `Hi ${who},\n\n${lead}, and your ${mon} budget isn’t set up yet. Open Budira to get ready for the month ahead:\n\n${ticks.map(t => '✓ ' + t).join('\n')}\n\nSet up ${mon}: ${APP_URL}/home\n\nYou can turn these emails off in Budira: Menu > Reminders.\nManage notifications: ${manage}\nUnsubscribe: ${unsub}\nhello@budira.app · © Budira`;
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0;background:#ffffff"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff"><tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;font-family:Arial,Helvetica,sans-serif;color:#141216"><tr><td style="padding:28px 24px 8px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="vertical-align:middle"><img src="${APP_URL}/logo-mark.png?v=7" width="44" height="44" alt="" style="display:block;border:0"></td><td style="vertical-align:middle;padding-left:12px;font-size:30px;font-weight:700;letter-spacing:-0.5px;color:#141216">Budira</td></tr></table></td></tr>`
        + `<tr><td style="padding:20px 24px 0;font-size:16px;line-height:1.5">Hi ${who},</td></tr>`
        + `<tr><td style="padding:14px 24px 0;font-size:16px;line-height:1.5">${lead}, and your <b>${mon}</b> budget isn’t set up yet. Open Budira to get ready for the month ahead:</td></tr>`
        + `<tr><td style="padding:12px 24px 0"><table role="presentation" cellpadding="0" cellspacing="0">${ticks.map(t => `<tr><td style="padding:6px 10px 6px 0;color:#D92693;font-size:18px;font-weight:700;vertical-align:top">&#10003;</td><td style="padding:6px 0;font-size:16px;line-height:1.4">${t}</td></tr>`).join('')}</table></td></tr>`
        + `<tr><td style="padding:24px 24px 0"><a href="${APP_URL}/home" style="background:#D92693;color:#ffffff;text-decoration:none;padding:13px 26px;border-radius:10px;font-weight:700;font-size:16px;display:inline-block">Set up ${mon}</a></td></tr>`
        + `<tr><td style="padding:28px 24px 0;font-size:13px;line-height:1.5;color:#6B6675">You can turn these emails off in Budira: Menu &gt; Reminders.</td></tr>`
        + `<tr><td style="padding:10px 24px 28px;font-size:12px;line-height:1.6;color:#6B6675"><a href="${manage}" style="color:#6B6675">Manage notifications</a> &bull; <a href="${unsub}" style="color:#6B6675">Unsubscribe</a> &bull; <a href="mailto:hello@budira.app" style="color:#6B6675">hello@budira.app</a> &bull; &copy; Budira</td></tr></table></td></tr></table></body></html>`;
      console.log(`new-month email (${when}) to user ${u.id.slice(0, 8)}: ${subject}`); e++;
      if (DRY) continue;
      const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + RESEND, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: FROM, to: [u.email], subject, html, text, headers: { 'List-Unsubscribe': '<' + unsub + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }) });
      if (!r.ok) { console.error('email failed', r.status, (await r.text()).slice(0, 200)); continue; }
      await sb.from('user_docs').upsert({ user_id: u.id, doc_id: 'mail_nm', data: { sent: [...(mailed[u.id] || []), tag].slice(-12) }, updated_at: new Date().toISOString() });
    }
    console.log(`New-month emails: ${e}.`);
  }
}

if (MODE === 'weekly') { const r0 = await sb.from('user_docs').select('user_id,data').eq('doc_id', 'meta'); if (r0.error) throw r0.error; (r0.data || []).forEach(x => { META[x.user_id] = x.data || {} }); }
const wants = uid => { const m = META[uid] || {}, rem = m.reminders || {}; if (MODE === 'weekly') return rem.weekly !== false; if (rem.payday === false) return false; return process.env.FORCE === '1' || D === paydayFor(Y, M, m.payday); };
if (MODE === 'payday' && process.env.FORCE !== '1' && !Object.keys(META).some(wants)) {
  // nobody's payday today: the reads above keep Supabase active; stop here
  const r = await sb.from('family_settings').select('id').limit(1); if (r.error) throw r.error;
  console.log('Not anyone’s payday today. Supabase checked.'); process.exit(0);
}

// ---- load data (these reads also count as activity for Supabase)
const must = r => { if (r.error) throw r.error; return r.data; };
const subs = must(await sb.from('push_subs').select('endpoint,user_id,subscription'));
const profiles = must(await sb.from('profiles').select('id,display_name'));
const contribs = must(await sb.from('contribs').select('user_id,months'));
const famAll = must(await sb.from('family_settings').select('*'));
const huR = await sb.from('household_users').select('user_id,household_id'); const hus = huR.error ? null : huR.data;  // null = before households update
const hhOf = uid => hus ? ((hus.find(x => x.user_id === uid) || {}).household_id || null) : 'one';
const mates = uid => hus ? hus.filter(x => x.household_id === hhOf(uid)).map(x => x.user_id) : profiles.map(p => p.id);
const famOf = uid => (hus ? famAll.find(f => f.household_id === hhOf(uid)) : famAll.find(f => f.id === 1)) || {};
const docs = must(await sb.from('user_docs').select('user_id,doc_id,data').or(`doc_id.like.m_%_${prevKey(thisM)},doc_id.like.m_%_${thisM},doc_id.like.m_%_${nextM}`));
const nameOf = id => ((profiles.find(p => p.id === id) || {}).display_name || '').split(' ')[0];
const famPlannedOf = uid => { const m = mates(uid); return Math.round(contribs.filter(r => m.includes(r.user_id)).reduce((a, r) => a + Object.values(r.months || {}).reduce((x, v) => x + (+v.planned || 0), 0), 0) * 100) / 100; };

const users = [...new Set(subs.map(s => s.user_id))].filter(wants).filter(uid => !hus || mates(uid).length === 2);
const sent = { ok: 0, gone: 0, failed: 0 };
for (const [i, uid] of users.entries()) {
  CUR = ((META[uid] || {}).currency) || famOf(uid).currency || 'EUR';
  const mine = docs.filter(d => d.user_id === uid);
  const pf = periodFor((META[uid] || {}).payday);
  const cur = mine.filter(d => d.doc_id.endsWith('_' + pf.ck)).map(d => d.data);
  let unpaid = 0, items = 0, hasTithe = false, hasJoint = false;
  cur.forEach(d => (d.items || []).forEach(it => { items++; if (/tithe/i.test(it.name)) hasTithe = true; if (it.kind === 'joint' || (it.subs || []).some(x => x.kind === 'joint')) hasJoint = true; const subsI = it.subs || []; const paid = subsI.length ? subsI.every(x => x.paid) : it.paid; if (!paid) unpaid++; }));
  const c = {
    name: nameOf(uid) || 'friend',
    partner: profiles.filter(p => p.id !== uid && mates(uid).includes(p.id)).map(p => (p.display_name || '').split(' ')[0]).filter(Boolean)[0] || '',
    hasMonth: cur.length > 0, hasNext: mine.some(d => d.doc_id.endsWith('_' + pf.nk)),
    curName: spendName(pf.ck, pf.shift), curLabel: spendLabel(pf.ck, pf.shift), nextName: spendName(pf.nk, pf.shift), salName: MN[+pf.ck.slice(5) - 1], daysLeft: pf.days,
    salaryMissing: cur.length > 0 && cur.every(d => d.salary == null),
    income: (((META[uid] || {}).budgets) || []).length > 0 && ((META[uid] || {}).budgets || []).every(b => b.kind === 'income'),
    unpaid, items, hasTithe, hasJoint, famPlanned: famPlannedOf(uid), famGoal: famOf(uid).goal != null ? +famOf(uid).goal : null, famGoalBy: famOf(uid).goal_by || null,
  };
  const msg = MODE === 'payday' ? pickPayday(c, i) : pick(c, i);
  console.log(`user ${i + 1}: "${msg.t}" — ${msg.b}`);
  if (DRY) continue;
  for (const s of subs.filter(s => s.user_id === uid)) {
    try { await webpush.sendNotification(s.subscription, JSON.stringify({ title: 'Budira', body: msg.b, url: '/', tag: MODE === 'payday' ? 'duopurse-payday' : 'duopurse-weekly' })); sent.ok++; }
    catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) { await sb.from('push_subs').delete().eq('endpoint', s.endpoint); sent.gone++; }
      else { sent.failed++; console.error('send failed', e.statusCode, e.body || e.message); }
    }
  }
}
console.log(`[${MODE}] Supabase checked (${subs.length} phone(s) signed up). Sent ${sent.ok}, removed ${sent.gone} old, failed ${sent.failed}.`);
