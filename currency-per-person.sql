-- Budira: each partner can have their own currency.
-- Family withdrawals remember the currency they were made in,
-- so changing the joint savings currency later doesn't change their value.
-- Safe to run more than once.

alter table public.family_spends add column if not exists currency text;

update public.family_spends s
set currency = coalesce(f.currency, 'EUR')
from public.household_users hu
join public.family_settings f on f.household_id = hu.household_id
where s.user_id = hu.user_id
  and s.currency is null;
