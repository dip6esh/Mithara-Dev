-- Mithara — 035: Settle cash collected at the door (cash on delivery)
--
-- Until now, when a delivery person marked a pay-at-handover order as handed over, the order became "paid"
-- and that was the end of it: nothing tracked the money the rider was carrying, so the shop could not square up.
--
-- What this adds
--   cod_collections   one row per home delivery whose payment was taken at the door, written by the database
--                     itself the moment the rider hands the order over (the app cannot forget it):
--                       cash          -> the rider holds cash and owes it to the shop
--                       shop_upi      -> paid straight into the shop's account (shop QR): nothing owed
--                       personal_upi  -> paid into the rider's own UPI: the rider owes it to the shop
--                     A UPI payment starts as "shop_upi"; the rider can switch it to "personal_upi" (until it is settled).
--   cod_settlements   one row each time the shop squares up with a rider: what was expected, what was actually
--                     received, and the difference (short / extra). Refunds the rider paid at the door
--                     (cash_to_deduct / owed from update 018) are folded into the same settle-up.
--
-- Not counted here (by design): free replacements, and the price difference of an exchange. Those already have
-- their own settle-up path from updates 018 / 019.
-- Safe to run more than once. Needs migrations 014, 017, 018 and 022.

-- 1. Tables --------------------------------------------------------------------------------------
create table if not exists public.cod_settlements (
  id                     uuid primary key default gen_random_uuid(),
  delivery_user_id       uuid not null,
  delivery_name          text,
  orders_count           int           not null default 0,
  cash_collected         numeric(12, 2) not null default 0,  -- cash taken at the door
  personal_upi_collected numeric(12, 2) not null default 0,  -- UPI taken on the rider's own UPI
  shop_upi_collected     numeric(12, 2) not null default 0,  -- UPI that went straight to the shop (information only)
  refund_cash_deducted   numeric(12, 2) not null default 0,  -- door refunds paid out of the collected cash
  refund_owed_to_rider   numeric(12, 2) not null default 0,  -- door refunds the rider paid from their own money
  expected_amount        numeric(12, 2) not null default 0,  -- what the rider should hand over (negative: the shop pays the rider)
  received_amount        numeric(12, 2) not null default 0,  -- what actually changed hands (negative: the shop paid the rider)
  difference_amount      numeric(12, 2) not null default 0,  -- received - expected (negative = short, positive = extra)
  refund_settlement_id   uuid,
  note                   text,
  settled_by             uuid,
  settled_by_name        text,
  settled_at             timestamptz not null default now()
);
create index if not exists cod_settlements_user_idx on public.cod_settlements (delivery_user_id, settled_at desc);

create table if not exists public.cod_collections (
  order_id         uuid primary key references public.orders (id) on delete cascade,
  order_number     text           not null,
  delivery_user_id uuid           not null,
  delivery_name    text,
  amount_inr       numeric(12, 2) not null check (amount_inr >= 0),
  paid_via         text           not null check (paid_via in ('cash', 'upi')),
  collected_into   text           not null check (collected_into in ('cash', 'shop_upi', 'personal_upi')),
  collected_at     timestamptz    not null default now(),
  settlement_id    uuid references public.cod_settlements (id) on delete set null,
  settled_at       timestamptz,
  constraint cod_collections_into_matches_via check (
    (paid_via = 'cash' and collected_into = 'cash')
    or (paid_via = 'upi' and collected_into in ('shop_upi', 'personal_upi')))
);
create index if not exists cod_collections_open_idx
  on public.cod_collections (delivery_user_id) where settled_at is null;

-- 2. Who can read them. Nobody writes directly: only the trigger and the functions below do. -------------
alter table public.cod_collections enable row level security;
alter table public.cod_settlements enable row level security;

drop policy if exists "Staff read cod collections" on public.cod_collections;
create policy "Staff read cod collections" on public.cod_collections for select to authenticated
  using ((select public.has_staff_role('manager', 'counter')) or delivery_user_id = (select auth.uid()));

drop policy if exists "Staff read cod settlements" on public.cod_settlements;
create policy "Staff read cod settlements" on public.cod_settlements for select to authenticated
  using ((select public.has_staff_role('manager', 'counter')) or delivery_user_id = (select auth.uid()));

