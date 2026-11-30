-- Mithara — 020: Delivery staff see home-delivery orders only (never store pickups)
-- Safe to run more than once. Re-asserts the order rules from 014 so that, even if an older
-- version of them is still installed, a delivery person can only read or update orders
-- whose delivery_type is 'delivery'.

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
