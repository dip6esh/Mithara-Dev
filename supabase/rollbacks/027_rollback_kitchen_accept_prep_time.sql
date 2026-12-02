-- ============================================================
-- Rollback for 027_kitchen_accept_prep_time.sql
-- Removes the accept / preparation-time columns. The stored times are DELETED.
-- Put the app back to the version before this change too.
-- The kitchen / counter permission list (orders_staff_guard) can stay as it is: the extra names are harmless.
-- Run in: Supabase Dashboard → SQL Editor → New Query → Run
-- ============================================================

drop trigger  if exists trg_04_orders_accept_times on public.orders;
drop function if exists public.orders_accept_times();

alter table public.orders drop constraint if exists orders_prep_minutes_check;
alter table public.orders
  drop column if exists accepted_at,
  drop column if exists prep_minutes,
  drop column if exists ready_by;