revoke all on public.cod_collections from public, anon, authenticated;
revoke all on public.cod_settlements from public, anon, authenticated;
grant select on public.cod_collections to authenticated;
grant select on public.cod_settlements to authenticated;

-- 3. The database records the collection itself -------------------------------------------------------
create or replace function public.cod_track_collection()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- A rider hands over an unpaid home delivery and the payment is taken at the door.
  if old.status = 'new' and new.status = 'completed'
     and new.delivery_type = 'delivery'
     and old.payment_status is distinct from 'paid' and new.payment_status = 'paid'
     and new.paid_via in ('cash', 'upi')
     and new.out_for_delivery_by is not null
     and coalesce(new.is_replacement, false) = false
     and coalesce(new.is_exchange, false) = false then
    insert into public.cod_collections (order_id, order_number, delivery_user_id, delivery_name, amount_inr, paid_via, collected_into)
    values (new.id, new.order_number, new.out_for_delivery_by, new.out_for_delivery_by_name, new.total_inr, new.paid_via,
            case when new.paid_via = 'cash' then 'cash' else 'shop_upi' end)
    on conflict (order_id) do nothing;

  -- The handover or the payment is undone: forget the collection, unless it was already settled.
  elsif (old.status = 'completed' and new.status = 'new')
     or (old.payment_status = 'paid' and new.payment_status is distinct from 'paid') then
    if exists (select 1 from public.cod_collections where order_id = new.id and settled_at is not null) then
      raise exception 'The money for this order was already settled with the rider, so the handover or payment cannot be undone.'
        using errcode = 'P0001';
    end if;
    delete from public.cod_collections where order_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_04_orders_cod_collection on public.orders;
create trigger trg_04_orders_cod_collection
  after update on public.orders
  for each row execute function public.cod_track_collection();

-- 4. The rider says where a UPI payment went ----------------------------------------------------------
create or replace function public.set_cod_upi_destination(p_order_id uuid, p_into text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.cod_collections;
begin
  if p_into is null or p_into not in ('shop_upi', 'personal_upi') then
    raise exception 'Choose shop UPI or your own UPI.' using errcode = 'P0001';
  end if;
  select * into c from public.cod_collections where order_id = p_order_id for update;
  if not found then
    raise exception 'No door payment is recorded for this order.' using errcode = 'P0001';
  end if;
  if c.delivery_user_id is distinct from auth.uid() and not public.has_staff_role('manager') then
    raise exception 'Only the rider who delivered this order can change it.' using errcode = '42501';
  end if;
  if c.paid_via <> 'upi' then
    raise exception 'Only UPI payments can be changed.' using errcode = 'P0001';
  end if;
  if c.settled_at is not null then
    raise exception 'This payment is already settled.' using errcode = 'P0001';
  end if;
  update public.cod_collections set collected_into = p_into where order_id = p_order_id;
  return jsonb_build_object('order_id', p_order_id, 'collected_into', p_into);
end;
$$;

-- 5. Balances -----------------------------------------------------------------------------------------
-- The signed-in rider's own open balance.
create or replace function public.my_cod_balance()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_cash numeric(12, 2); v_pupi numeric(12, 2); v_supi numeric(12, 2); v_n int;
  v_rcash numeric(12, 2); v_rowed numeric(12, 2);
begin
  if not public.has_staff_role('delivery', 'manager') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select coalesce(sum(case when collected_into = 'cash' then amount_inr end), 0),
         coalesce(sum(case when collected_into = 'personal_upi' then amount_inr end), 0),
         coalesce(sum(case when collected_into = 'shop_upi' then amount_inr end), 0),
         count(*)
    into v_cash, v_pupi, v_supi, v_n
    from public.cod_collections where delivery_user_id = auth.uid() and settled_at is null;
  select coalesce(sum(case when paid_from = 'delivery_cash' then amount_inr end), 0),
         coalesce(sum(case when paid_from in ('delivery_pocket', 'delivery_upi') then amount_inr end), 0)
    into v_rcash, v_rowed
    from public.order_refunds where paid_by = auth.uid() and paid_from <> 'business' and settled_at is null;
  return jsonb_build_object(
    'cash', v_cash, 'personal_upi', v_pupi, 'shop_upi', v_supi, 'orders', v_n,
    'refund_cash_deduct', v_rcash, 'refund_owed', v_rowed,
    'net_to_hand_in', v_cash + v_pupi - v_rcash - v_rowed);
end;
$$;

-- Everyone's open balance (Owner, Manager and Counter): one row per rider, COD money and door refunds together.
create or replace function public.cod_balances()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_staff_role('manager', 'counter') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(x order by x ->> 'name') from (
      select jsonb_build_object(
        'user_id', coalesce(c.uid, r.uid),
        'name', coalesce(c.nm, r.nm),
        'cash', coalesce(c.cash, 0),
        'personal_upi', coalesce(c.pupi, 0),
        'shop_upi', coalesce(c.supi, 0),
        'orders', coalesce(c.n, 0),
        'refund_cash_deduct', coalesce(r.ctd, 0),
        'refund_owed', coalesce(r.owed, 0),
        'refunds', coalesce(r.n, 0),
        'net_to_hand_in', coalesce(c.cash, 0) + coalesce(c.pupi, 0) - coalesce(r.ctd, 0) - coalesce(r.owed, 0),
        'since', least(c.since, r.since)) as x
        from (
          select delivery_user_id as uid, max(delivery_name) as nm,
                 sum(case when collected_into = 'cash' then amount_inr end) as cash,
                 sum(case when collected_into = 'personal_upi' then amount_inr end) as pupi,
                 sum(case when collected_into = 'shop_upi' then amount_inr end) as supi,
                 count(*) as n, min(collected_at) as since
            from public.cod_collections where settled_at is null group by delivery_user_id
        ) c
        full join (
          select paid_by as uid, max(paid_by_name) as nm,
                 sum(case when paid_from = 'delivery_cash' then amount_inr end) as ctd,
                 sum(case when paid_from in ('delivery_pocket', 'delivery_upi') then amount_inr end) as owed,
                 count(*) as n, min(paid_at) as since
            from public.order_refunds
           where paid_from <> 'business' and settled_at is null and paid_by is not null
           group by paid_by
        ) r on r.uid = c.uid
    ) s
  ), '[]'::jsonb);
