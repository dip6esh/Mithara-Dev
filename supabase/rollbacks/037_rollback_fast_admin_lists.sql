-- Undo 037. The Customers page falls back to loading orders directly (slower, but it works).
drop function if exists public.admin_customer_summaries();
drop function if exists public.admin_customer_orders(text);
drop index if exists public.orders_phone_key_idx;
