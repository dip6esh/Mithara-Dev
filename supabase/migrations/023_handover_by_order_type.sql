-- Mithara — 023: Who may hand an order over
--   Home delivery : only the delivery person who took the order ("I'll deliver this"). Nobody else —
--                   not a manager, a biller or the owner.
--   Store pickup  : counter staff, a manager or the owner — never delivery staff.
-- Replaces the rules from 022. Safe to run more than once. Needs migrations 021 and 022.

create or replace function public.orders_delivery_claim_guard()
returns trigger language plpgsql set search_path = public as $$
declare
  r text[] := '{}';
  is_delivery boolean := false;
  is_shop boolean := false;
begin
  -- Not ready (again): nobody is out delivering it.
  if new.status = 'new' and new.kitchen_status is distinct from 'ready' then
    new.out_for_delivery_by := null;
    new.out_for_delivery_by_name := null;
    new.out_for_delivery_at := null;
    return new;
  end if;

  -- The SQL editor and background jobs (no signed-in user) are never limited here.
  if auth.uid() is null then
    return new;
  end if;

  if not public.is_owner() then
    r := public.staff_roles();
  end if;
  is_delivery := r @> array['delivery'];
  is_shop := public.is_owner() or r && array['manager', 'counter'];

  -- Taking an order: delivery staff only; a ready home delivery nobody else has taken.
  if new.out_for_delivery_by is distinct from old.out_for_delivery_by then
    if new.out_for_delivery_by is not null then
      if not is_delivery then
        raise exception 'Only delivery staff can take an order for delivery.';
      end if;
      if old.out_for_delivery_by is not null and old.out_for_delivery_by <> auth.uid() then
        raise exception 'Another delivery person has already taken this order.';
      end if;
      if old.status <> 'new' or old.kitchen_status is distinct from 'ready' or old.delivery_type <> 'delivery' then
        raise exception 'Only a ready home-delivery order can be taken for delivery.';
      end if;
      new.out_for_delivery_by := auth.uid();
      new.out_for_delivery_by_name := public.acting_staff_name();
      new.out_for_delivery_at := now();
    else
      -- Releasing: the person who took it, or a manager / the owner.
      if not is_shop and old.out_for_delivery_by is distinct from auth.uid() then
        raise exception 'Only the delivery person who took this order can release it.';
      end if;
      new.out_for_delivery_by_name := null;
      new.out_for_delivery_at := null;
    end if;
  end if;

  -- Handing over (received -> handed over):
  --   home delivery : ONLY the delivery person who took it (nobody else, managers and the owner included)
  --   store pickup  : counter, manager or owner (never delivery staff)
  if old.status = 'new' and new.status = 'completed' then
    if old.delivery_type = 'delivery' then
      if old.out_for_delivery_by is distinct from auth.uid() then
        raise exception 'A home delivery can only be handed over by the delivery person who took it. Tap "I''ll deliver this" first.';
      end if;
    elsif not is_shop then
      raise exception 'Only the counter, a manager or the owner can hand over a pickup order.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_02_orders_delivery_claim on public.orders;
create trigger trg_02_orders_delivery_claim
  before update on public.orders
  for each row execute function public.orders_delivery_claim_guard();
