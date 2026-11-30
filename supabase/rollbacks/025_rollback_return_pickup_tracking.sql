-- ============================================================
-- Rollback for 025_return_pickup_tracking.sql
-- Removes the "Item received at store" step and the delivery person's pickup history.
-- The record of who brought each item back and who received it at the store is DELETED.
-- Also put the app back to the version before this change (zip number 26), or the Returns page,
-- Delivery tracking and Deliveries pages will ask for things that no longer exist.
-- Run in: Supabase Dashboard → SQL Editor → New Query → Run
-- ============================================================

drop function if exists public.receive_return_at_store(uuid, text);
drop function if exists public.my_pickup_history(timestamptz);

alter table public.order_returns
  drop column if exists received_at_store_at,
  drop column if exists received_by,
  drop column if exists received_by_name,
  drop column if exists brought_back_by_name;
