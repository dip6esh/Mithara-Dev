-- Mithara — 027: Kitchen accepts an order and sets the preparation time
-- Flow:  order received (kitchen has NOT accepted it)  ->  kitchen taps "Accept order" and enters a time
--        (minutes or hours)  ->  Preparing  ->  Ready.
-- Until an order is accepted, delivery staff do not see it at all (the app hides it; see deliveries.tsx).
--   accepted_at   when the kitchen accepted the order (set automatically)
--   prep_minutes  the time the kitchen entered, in minutes (1 to 1440)
--   ready_by      accepted time + prep_minutes, i.e. the "ready in about ..." moment (set automatically)
-- Safe to run more than once. Needs migrations 012, 014, 022 and 024. Existing orders are not changed:
-- an order that is already Preparing / Ready simply has no time (the app shows "Being prepared" without one).

alter table public.orders
  add column if not exists accepted_at  timestamptz,
  add column if not exists prep_minutes integer,
  add column if not exists ready_by     timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'orders_prep_minutes_check') then
    alter table public.orders
      add constraint orders_prep_minutes_check
      check (prep_minutes is null or (prep_minutes between 1 and 1440));
  end if;
end $$;

comment on column public.orders.accepted_at is 'When the kitchen accepted the order (cleared if it is moved back to New).';
comment on column public.orders.prep_minutes is 'Preparation time the kitchen entered, in minutes.';
comment on column public.orders.ready_by is 'Estimated ready time: set when the kitchen accepts (or changes the time), cleared if moved back to New.';

-- 1. Kitchen and counter staff may set the three new columns (everything else in the guard is unchanged) ----
create or replace function public.orders_staff_guard()
returns trigger language plpgsql set search_path = public as $$
declare
  r       text[];
  allowed text[] := '{}';
  changed text[];
  k       text;
begin
  -- Owner, the SQL editor, background jobs: no limits. (auth.uid() is null for those.)
  if auth.uid() is null or public.is_owner() then
    return new;
  end if;

  r := public.staff_roles();
  -- Not a staff member (e.g. a customer cancelling their own unpaid order): unchanged behaviour.
  if cardinality(r) = 0 then
    return new;
  end if;
  if r @> array['manager'] then
    return new;
  end if;

  if r @> array['counter'] then
    allowed := allowed || array[
      'status', 'payment_status', 'payment_method', 'paid_via', 'paid_at', 'admin_notes',
      'kitchen_status', 'kitchen_status_at', 'alert_seen_at', 'updated_at',
      'accepted_at', 'prep_minutes', 'ready_by'];
  end if;
  if r @> array['kitchen'] then
    allowed := allowed || array['kitchen_status', 'kitchen_status_at', 'alert_seen_at', 'updated_at',
      'accepted_at', 'prep_minutes', 'ready_by'];
  end if;
  if r @> array['delivery'] then
    allowed := allowed || array['status', 'payment_status', 'payment_method', 'paid_via', 'paid_at', 'updated_at',
      'out_for_delivery_by', 'out_for_delivery_by_name', 'out_for_delivery_at'];
  end if;

  select coalesce(array_agg(n.key), '{}'::text[]) into changed
    from jsonb_each(to_jsonb(new)) n
    join jsonb_each(to_jsonb(old)) o on o.key = n.key
   where n.value is distinct from o.value;

  foreach k in array changed loop
    if not (k = any (allowed)) then
      raise exception 'Your role is not allowed to change "%" on an order.', k
        using errcode = '42501';
    end if;
  end loop;

  if new.status is distinct from old.status then
    if new.status = 'cancelled' or old.status in ('cancelled', 'completed') then
      raise exception 'Only a manager can cancel, restore or undo an order.'
        using errcode = '42501';
    end if;
    if not (old.status = 'new' and new.status = 'completed') then
      raise exception 'Your role can only move an order from received to handed over.'
        using errcode = '42501';
    end if;
  end if;

  if old.payment_status = 'paid' and new.payment_status is distinct from 'paid' then
    raise exception 'Only a manager can undo a payment.' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- 2. The database stamps the times, the app never types them in ----------------------------------------------
create or replace function public.orders_accept_times()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status <> 'new' then
    return new; -- handed over / cancelled / awaiting payment: nothing to do
  end if;

  if new.kitchen_status = 'preparing' and old.kitchen_status is distinct from 'preparing'
     and old.kitchen_status is distinct from 'ready' then
    -- Just accepted by the kitchen.
    new.accepted_at := now();
    new.ready_by := case when new.prep_minutes is null then null else now() + make_interval(mins => new.prep_minutes) end;
  elsif new.kitchen_status = 'preparing' and new.prep_minutes is distinct from old.prep_minutes then
    -- The kitchen changed the time while preparing: counts from now.
    new.ready_by := case when new.prep_minutes is null then null else now() + make_interval(mins => new.prep_minutes) end;
  elsif new.kitchen_status is null or new.kitchen_status = 'new' then
    -- Back to New: not accepted any more, so the time goes too.
    new.accepted_at := null;
    new.prep_minutes := null;
    new.ready_by := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_04_orders_accept_times on public.orders;
create trigger trg_04_orders_accept_times
  before update on public.orders
  for each row execute function public.orders_accept_times();