end;
$$;

-- 6. Square up with one rider ---------------------------------------------------------------------------
-- p_received = the money that actually changed hands: positive = the rider handed that much to the shop,
-- negative = the shop paid the rider (when the rider is owed more than they collected).
-- If it differs from what was expected, a note is required so the difference is explained on record.
create or replace function public.settle_delivery_account(p_user_id uuid, p_received numeric, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_cash numeric(12, 2); v_pupi numeric(12, 2); v_supi numeric(12, 2); v_n int; v_name text;
  v_rcash numeric(12, 2); v_rowed numeric(12, 2); v_rn int; v_rname text;
  v_expected numeric(12, 2); v_received numeric(12, 2); v_diff numeric(12, 2);
  v_note text := nullif(btrim(p_note), '');
  v_rsid uuid; v_sid uuid;
begin
  if not public.has_staff_role('manager', 'counter') then
    raise exception 'Only the owner, a manager or the counter can settle with a rider.' using errcode = '42501';
  end if;
  if p_received is null then
    raise exception 'Enter the amount actually received.' using errcode = 'P0001';
  end if;
  v_received := round(p_received, 2);

  -- Lock this rider's open rows so two people settling at once cannot count the same money twice.
  perform 1 from public.cod_collections where delivery_user_id = p_user_id and settled_at is null for update;
  perform 1 from public.order_refunds
    where paid_by = p_user_id and paid_from <> 'business' and settled_at is null for update;

  select coalesce(sum(case when collected_into = 'cash' then amount_inr end), 0),
         coalesce(sum(case when collected_into = 'personal_upi' then amount_inr end), 0),
         coalesce(sum(case when collected_into = 'shop_upi' then amount_inr end), 0),
         count(*), max(delivery_name)
    into v_cash, v_pupi, v_supi, v_n, v_name
    from public.cod_collections where delivery_user_id = p_user_id and settled_at is null;

  select coalesce(sum(case when paid_from = 'delivery_cash' then amount_inr end), 0),
         coalesce(sum(case when paid_from in ('delivery_pocket', 'delivery_upi') then amount_inr end), 0),
         count(*), max(paid_by_name)
    into v_rcash, v_rowed, v_rn, v_rname
    from public.order_refunds where paid_by = p_user_id and paid_from <> 'business' and settled_at is null;

  if v_n = 0 and v_rn = 0 then
    raise exception 'There is nothing to settle for this person.' using errcode = 'P0001';
  end if;

  v_expected := v_cash + v_pupi - v_rcash - v_rowed;
  v_diff := v_received - v_expected;
  if v_diff <> 0 and v_note is null then
    raise exception 'The amount received is % than expected. Add a note explaining the difference.',
      case when v_diff < 0 then 'less' else 'more' end using errcode = 'P0001';
  end if;

  -- Door refunds go into the existing refund history, so the Returns screen stays consistent.
  if v_rn > 0 then
    insert into public.refund_settlements (delivery_user_id, delivery_name, owed_to_delivery, cash_to_deduct, refunds_count, note, settled_by, settled_by_name)
    values (p_user_id, v_rname, v_rowed, v_rcash, v_rn, v_note, auth.uid(), public.acting_staff_name())
    returning id into v_rsid;
    update public.order_refunds set settled_at = now(), settlement_id = v_rsid
     where paid_by = p_user_id and paid_from <> 'business' and settled_at is null;
  end if;

  insert into public.cod_settlements (
    delivery_user_id, delivery_name, orders_count, cash_collected, personal_upi_collected, shop_upi_collected,
    refund_cash_deducted, refund_owed_to_rider, expected_amount, received_amount, difference_amount,
    refund_settlement_id, note, settled_by, settled_by_name)
  values (
    p_user_id, coalesce(v_name, v_rname), v_n, v_cash, v_pupi, v_supi,
    v_rcash, v_rowed, v_expected, v_received, v_diff,
    v_rsid, v_note, auth.uid(), public.acting_staff_name())
  returning id into v_sid;

  update public.cod_collections set settled_at = now(), settlement_id = v_sid
   where delivery_user_id = p_user_id and settled_at is null;

  return jsonb_build_object('settlement_id', v_sid, 'orders', v_n, 'expected', v_expected,
                            'received', v_received, 'difference', v_diff);
end;
$$;

revoke all on function public.set_cod_upi_destination(uuid, text)         from public, anon;
revoke all on function public.my_cod_balance()                            from public, anon;
revoke all on function public.cod_balances()                              from public, anon;
revoke all on function public.settle_delivery_account(uuid, numeric, text) from public, anon;
grant execute on function public.set_cod_upi_destination(uuid, text)      to authenticated;
grant execute on function public.my_cod_balance()                         to authenticated;
grant execute on function public.cod_balances()                           to authenticated;
grant execute on function public.settle_delivery_account(uuid, numeric, text) to authenticated;

-- 7. Live updates (optional: the app also refreshes on its own every 30-45 seconds) -----------------------
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['cod_collections', 'cod_settlements'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- Orders delivered BEFORE this update are not counted (nobody knows which cash is still with a rider).
-- If you want to start from a known point, run this ONCE for the orders whose cash is still unsettled, e.g.
-- everything since the last time you counted (payment_method = 'cash' means the customer chose to pay at handover,
-- so orders paid online are left out). Change the date, remove the leading "--" and run it:
--
-- insert into public.cod_collections (order_id, order_number, delivery_user_id, delivery_name, amount_inr, paid_via, collected_into, collected_at)
-- select id, order_number, out_for_delivery_by, out_for_delivery_by_name, total_inr, paid_via,
--        case when paid_via = 'cash' then 'cash' else 'shop_upi' end, coalesce(delivered_at, updated_at)
--   from public.orders
--  where delivery_type = 'delivery' and status = 'completed' and payment_method = 'cash' and paid_via in ('cash', 'upi')
--    and out_for_delivery_by is not null
--    and coalesce(is_replacement, false) = false and coalesce(is_exchange, false) = false
--    and coalesce(delivered_at, updated_at) >= '2026-12-01'
-- on conflict (order_id) do nothing;
