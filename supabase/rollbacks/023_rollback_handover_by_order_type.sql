-- ============================================================
-- Rollback for 023_handover_by_order_type.sql
-- Puts the delivery rules back as migration 022 had them:
--   • any delivery person must have taken a home delivery ("I'll deliver this") before handing it over;
--   • managers, counter staff and the owner can hand over ANY order again (home delivery included);
--   • delivery staff are no longer blocked from handing over pickup orders at the database level.
-- Also put the app back to the version before this change (zip number 24).
-- Run in: Supabase Dashboard → SQL Editor → New Query → Run
-- ============================================================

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
