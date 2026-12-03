-- Mithara — 033: proper order cancellation (reason, refund tracking, kitchen alert)
--
-- Before: "Cancel order" only changed the status. Nothing recorded why, who, or whether a paid customer got
-- their money back, and the Kitchen screen was never told.
--
-- Now:
--  1. order_cancellations: one row per cancelled order: reason, note, who/when, what was paid and the refund
--     (none / pending / paid, with method and reference). Staff pay a pending refund later with
--     pay_cancellation_refund(). Cancelled orders keep their invoice marked Cancelled (unchanged); no credit note.
--  2. cancel_order(): one safe call that cancels, records the reason and the refund choice together.
--     Only the Owner or a Manager can cancel (same as the buttons on the Orders page).
--  3. "Food already made": stock is NOT given back when staff tick it.
--  4. A paid + refunded cancellation cannot be restored (it would double-count the money).
--  5. The Kitchen role can now also SEE orders cancelled in the last 3 hours, so its screen can show
--     "CANCELLED · stop preparing" instead of the ticket silently vanishing.
-- Safe to run more than once. Rollback: supabase/rollbacks/033_rollback_order_cancellation.sql

-- 1. The record ---------------------------------------------------------------------------------
create table if not exists public.order_cancellations (
  order_id            uuid primary key references public.orders (id) on delete cascade,
  order_number        text not null,
  customer_name       text not null,
  reason              text not null
    check (reason in ('customer_changed_mind', 'kitchen_cannot_make', 'out_of_stock', 'payment_problem', 'duplicate_order', 'other')),
  note                text,
  food_made           boolean not null default false,
  cancelled_by        uuid,
  cancelled_by_name   text,
  cancelled_at        timestamptz not null default now(),
  amount_paid_inr     numeric(12, 2) not null default 0,
  refund_status       text not null default 'none'
    check (refund_status in ('none', 'pending', 'paid', 'void')),
  refund_method       text check (refund_method in ('cash', 'upi', 'bank_transfer', 'card')),
  refund_reference    text,
  refund_notes        text,
  refund_paid_at      timestamptz,
  refund_paid_by      uuid,
  refund_paid_by_name text,
  updated_at          timestamptz not null default now()
);
create index if not exists order_cancellations_recent_idx  on public.order_cancellations (cancelled_at desc);
create index if not exists order_cancellations_pending_idx on public.order_cancellations (cancelled_at desc)
  where refund_status = 'pending';

alter table public.order_cancellations enable row level security;
drop policy if exists "Staff read cancellations" on public.order_cancellations;
create policy "Staff read cancellations" on public.order_cancellations for select to authenticated
  using ((select public.has_staff_role('manager', 'counter')));
grant select on public.order_cancellations to authenticated;
-- No direct inserts/updates/deletes: everything goes through the two functions below.

