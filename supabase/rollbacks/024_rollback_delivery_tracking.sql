-- ============================================================
-- Rollback for 024_delivery_tracking.sql
-- Removes the ready / delivered time stamps and the "delivery person reads their own deliveries" rule.
-- The stored ready and delivered times are DELETED. Delivery times can no longer be worked out.
-- Roll back 025 first if you ran it. Also put the app back to the version before this change (zip number 25).
-- Run in: Supabase Dashboard → SQL Editor → New Query → Run
-- ============================================================

drop trigger  if exists trg_03_orders_delivery_times on public.orders;
drop function if exists public.orders_delivery_times();

drop policy if exists "Delivery sees own deliveries" on public.orders;
drop index  if exists public.idx_orders_delivery_person;

alter table public.orders
  drop column if exists ready_at,
  drop column if exists delivered_at;
