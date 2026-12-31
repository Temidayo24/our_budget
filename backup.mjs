// DuoPurse weekly backup: saves every app table to one JSON file (kept privately in GitHub Actions).
import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) throw new Error('Missing SUPABASE_URL or SUPABASE_SECRET_KEY secret');
const sb = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const tables = ['user_docs', 'shared_docs', 'contribs', 'family_settings', 'family_spends', 'profiles', 'household_members', 'households', 'household_users', 'invites', 'messages', 'push_subs'];
const out = { app: 'DuoPurse', taken: new Date().toISOString(), tables: {} };
for (const t of tables) {
  const r = await sb.from(t).select('*');
  if (r.error) { console.log(`skip ${t}: ${r.error.message}`); continue; }
  out.tables[t] = r.data; console.log(`${t}: ${r.data.length} rows`);
}
const name = `duopurse-backup-${out.taken.slice(0, 10)}.json`;
fs.writeFileSync(name, JSON.stringify(out));
console.log('saved', name);
