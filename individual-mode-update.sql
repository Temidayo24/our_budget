-- DuoPurse: Individual and Couple modes
-- Run this once in Supabase → SQL Editor, after households-update.sql.
--  * Individual accounts get their own one-person household (their currency lives there).
--  * An Individual can invite a partner later. They stay usable while the invite is pending,
--    can cancel it, and become Partner 1 when the partner joins (their currency stays).
--  * Couple sign-ups work as before.

-- 1. Mode on each household ---------------------------------------
alter table public.households add column if not exists mode text not null default 'couple';
do $$ begin
  alter table public.households add constraint households_mode_check check (mode in ('individual', 'couple'));
exception when duplicate_object then null; end $$;

-- 2. Members: a full couple, or an Individual on their own ---------
create or replace function public.is_member()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.household_users me join public.households h on h.id = me.household_id
    where me.user_id = auth.uid()
      and (h.mode = 'individual'
        or (select count(*) from public.household_users x where x.household_id = me.household_id) = 2)
  );
$$;

-- 3. Where am I? none | waiting | solo | active | closing ----------
create or replace function public.household_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare hh uuid; n int; h record; inv record; partner uuid;
begin
  if auth.uid() is null then return jsonb_build_object('state', 'signed_out'); end if;
  select household_id into hh from household_users where user_id = auth.uid();
  if hh is null then
    return jsonb_build_object('state', 'none',
      'invite_for_me', exists (select 1 from invites i join households x on x.id = i.household_id
        where lower(i.email) = lower(auth.jwt() ->> 'email') and i.used_at is null and i.expires_at > now()
          and (select count(*) from household_users u where u.household_id = i.household_id) = 1));
  end if;
  select * into h from households where id = hh;
  select count(*) into n from household_users where household_id = hh;
  if n < 2 then
    select * into inv from invites where household_id = hh and used_at is null and expires_at > now() - interval '30 days'
      order by created_at desc limit 1;
    if h.mode = 'individual' then
      return jsonb_build_object('state', 'solo', 'household_id', hh,
        'partner_email', inv.email, 'token', inv.token, 'expires_at', inv.expires_at,
        'expired', case when inv.token is null then null else inv.expires_at <= now() end,
        'invite_for_me', exists (select 1 from invites i
          where lower(i.email) = lower(auth.jwt() ->> 'email') and i.household_id <> hh and i.used_at is null and i.expires_at > now()
            and (select count(*) from household_users u where u.household_id = i.household_id) = 1));
    end if;
    return jsonb_build_object('state', 'waiting', 'household_id', hh,
      'partner_email', inv.email, 'token', inv.token, 'expires_at', inv.expires_at,
      'expired', coalesce(inv.expires_at <= now(), true),
      'invite_for_me', exists (select 1 from invites i
        where lower(i.email) = lower(auth.jwt() ->> 'email') and i.household_id <> hh and i.used_at is null and i.expires_at > now()
          and (select count(*) from household_users u where u.household_id = i.household_id) = 1));
  end if;
  select user_id into partner from household_users where household_id = hh and user_id <> auth.uid();
  return jsonb_build_object('state', case when h.closing_at is not null then 'closing' else 'active' end,
    'household_id', hh, 'partner_id', partner, 'closing_at', h.closing_at, 'closing_by', h.closing_by);
end $$;

