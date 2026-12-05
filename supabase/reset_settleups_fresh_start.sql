-- ============================================================
-- Mithara: reset SETTLE-UPS only (fresh start for testing cash settle-up)
--
-- WARNING: permanently deletes
--   * every cash-on-delivery collection record and every cash settle-up (update 035), and
--   * the delivery settle-up history for door refunds (update 018),
-- and squares up every door refund that was still open, so each rider's balance goes back to zero
-- (the "Cash to hand in" card on Deliveries, and the cards under Returns > Settle-up).
-- Export anything you need first (Supabase > Table Editor > Export to CSV).
--
-- Untouched: orders, invoices, returns, refund records and credit notes, menu, settings, customer
-- accounts, STAFF logins (Admin > Staff) and the Owner login.
-- Orders already handed over before you run this are NOT counted again. Only deliveries handed over
-- afterwards start building a balance.
--
-- Run in: Supabase Dashboard > SQL Editor > New query > Run
-- Safe to run more than once. Parts that belong to an update you have not installed are skipped.
-- ============================================================

begin;

-- 1. Cash on delivery (update 035): settle-up history first, then the per-order collection records.
do $$
begin
  if to_regclass('public.cod_settlements') is not null then
    delete from public.cod_settlements;
  end if;
  if to_regclass('public.cod_collections') is not null then
    delete from public.cod_collections;
  end if;
end $$;

-- 2. Door refunds (update 018): clear the settle-up history, and mark any refund a rider paid at the
--    door that was still open as squared up, so balances start at zero. The refunds themselves stay.
do $$
begin
  if to_regclass('public.refund_settlements') is not null then
    delete from public.refund_settlements;
  end if;
  if to_regclass('public.order_refunds') is not null then
    update public.order_refunds
       set settlement_id = null
     where settlement_id is not null;
    update public.order_refunds
       set settled_at = now()
     where paid_from <> 'business' and settled_at is null;
  end if;
end $$;

commit;

-- Check (optional). All of these should show 0:
-- select count(*) from public.cod_collections;
-- select count(*) from public.cod_settlements;
-- select count(*) from public.refund_settlements;
-- select count(*) from public.order_refunds where paid_from <> 'business' and settled_at is null;