-- 2. Cancel (with reason and refund choice) ---------------------------------------------------------
create or replace function public.cancel_order(
  p_order_id    uuid,
  p_reason      text,
  p_note        text    default null,
  p_food_made   boolean default false,
  p_refund_now  boolean default false,
  p_method      text    default null,
  p_reference   text    default null
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  o       public.orders%rowtype;
  v_paid  boolean;
  v_amt   numeric(12, 2) := 0;
  v_name  text;
  v_state text := 'none';
begin
  if not public.has_staff_role('manager') then
    raise exception 'Only the Owner or a Manager can cancel orders.' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in
     ('customer_changed_mind', 'kitchen_cannot_make', 'out_of_stock', 'payment_problem', 'duplicate_order', 'other') then
    raise exception 'Please choose a reason for cancelling.';
  end if;

  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status = 'cancelled' then raise exception 'This order is already cancelled.'; end if;

  v_paid := o.payment_status = 'paid';
  if v_paid then v_amt := o.total_inr; end if;

  if p_refund_now then
    if not v_paid then raise exception 'Nothing was paid on this order, so there is nothing to refund.'; end if;
    if p_method is null or p_method not in ('cash', 'upi', 'bank_transfer', 'card') then
      raise exception 'Choose how the refund was paid.';
    end if;
    v_state := 'paid';
  elsif v_paid then
    v_state := 'pending';
  end if;

  v_name := public.acting_staff_name();

  -- Tells the stock trigger (010) not to give the food back to stock for this one cancellation.
  if coalesce(p_food_made, false) then
    perform set_config('mithara.skip_stock_return', '1', true);
  end if;

  update public.orders set status = 'cancelled', updated_at = now() where id = p_order_id;

  insert into public.order_cancellations as c (
    order_id, order_number, customer_name, reason, note, food_made, cancelled_by, cancelled_by_name, cancelled_at,
    amount_paid_inr, refund_status, refund_method, refund_reference, refund_paid_at, refund_paid_by, refund_paid_by_name, updated_at
  ) values (
    o.id, o.order_number, o.customer_name, p_reason, nullif(trim(coalesce(p_note, '')), ''), coalesce(p_food_made, false),
    auth.uid(), v_name, now(), v_amt, v_state,
    case when v_state = 'paid' then p_method end,
    case when v_state = 'paid' then nullif(trim(coalesce(p_reference, '')), '') end,
    case when v_state = 'paid' then now() end,
    case when v_state = 'paid' then auth.uid() end,
    case when v_state = 'paid' then v_name end,
    now()
  )
  on conflict (order_id) do update set
    reason = excluded.reason, note = excluded.note, food_made = excluded.food_made,
    cancelled_by = excluded.cancelled_by, cancelled_by_name = excluded.cancelled_by_name, cancelled_at = excluded.cancelled_at,
    amount_paid_inr = excluded.amount_paid_inr, refund_status = excluded.refund_status,
    refund_method = excluded.refund_method, refund_reference = excluded.refund_reference,
    refund_notes = null, refund_paid_at = excluded.refund_paid_at,
    refund_paid_by = excluded.refund_paid_by, refund_paid_by_name = excluded.refund_paid_by_name,
    updated_at = now();

  return jsonb_build_object('order_id', o.id, 'refund_status', v_state, 'amount_paid_inr', v_amt);
end;
$$;
revoke all on function public.cancel_order(uuid, text, text, boolean, boolean, text, text) from public, anon;
grant execute on function public.cancel_order(uuid, text, text, boolean, boolean, text, text) to authenticated;

-- 3. Pay a pending refund later (also records a refund for orders cancelled before this feature existed) ---
create or replace function public.pay_cancellation_refund(
  p_order_id  uuid,
  p_method    text,
  p_reference text default null,
  p_notes     text default null
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  o      public.orders%rowtype;
  c      public.order_cancellations%rowtype;
  v_name text;
begin
  if not public.has_staff_role('manager', 'counter') then
    raise exception 'Only the Owner, a Manager or the Counter can record a refund.' using errcode = '42501';
  end if;
  if p_method is null or p_method not in ('cash', 'upi', 'bank_transfer', 'card') then
    raise exception 'Choose how the refund was paid.';
  end if;

  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status <> 'cancelled' then raise exception 'This order is not cancelled.'; end if;
  if o.payment_status <> 'paid' then raise exception 'Nothing was paid on this order, so there is nothing to refund.'; end if;

  v_name := public.acting_staff_name();

  select * into c from public.order_cancellations where order_id = p_order_id for update;
  if not found then
    insert into public.order_cancellations (
      order_id, order_number, customer_name, reason, note, cancelled_at, amount_paid_inr, refund_status
    ) values (
      o.id, o.order_number, o.customer_name, 'other', 'Cancelled before refunds were tracked', o.updated_at, o.total_inr, 'pending'
    );
  elsif c.refund_status = 'paid' then
    raise exception 'The refund for this order was already recorded.';
  end if;

  update public.order_cancellations set
    refund_status = 'paid', refund_method = p_method,
    refund_reference = nullif(trim(coalesce(p_reference, '')), ''), refund_notes = nullif(trim(coalesce(p_notes, '')), ''),
    refund_paid_at = now(), refund_paid_by = auth.uid(), refund_paid_by_name = v_name, updated_at = now()
  where order_id = p_order_id;

  -- Nudges the order row so other open screens refresh (nothing about the order itself changes).
  update public.orders set updated_at = now() where id = p_order_id;

  return jsonb_build_object('order_id', p_order_id, 'refund_status', 'paid');
end;
$$;
revoke all on function public.pay_cancellation_refund(uuid, text, text, text) from public, anon;
grant execute on function public.pay_cancellation_refund(uuid, text, text, text) to authenticated;

-- 4. Restoring a cancelled order -------------------------------------------------------------------
-- A refund that was already paid cannot be undone by restoring the order (the money has left the till).
-- A refund that was still pending is simply voided.
create or replace function public.trg_order_cancellation_on_restore()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.order_cancellations where order_id = new.id and refund_status = 'paid') then
    raise exception 'The refund for this order was already paid, so it cannot be restored. Create a new order instead.';
  end if;
  update public.order_cancellations
     set refund_status = 'void', updated_at = now()
   where order_id = new.id and refund_status in ('pending', 'none');
  return new;
end;
$$;
drop trigger if exists trg_orders_cancellation_on_restore on public.orders;
create trigger trg_orders_cancellation_on_restore
  before update of status on public.orders
  for each row
  when (old.status = 'cancelled' and new.status is distinct from 'cancelled')
  execute function public.trg_order_cancellation_on_restore();

-- 5. Stock: do not give food back when staff say it was already made ---------------------------------------
create or replace function public.trg_order_stock_on_status()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r      record;
  v_pid  uuid;
begin
  -- Yesterday's orders never touch today's stock.
  if (new.created_at at time zone 'Asia/Kolkata')::date
     <> (now() at time zone 'Asia/Kolkata')::date then
    return new;
  end if;

  if old.status is distinct from 'cancelled' and new.status = 'cancelled' then
    -- "Food already made": the dishes exist but cannot be sold again, so they stay out of stock.
    if coalesce(current_setting('mithara.skip_stock_return', true), '') <> '1' then
      for r in select product_id, name, qty from order_items where order_id = new.id loop
        v_pid := coalesce(r.product_id, public.stock_product_for_name(r.name));
        if v_pid is not null then
          update products
             set stock_remaining = least(daily_stock, coalesce(stock_remaining, daily_stock) + r.qty)
           where id = v_pid and daily_stock is not null;
        end if;
      end loop;
    end if;
  elsif old.status = 'cancelled' and new.status is distinct from 'cancelled' then
    -- Restoring: take the stock out again, unless it was never given back ("food already made"),
    -- otherwise the same dishes would be counted out of stock twice.
    if not exists (select 1 from public.order_cancellations where order_id = new.id and food_made) then
      for r in select product_id, name, qty from order_items where order_id = new.id loop
        v_pid := coalesce(r.product_id, public.stock_product_for_name(r.name));
        if v_pid is not null then
          update products
             set stock_remaining = greatest(0, coalesce(stock_remaining, daily_stock) - r.qty)
           where id = v_pid and daily_stock is not null;
        end if;
      end loop;
    end if;
  end if;
  return new;
end;
$$;

-- 6. Kitchen role can see recently cancelled orders ------------------------------------------------------
drop policy if exists "Staff view orders" on public.orders;
create policy "Staff view orders" on public.orders for select to authenticated
  using (
    (select public.staff_roles()) && array['manager', 'counter']
    or (
      (select public.staff_roles()) @> array['kitchen']
      and (status = 'new' or (status = 'cancelled' and updated_at > now() - interval '3 hours'))
    )
    or (
      (select public.staff_roles()) @> array['delivery']
      and delivery_type = 'delivery'
      and (status = 'new' or (status = 'completed' and updated_at > now() - interval '24 hours'))
    )
  );
