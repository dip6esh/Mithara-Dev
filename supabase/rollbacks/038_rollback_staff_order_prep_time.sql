-- Undo 038: go back to the previous create_staff_order() by running migration 036 again.
-- Nothing else changes: orders already accepted keep their preparation time.
select 'Re-run supabase/migrations/036_staff_orders.sql to restore the previous version of create_staff_order()' as note;
