-- Undo 036: remove staff order creation. The discount / source / needed-by columns are KEPT (dropping them
-- would lose that history); orders that used them keep working. Invoices go back to ignoring the discount line,
-- so run this only if you have not given discounts yet, or re-run migration 018 afterwards.
drop function if exists public.create_staff_order(jsonb);
