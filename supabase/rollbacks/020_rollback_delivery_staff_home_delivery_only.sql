-- ============================================================
-- Rollback for 020_delivery_staff_home_delivery_only.sql
-- Migration 020 only re-applied the order rules that migration 014 already installs, word for word.
-- So on a database that has 014, there is nothing for 020 to undo: this script puts the 014 rules back,
-- which is exactly what is there already. It is safe to run and changes nothing in that case.
-- (To remove the delivery staff restriction altogether, run 014_rollback_staff_roles.sql instead.)
-- The app change that goes with 020 is in zip number 22: put the app back to zip number 21 if needed.
-- Run in: Supabase Dashboard → SQL Editor → New Query → Run
-- ============================================================

drop policy if exists "Staff view orders" on public.orders;
create policy "Staff view orders" on public.orders for select to authenticated
  using (
    (select public.staff_roles()) && array['manager', 'counter']
    or ((select public.staff_roles()) @> array['kitchen'] and status = 'new')
    or (
      (select public.staff_roles()) @> array['delivery']
      and delivery_type = 'delivery'
      and (status = 'new' or (status = 'completed' and updated_at > now() - interval '24 hours'))
    )
  );

drop policy if exists "Staff update orders" on public.orders;
create policy "Staff update orders" on public.orders for update to authenticated
  using (
    (select public.staff_roles()) && array['manager', 'counter']
    or ((select public.staff_roles()) @> array['kitchen'] and status = 'new')
    or (
      (select public.staff_roles()) @> array['delivery']
      and delivery_type = 'delivery'
      and status = 'new'
    )
  )
  with check (
    (select public.staff_roles()) && array['manager', 'counter', 'kitchen', 'delivery']
  );
