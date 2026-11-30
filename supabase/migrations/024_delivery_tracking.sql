-- Mithara — 024: Delivery tracking
-- Keeps the times needed to see who delivered what, when they left and how long it took:
--   ready_at           when the kitchen marked the order ready (set automatically)
--   out_for_delivery_* who took it and when they left (from 022)
--   delivered_at       when it was handed over at the door (set automatically)
-- Also lets each delivery person read their own past deliveries (not only the last 24 hours).
-- Safe to run more than once. Needs migrations 012, 014 and 022.

alter table public.orders
  add column if not exists ready_at     timestamptz,
  add column if not exists delivered_at timestamptz;

comment on column public.orders.ready_at is 'When the kitchen last marked the order ready (cleared if it goes back to the kitchen).';
comment on column public.orders.delivered_at is 'When the order was handed over (cleared if the handover is undone).';

-- Times are stamped by the database, never typed in by an app. Runs after the permission checks.
create or replace function public.orders_delivery_times()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.kitchen_status = 'ready' and old.kitchen_status is distinct from 'ready' then
    new.ready_at := now();
  elsif old.kitchen_status = 'ready' and new.kitchen_status is distinct from 'ready' and new.status = 'new' then
    new.ready_at := null; -- sent back to the kitchen
  end if;

  if old.status = 'new' and new.status = 'completed' then
    new.delivered_at := now();
  elsif old.status = 'completed' and new.status <> 'completed' then
    new.delivered_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_03_orders_delivery_times on public.orders;
create trigger trg_03_orders_delivery_times
  before update on public.orders
  for each row execute function public.orders_delivery_times();

-- A delivery person can always read the orders they delivered (the normal rules only show the last 24 hours).
drop policy if exists "Delivery sees own deliveries" on public.orders;
create policy "Delivery sees own deliveries" on public.orders for select to authenticated
  using (out_for_delivery_by = (select auth.uid()));

create index if not exists idx_orders_delivery_person
  on public.orders (out_for_delivery_by, out_for_delivery_at desc)
  where out_for_delivery_by is not null;
