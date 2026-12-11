-- Rollback for 039: removes the "was delivered" memory. Put the 033 version of cancel_order back first by running
-- the cancel_order part of supabase/migrations/033_order_cancellation.sql, then run this.
alter table public.order_cancellations drop column if exists was_delivered;