-- 4. Sign-up: Couple (with partner email) or Individual (no email) --
drop function if exists public.create_household(text);
create or replace function public.create_household(partner_email text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare hh uuid; tok text; me text := lower(auth.jwt() ->> 'email'); pe text := lower(trim(coalesce(partner_email, '')));
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if exists (select 1 from household_users where user_id = auth.uid()) then raise exception 'You are already in a household'; end if;
  if pe = '' then
    insert into households (created_by, mode) values (auth.uid(), 'individual') returning id into hh;
    insert into household_users (user_id, household_id) values (auth.uid(), hh);
    insert into family_settings (household_id) values (hh) on conflict (household_id) do nothing;
    return public.household_status();
  end if;
  if pe !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid partner email'; end if;
  if pe = me then raise exception 'Your partner''s email must be different from yours'; end if;
  insert into households (created_by, mode) values (auth.uid(), 'couple') returning id into hh;
  insert into household_users (user_id, household_id) values (auth.uid(), hh);
  insert into family_settings (household_id) values (hh) on conflict (household_id) do nothing;
  tok := _new_token();
  insert into invites (token, household_id, email, created_by, expires_at) values (tok, hh, pe, auth.uid(), now() + interval '7 days');
  return public.household_status();
end $$;

-- 5. Individual → Couple: invite a partner (or send a new link) -----
create or replace function public.invite_partner(partner_email text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare hh uuid := public.my_household(); tok text; me text := lower(auth.jwt() ->> 'email'); pe text := lower(trim(coalesce(partner_email, '')));
begin
  if hh is null then raise exception 'No household'; end if;
  if (select mode from households where id = hh) <> 'individual' then raise exception 'You already have a partner'; end if;
  if (select count(*) from household_users where household_id = hh) <> 1 then raise exception 'Your partner has already joined'; end if;
  if pe !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter a valid partner email'; end if;
  if pe = me then raise exception 'Your partner''s email must be different from yours'; end if;
  update invites set expires_at = least(expires_at, now()) where household_id = hh and used_at is null;
  tok := _new_token();
  insert into invites (token, household_id, email, created_by, expires_at) values (tok, hh, pe, auth.uid(), now() + interval '7 days');
  return public.household_status();
end $$;

-- Cancel a pending invite: stay Individual
create or replace function public.cancel_invite()
returns jsonb language plpgsql security definer set search_path = public as $$
declare hh uuid := public.my_household();
begin
  if hh is null then raise exception 'No household'; end if;
  if (select count(*) from household_users where household_id = hh) <> 1 then raise exception 'Your partner has already joined'; end if;
  update invites set expires_at = least(expires_at, now()) where household_id = hh and used_at is null;
  delete from invites where household_id = hh and used_at is null;
  return public.household_status();
end $$;

-- 6. Joining turns the household into a couple ----------------------
create or replace function public.accept_invite(tok text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare inv record; mine uuid; mine_n int; hh uuid; me text := lower(auth.jwt() ->> 'email');
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if tok is not null and tok <> '' then
    select * into inv from invites where token = upper(trim(tok));
    if inv is null then raise exception 'This invite link isn''t valid'; end if;
    if lower(inv.email) <> me then raise exception 'This invite was sent to a different email'; end if;
  else
    select i.* into inv from invites i where lower(i.email) = me and i.used_at is null and i.expires_at > now()
      and (select count(*) from household_users u where u.household_id = i.household_id) = 1
    order by i.created_at desc limit 1;
    if inv is null then raise exception 'No invite found for your email'; end if;
  end if;
  if inv.used_at is not null then raise exception 'This invite has already been used'; end if;
  if inv.expires_at <= now() then raise exception 'This invite has expired. Ask your partner for a new link'; end if;
  hh := inv.household_id;
  if (select count(*) from household_users where household_id = hh) <> 1 then raise exception 'This household is already full'; end if;
  select household_id into mine from household_users where user_id = auth.uid();
  if mine is not null then
    if mine = hh then return public.household_status(); end if;
    select count(*) into mine_n from household_users where household_id = mine;
    if mine_n > 1 then raise exception 'This email is already in a household. Close that household before joining another.'; end if;
    delete from households where id = mine;  -- my own one-person household is replaced by my partner's
  end if;
  insert into household_users (user_id, household_id) values (auth.uid(), hh);
  update households set mode = 'couple' where id = hh;
  update invites set used_at = now() where token = inv.token;
  update invites set expires_at = least(expires_at, now()) where household_id = hh and used_at is null;
  insert into family_settings (household_id) values (hh) on conflict (household_id) do nothing;
  return public.household_status();
end $$;

grant execute on function public.household_status(), public.create_household(text), public.invite_partner(text),
  public.cancel_invite(), public.accept_invite(text), public.is_member() to authenticated;


-- 7. New-user alerts for the app owner --------------------------
-- One row per person once the owner has been told about them (only the server writes here).
create table if not exists public.signup_notices (
  user_id uuid primary key references auth.users (id) on delete cascade,
  kind text,
  sent_at timestamptz not null default now()
);
alter table public.signup_notices enable row level security;

-- To see everyone who has joined and their account type, run:
--   select u.email, p.display_name, h.mode, u.created_at,
--          (select count(*) from household_users x where x.household_id = hu.household_id) as people
--   from auth.users u
--   left join profiles p on p.id = u.id
--   left join household_users hu on hu.user_id = u.id
--   left join households h on h.id = hu.household_id
--   order by u.created_at desc;

-- Done. You should see "Success. No rows returned".
