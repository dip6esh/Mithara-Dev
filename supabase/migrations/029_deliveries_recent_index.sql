-- Mithara — 029: faster Deliveries page
-- The Deliveries page lists "the 15 most recently handed-over home deliveries":
--   where status = 'completed' and delivery_type = 'delivery' order by updated_at desc limit 15
-- Without a matching index the database reads every completed order and sorts them, which gets slower with each
-- order you complete. This small partial index (only completed home deliveries) lets it read just the newest 15.
-- Safe to run more than once. Rollback: supabase/rollbacks/029_rollback_deliveries_recent_index.sql
create index if not exists idx_orders_delivery_completed_recent
  on public.orders (updated_at desc)
  where status = 'completed' and delivery_type = 'delivery';
