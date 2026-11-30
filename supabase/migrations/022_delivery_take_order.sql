-- Mithara — 022: "I'll deliver this" step for delivery staff
-- Flow for a home-delivery order:  kitchen marks it ready -> a delivery person taps "I'll deliver this"
-- (the order is now theirs and shows "Out for delivery") -> only then can they mark it handed over at the door.
-- Safe to run more than once. Needs migrations 012, 014 and 021.

-- 1. Who took it, and when -------------------------------------------------------------------
alter table public.orders
  add column if not exists out_for_delivery_by      uuid references auth.users(id) on delete set null,
  add column if not exists out_for_delivery_by_name text,
  add column if not exists out_for_delivery_at      timestamptz;

comment on column public.orders.out_for_delivery_by is
  'The delivery person who tapped "I''ll deliver this" (cleared if the order goes back to the kitchen).';

-- 2. Delivery staff may set those three columns (everything else in the guard is unchanged) --------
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
      'kitchen_status', 'kitchen_status_at', 'alert_seen_at', 'updated_at'];
  end if;
  if r @> array['kitchen'] then
    allowed := allowed || array['kitchen_status', 'kitchen_status_at', 'alert_seen_at', 'updated_at'];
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

-- 3. Rules for taking, releasing and handing over -------------------------------------------------
create or replace function public.orders_delivery_claim_guard()
returns trigger language plpgsql set search_path = public as $$
declare
  r text[];
  delivery_only boolean := false;
begin
  -- Not ready (again): nobody is out delivering it.
  if new.status = 'new' and new.kitchen_status is distinct from 'ready' then
    new.out_for_delivery_by := null;
    new.out_for_delivery_by_name := null;
    new.out_for_delivery_at := null;
    return new;
  end if;

  if auth.uid() is not null and not public.is_owner() then
    r := public.staff_roles();
    delivery_only := r @> array['delivery'] and not (r && array['manager', 'counter']);
  end if;

  -- Taking an order: only a ready home delivery nobody else has taken. Always recorded under the caller.
  if new.out_for_delivery_by is distinct from old.out_for_delivery_by then
    if new.out_for_delivery_by is not null then
      if auth.uid() is not null then
        if old.out_for_delivery_by is not null and old.out_for_delivery_by <> auth.uid() then
          raise exception 'Another delivery person has already taken this order.';
        end if;
        if old.status <> 'new' or old.kitchen_status is distinct from 'ready' or old.delivery_type <> 'delivery' then
          raise exception 'Only a ready home-delivery order can be taken for delivery.';
        end if;
        new.out_for_delivery_by := auth.uid();
        new.out_for_delivery_by_name := public.acting_staff_name();
        new.out_for_delivery_at := now();
      end if;
    else
      -- Releasing: the person who took it, or a manager / the owner.
      if delivery_only and old.out_for_delivery_by is distinct from auth.uid() then
        raise exception 'Only the delivery person who took this order can release it.';
      end if;
      new.out_for_delivery_by_name := null;
      new.out_for_delivery_at := null;
    end if;
  end if;

  -- Handing over at the door: a delivery person must have taken the order themselves first.
  if old.status = 'new' and new.status = 'completed' and delivery_only
     and old.out_for_delivery_by is distinct from auth.uid() then
    raise exception 'Tap "I''ll deliver this" first, then mark the order handed over at the door.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_02_orders_delivery_claim on public.orders;
create trigger trg_02_orders_delivery_claim
  before update on public.orders
  for each row execute function public.orders_delivery_claim_guard();
