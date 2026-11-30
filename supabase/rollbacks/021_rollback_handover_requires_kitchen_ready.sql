-- ============================================================
-- Rollback for 021_handover_requires_kitchen_ready.sql
-- Removes the database rule that an order can only be handed over once the kitchen marked it ready.
-- Orders can then be handed over from the database side at any time again.
-- Also put the app back to the version before this change (zip number 22).
-- Run in: Supabase Dashboard → SQL Editor → New Query → Run
-- ============================================================

drop trigger  if exists trg_01_orders_require_ready on public.orders;
drop function if exists public.orders_require_ready_for_handover();
