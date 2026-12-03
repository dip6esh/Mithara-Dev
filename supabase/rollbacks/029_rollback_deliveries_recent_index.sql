-- Undo 029: remove the Deliveries "recently handed over" index (the page keeps working, just slower on big histories).
drop index if exists public.idx_orders_delivery_completed_recent;
