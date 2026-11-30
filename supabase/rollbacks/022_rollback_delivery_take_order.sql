-- ============================================================
-- Rollback for 022_delivery_take_order.sql
-- Removes the "I'll deliver this" step: who took each delivery and when they left is DELETED.
-- Puts the staff permission check back as migration 014 had it.
-- Roll back 025, 024 and 023 first if you ran them (024 uses these columns).
-- Also put the app back to the version before this change (zip number 23).
-- Run in: Supabase Dashboard → SQL Editor → New Query → Run
-- ============================================================

drop trigger  if exists trg_02_orders_delivery_claim on public.orders;
drop function if exists public.orders_delivery_claim_guard();

-- Things from 024 that depend on these columns (harmless if 024 was never run).
drop policy if exists "Delivery sees own deliveries" on public.orders;
drop index  if exists public.idx_orders_delivery_person;

-- Back to the 014 version of the staff permission check.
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
    allowed := allowed || array['status', 'payment_status', 'payment_method', 'paid_via', 'paid_at', 'updated_at'];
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

alter table public.orders
  drop column if exists out_for_delivery_by,
  drop column if exists out_for_delivery_by_name,
  drop column if exists out_for_delivery_at;
