-- Mithara — 025: Return pickups: who brought the item back to the store
-- After a delivery person collects an old item at the customer's door, counter staff or a manager confirm
-- "Item received at store" and record who brought it back. Nothing is timed. Safe to run more than once.
-- Needs migrations 017, 018 and 019.

alter table public.order_returns
  add column if not exists received_at_store_at timestamptz,
  add column if not exists received_by          uuid,
  add column if not exists received_by_name     text,
  add column if not exists brought_back_by_name text;

-- The store confirms the item arrived, and who brought it. Owner, manager or counter only.
create or replace function public.receive_return_at_store(p_case_id uuid, p_brought_by text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_by text;
begin
  if not public.has_staff_role('manager', 'counter') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select * into r from order_returns where id = p_case_id for update;
  if not found then
    raise exception 'That return case was not found.' using errcode = 'P0001';
  end if;
  if r.status = 'cancelled' then
    raise exception 'This return was cancelled.' using errcode = 'P0001';
  end if;
  if not coalesce(r.pickup_required, false) or r.pickup_status <> 'picked_up' then
    raise exception 'This item has not been collected from the customer yet.' using errcode = 'P0001';
  end if;
  if r.received_at_store_at is not null then
    raise exception 'This item is already marked as received at the store.' using errcode = 'P0001';
  end if;

  v_by := coalesce(nullif(left(btrim(coalesce(p_brought_by, '')), 80), ''), r.pickup_by_name, 'Unknown');

  update order_returns
     set received_at_store_at = now(),
         received_by = auth.uid(),
         received_by_name = public.acting_staff_name(),
         brought_back_by_name = v_by
   where id = r.id;

  return jsonb_build_object('case_id', r.id, 'received', true, 'brought_back_by', v_by);
end;
$$;

-- A delivery person's own collected pickups (they cannot read the returns table directly).
create or replace function public.my_pickup_history(p_since timestamptz default (now() - interval '7 days'))
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_staff_role('delivery', 'manager') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'case_id', r.id, 'case_number', r.case_number, 'order_number', r.order_number,
        'customer_name', r.customer_name, 'resolution', r.resolution, 'status', r.status,
        'refund_at_door', r.refund_at_door, 'pickup_at', r.pickup_at,
        'received_at_store_at', r.received_at_store_at, 'brought_back_by_name', r.brought_back_by_name,
        'refund_method', f.method, 'refund_paid_from', f.paid_from
      ) order by r.pickup_at desc)
      from order_returns r
      left join lateral (
        select method, paid_from from order_refunds where return_id = r.id order by paid_at desc limit 1
      ) f on true
     where r.pickup_by = auth.uid() and r.pickup_status = 'picked_up' and r.pickup_at >= p_since
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.receive_return_at_store(uuid, text) from public, anon;
revoke all on function public.my_pickup_history(timestamptz)      from public, anon;
grant execute on function public.receive_return_at_store(uuid, text) to authenticated;
grant execute on function public.my_pickup_history(timestamptz)      to authenticated;
