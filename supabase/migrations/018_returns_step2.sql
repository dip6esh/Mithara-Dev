-- ============================================================
-- Mithara — 018: Returns & refunds, step 2
--   Replacement orders · pickups of returned items · refunds paid at the door · delivery-person settle-up
--
-- WHAT THIS ADDS
--   • Replacement orders: a free order (total ₹0, tagged REPLACEMENT) is created for the kitchen and delivery
--     team. It is NOT a sale: no invoice, and it is left out of sales figures.
--   • Pickups: a return case can say "collect the old item from the customer's address". Delivery staff see
--     these jobs and mark them done. (Returned food is never put back in stock.)
--   • Refunds at the door: the delivery person can pay a refund at the customer's door, from the cash they
--     collected, from their own pocket, or from their personal UPI.
--   • Settle-up: refunds paid from a delivery person's pocket / personal UPI are tracked as "the business owes
--     them"; refunds paid from collected cash are tracked as "deduct from the cash they hand in". A Manager,
--     the Counter or the Owner marks them settled whenever you like (no deadlines).
--
-- SAFE TO RUN ON A LIVE DATABASE
--   • Adds columns, one table, functions and one trigger. Existing data is untouched.
--   • Replaces (same name) the invoice function, the "record a return" function and the "cancel a return" function.
--   • Needs migrations 014 and 017 first. Idempotent. Rollback: supabase/rollbacks/018_rollback_returns_step2.sql
--
-- Run in: Supabase Dashboard → SQL Editor → New Query → Run
-- ============================================================

do $$
begin
  if to_regprocedure('public.has_staff_role(text[])') is null then
    raise exception 'Please run migration 014_staff_roles.sql first.';
  end if;
  if to_regclass('public.order_returns') is null then
    raise exception 'Please run migration 017_returns_and_refunds.sql first.';
  end if;
end $$;


-- 1. Orders: mark replacement orders ------------------------------------------------------------
alter table public.orders add column if not exists is_replacement boolean not null default false;
alter table public.orders add column if not exists replacement_of_order_id uuid references public.orders (id) on delete set null;
create index if not exists orders_replacement_of_idx on public.orders (replacement_of_order_id) where replacement_of_order_id is not null;


-- 2. Return cases: what the customer gets, and pickup details -----------------------------------
alter table public.order_returns add column if not exists resolution text not null default 'refund';
alter table public.order_returns add column if not exists pickup_required boolean not null default false;
alter table public.order_returns add column if not exists pickup_status text not null default 'not_needed';
alter table public.order_returns add column if not exists pickup_by uuid;
alter table public.order_returns add column if not exists pickup_by_name text;
alter table public.order_returns add column if not exists pickup_at timestamptz;
alter table public.order_returns add column if not exists refund_at_door boolean not null default false;
alter table public.order_returns add column if not exists replacement_order_id uuid references public.orders (id) on delete set null;
alter table public.order_returns add column if not exists customer_phone text;
alter table public.order_returns add column if not exists pickup_address text;

alter table public.order_returns drop constraint if exists order_returns_resolution_check;
alter table public.order_returns add constraint order_returns_resolution_check check (resolution in ('refund', 'replacement'));
alter table public.order_returns drop constraint if exists order_returns_pickup_status_check;
alter table public.order_returns add constraint order_returns_pickup_status_check check (pickup_status in ('not_needed', 'pending', 'picked_up'));
alter table public.order_returns drop constraint if exists order_returns_status_check;
alter table public.order_returns add constraint order_returns_status_check
  check (status in ('pending_refund', 'pending_replacement', 'completed', 'cancelled'));
-- A refund has an amount; a replacement has none.
alter table public.order_returns drop constraint if exists order_returns_amount_inr_check;
alter table public.order_returns add constraint order_returns_amount_inr_check
  check ((resolution = 'refund' and amount_inr > 0) or (resolution = 'replacement' and amount_inr = 0));

create index if not exists order_returns_pickup_idx on public.order_returns (pickup_status) where pickup_status = 'pending';


-- 3. Refund payouts: who paid and from where; settle-up ------------------------------------------
alter table public.order_refunds add column if not exists paid_from text not null default 'business';
alter table public.order_refunds add column if not exists settled_at timestamptz;
alter table public.order_refunds add column if not exists settlement_id uuid;
alter table public.order_refunds drop constraint if exists order_refunds_paid_from_check;
alter table public.order_refunds add constraint order_refunds_paid_from_check
  check (paid_from in ('business', 'delivery_cash', 'delivery_pocket', 'delivery_upi'));
create index if not exists order_refunds_unsettled_idx on public.order_refunds (paid_by) where settled_at is null and paid_from <> 'business';

create table if not exists public.refund_settlements (
  id                uuid primary key default gen_random_uuid(),
  delivery_user_id  uuid not null,
  delivery_name     text,
  owed_to_delivery  numeric(12, 2) not null default 0,   -- pocket / personal-UPI refunds the business pays back
  cash_to_deduct    numeric(12, 2) not null default 0,   -- refunds paid from collected cash (deduct when they hand in cash)
  refunds_count     int not null default 0,
  note              text,
  settled_by        uuid,
  settled_by_name   text,
  settled_at        timestamptz not null default now()
);
create index if not exists refund_settlements_user_idx on public.refund_settlements (delivery_user_id, settled_at desc);
alter table public.refund_settlements enable row level security;
drop policy if exists "Staff read settlements" on public.refund_settlements;
create policy "Staff read settlements" on public.refund_settlements for select to authenticated
  using ((select public.has_staff_role('manager', 'counter')));
grant select on public.refund_settlements to authenticated;


-- 4. No invoice for free replacement orders ------------------------------------------------------
create or replace function public.create_invoice_for_order(p_order_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  o         record;
  v_id      uuid;
  v_at      timestamptz;
  v_test    boolean;
  v_doc     text;
  v_items   jsonb;
  v_addr    text;
  v_tax     numeric(12,2);
  v_cgst    numeric(12,2) := 0;
  v_sgst    numeric(12,2) := 0;
  v_taxable numeric(12,2);
  v_data    jsonb;
begin
  select * into o from orders where id = p_order_id;
  if not found or o.payment_status <> 'paid' or o.status = 'cancelled' then
    return null;
  end if;

  -- Free replacement orders are not a sale: no invoice (018).
  if o.is_replacement then
    return null;
  end if;

  select id into v_id from invoices where order_id = o.id and status = 'issued';
  if found then
    return v_id;
  end if;

  v_at   := coalesce(o.paid_at, now());
  -- Simulated online payments are test invoices. Cash at handover is always real money.
  v_test := (o.payment_mode = 'demo' and o.payment_method <> 'cash');

  -- Tax follows what was recorded on the order when it was placed (Admin > Settings > Tax).
  v_tax := coalesce(o.tax_inr, 0);
  if v_tax > 0 then
    v_doc  := 'tax_invoice';
    v_cgst := round(v_tax / 2, 2);        -- intra-state supply: GST splits into CGST + SGST
    v_sgst := v_tax - v_cgst;
    v_taxable := case when o.tax_inclusive then o.subtotal_inr - v_tax else o.subtotal_inr end;
  else
    v_doc  := 'bill_of_supply';
    v_tax  := 0;
    v_taxable := o.subtotal_inr;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'name', name, 'variant', variant, 'qty', qty,
           'unit_price', unit_price, 'amount', unit_price * qty) order by created_at, id), '[]'::jsonb)
    into v_items from order_items where order_id = o.id;

  v_addr := case when o.delivery_type = 'pickup' then 'Store pickup'
    else nullif(concat_ws(', ',
      nullif(o.address_snapshot ->> 'flat', ''),     nullif(o.address_snapshot ->> 'building', ''),
      nullif(o.address_snapshot ->> 'street', ''),   nullif(o.address_snapshot ->> 'area', ''),
      nullif(o.address_snapshot ->> 'city', ''),     nullif(o.address_snapshot ->> 'pincode', '')), '')
    end;

  v_data := jsonb_build_object(
    'seller', jsonb_build_object(
      'name',       public.setting_text('invoice_business_name', 'Mithara'),
      'address',    public.setting_text('invoice_address', ''),
      'state',      public.setting_text('invoice_state', ''),
      'state_code', public.setting_text('invoice_state_code', ''),
      'gstin',      public.setting_text('invoice_gstin', ''),
      'fssai',      public.setting_text('invoice_fssai', ''),
      'hsn',        public.setting_text('invoice_hsn', ''),
      'phone',      public.setting_text('whatsapp_display', ''),
      'footer',     public.setting_text('invoice_footer', '')),
    'buyer', jsonb_build_object(
      'name', o.customer_name, 'phone', o.customer_phone, 'email', o.customer_email,
      'address', v_addr, 'delivery_type', o.delivery_type),
    'items',        v_items,
    'subtotal',     o.subtotal_inr,
    'delivery_fee', o.delivery_fee_inr,
    'tax', jsonb_build_object(
      'applied',   v_tax > 0,
      'label',     coalesce(o.tax_label, 'GST'),
      'rate',      o.tax_rate,
      'inclusive', o.tax_inclusive,
      'taxable_value', v_taxable,
      'cgst', v_cgst, 'sgst', v_sgst, 'total', v_tax),
    'total',        o.total_inr,
    'payment', jsonb_build_object(
      'method', o.payment_method, 'paid_via', o.paid_via, 'paid_at', o.paid_at, 'mode', o.payment_mode));

  insert into invoices (
    invoice_number, order_id, order_number, customer_id, customer_name,
    doc_type, is_test, status, total_inr, tax_inr, issued_at, data
  ) values (
    public.next_invoice_number(v_test, v_at), o.id, o.order_number, o.customer_id, o.customer_name,
    v_doc, v_test, 'issued', o.total_inr, v_tax, v_at, v_data
  ) returning id into v_id;

  return v_id;
end;
$$;
revoke all on function public.create_invoice_for_order(uuid) from public, anon, authenticated;


-- 5. Keep the return case in step with its replacement order ---------------------------------------
create or replace function public.order_returns_follow_replacement()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.is_replacement then
    if new.status = 'completed' and old.status is distinct from 'completed' then
      update order_returns set status = 'completed', completed_at = now()
       where replacement_order_id = new.id and status = 'pending_replacement';
    elsif new.status = 'cancelled' and old.status is distinct from 'cancelled' then
      update order_returns set status = 'cancelled', cancelled_at = now(), cancel_note = 'Replacement order was cancelled'
       where replacement_order_id = new.id and status = 'pending_replacement';
    end if;
  end if;
  return null;
end;
$$;
drop trigger if exists trg_orders_return_follow on public.orders;
create trigger trg_orders_return_follow
  after update of status on public.orders
  for each row
  when (old.status is distinct from new.status)
  execute function public.order_returns_follow_replacement();


-- 6. Paying a refund: also record WHO paid and from WHERE ------------------------------------------
drop function if exists public.pay_return_refund(uuid, text, text, text);
create or replace function public.pay_return_refund(
  p_case_id   uuid,
  p_method    text,
  p_reference text,
  p_notes     text,
  p_paid_from text default 'business'
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r      record;
  v_cn   uuid;
  v_cnno text;
begin
  if p_method is null or p_method not in ('cash', 'upi', 'bank_transfer', 'card') then
    raise exception 'Please choose how the refund was paid.' using errcode = 'P0001';
  end if;
  if p_paid_from is null or p_paid_from not in ('business', 'delivery_cash', 'delivery_pocket', 'delivery_upi') then
    raise exception 'Unknown payment source.' using errcode = 'P0001';
  end if;
  -- A UPI / bank refund sent from the business account needs its reference. A delivery person paying at the door may not have one.
  if p_paid_from = 'business' and p_method in ('upi', 'bank_transfer') and coalesce(btrim(p_reference), '') = '' then
    raise exception 'Please enter the UPI / bank reference number for this refund.' using errcode = 'P0001';
  end if;

  select * into r from order_returns where id = p_case_id for update;
  if not found then
    raise exception 'That return case was not found.' using errcode = 'P0001';
  end if;
  if r.resolution <> 'refund' then
    raise exception 'This case is a replacement: there is no refund to pay.' using errcode = 'P0001';
  end if;
  if r.status <> 'pending_refund' then
    raise exception 'This refund is already %.', case r.status when 'completed' then 'paid' else 'cancelled' end
      using errcode = 'P0001';
  end if;

  insert into order_refunds (return_id, amount_inr, method, reference, paid_by, paid_by_name, notes, paid_from)
  values (r.id, r.amount_inr, p_method, nullif(btrim(p_reference), ''), auth.uid(), public.acting_staff_name(),
          nullif(btrim(p_notes), ''), p_paid_from);

  update order_returns set status = 'completed', completed_at = now() where id = r.id;

  v_cn := public.issue_credit_note(r.id);
  select credit_note_number into v_cnno from credit_notes where id = v_cn;

  return jsonb_build_object('case_id', r.id, 'case_number', r.case_number, 'status', 'completed',
                            'credit_note_id', v_cn, 'credit_note_number', v_cnno, 'amount', r.amount_inr);
end;
$$;
revoke all on function public.pay_return_refund(uuid, text, text, text, text) from public, anon, authenticated;


-- 7. Record a return: refund OR replacement, with optional pickup / refund at the door ---------------
drop function if exists public.create_return_case(uuid, text, text, jsonb, numeric, text, text);
create or replace function public.create_return_case(
  p_order_id          uuid,
  p_reason            text,
  p_notes             text,
  p_items             jsonb,            -- [{ "order_item_id": "...", "qty": 1 }, ...]  (the items that came back)
  p_amount            numeric default null,
  p_refund_method     text    default null,
  p_refund_reference  text    default null,
  p_resolution        text    default 'refund',       -- 'refund' | 'replacement'
  p_pickup            boolean default false,          -- collect the old item from the customer (delivery orders)
  p_refund_at_door    boolean default false,          -- the delivery person pays the refund when they collect
  p_replacement_items jsonb   default null            -- [{ "name": "...", "variant": "...", "qty": 1 }]; empty = same items
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  o          record;
  it         record;
  e          jsonb;
  a          jsonb;
  v_res      text := coalesce(nullif(btrim(p_resolution), ''), 'refund');
  v_pickup   boolean := false;
  v_door     boolean := false;
  v_qty      int;
  v_done     int;
  v_sum      numeric(12, 2) := 0;
  v_factor   numeric := 1;
  v_amount   numeric(12, 2) := 0;
  v_left     numeric(12, 2);
  v_case     uuid;
  v_no       text;
  v_lines    jsonb := '[]'::jsonb;
  v_rep      jsonb;
  v_rep_id   uuid;
  v_rep_no   text;
  v_addr     text;
  v_paid     jsonb;
begin
  if not public.has_staff_role('manager', 'counter') then
    raise exception 'Only the owner, a manager or the counter can record a refund or replacement.' using errcode = '42501';
  end if;
  if v_res not in ('refund', 'replacement') then
    raise exception 'Please choose refund or replacement.' using errcode = 'P0001';
  end if;
  if p_reason is null or p_reason not in ('wrong_item', 'damaged', 'quality', 'stale', 'contaminated', 'missing_item') then
    raise exception 'Please choose a reason.' using errcode = 'P0001';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Please choose at least one item.' using errcode = 'P0001';
  end if;

  select * into o from orders where id = p_order_id for update;
  if not found then
    raise exception 'That order was not found.' using errcode = 'P0001';
  end if;
  if o.status <> 'completed' or o.payment_status <> 'paid' or o.is_replacement then
    raise exception 'Only orders that are paid and handed over can be refunded or replaced.' using errcode = 'P0001';
  end if;

  v_pickup := coalesce(p_pickup, false) and o.delivery_type = 'delivery';
  if v_res = 'replacement' then
    if p_refund_method is not null and btrim(p_refund_method) <> '' then
      raise exception 'A replacement does not involve a refund.' using errcode = 'P0001';
    end if;
  else
    v_door := coalesce(p_refund_at_door, false) and v_pickup;
    if v_door and p_refund_method is not null and btrim(p_refund_method) <> '' then
      raise exception 'Choose either to pay the refund now or at the door, not both.' using errcode = 'P0001';
    end if;
  end if;

  -- Validate each returned item and collect its line.
  for e in select * from jsonb_array_elements(p_items) loop
    v_qty := coalesce((e ->> 'qty')::int, 0);
    select * into it from order_items where id = (e ->> 'order_item_id')::uuid and order_id = o.id;
    if not found then
      raise exception 'One of the items does not belong to this order.' using errcode = 'P0001';
    end if;
    if v_qty < 1 then
      raise exception 'Quantity must be at least 1.' using errcode = 'P0001';
    end if;
    select coalesce(sum(ri.qty), 0) into v_done
      from order_return_items ri join order_returns rr on rr.id = ri.return_id
     where ri.order_item_id = it.id and rr.status <> 'cancelled';
    if v_qty > it.qty - v_done then
      raise exception '"%" can be refunded or replaced at most % more time(s) (already handled: % of %).',
        it.name, greatest(it.qty - v_done, 0), v_done, it.qty using errcode = 'P0001';
    end if;
    v_sum := v_sum + it.unit_price * v_qty;
    v_lines := v_lines || jsonb_build_object(
      'order_item_id', it.id, 'name', it.name, 'variant', it.variant, 'qty', v_qty,
      'unit_price', it.unit_price, 'amount', it.unit_price * v_qty);
  end loop;

  if v_res = 'refund' then
    if not (o.tax_inclusive or coalesce(o.tax_inr, 0) = 0) then
      v_factor := 1 + coalesce(o.tax_rate, 0) / 100;
    end if;
    v_amount := round(coalesce(p_amount, v_sum * v_factor), 2);
    if v_amount <= 0 then
      raise exception 'The refund amount must be more than zero.' using errcode = 'P0001';
    end if;
    select o.total_inr - coalesce(sum(amount_inr), 0) into v_left
      from order_returns where order_id = o.id and status <> 'cancelled';
    if v_amount > v_left then
      raise exception 'The refund (₹%) is more than what is left to refund on this order (₹%).', v_amount, v_left
        using errcode = 'P0001';
    end if;
  end if;

  a := o.address_snapshot;
  v_addr := nullif(btrim(concat_ws(', ', nullif(a ->> 'flat', ''), nullif(a ->> 'building', ''), nullif(a ->> 'street', ''),
                                    nullif(a ->> 'area', ''), nullif(a ->> 'city', ''), nullif(a ->> 'pincode', ''))), '');

  v_no := 'RET-' || lpad(nextval('public.return_case_seq')::text, 4, '0');
  insert into order_returns (
    case_number, order_id, order_number, customer_name, reason, notes, amount_inr, status, resolution,
    pickup_required, pickup_status, refund_at_door, customer_phone, pickup_address, created_by, created_by_name
  ) values (
    v_no, o.id, o.order_number, o.customer_name, p_reason, nullif(btrim(p_notes), ''), v_amount,
    case when v_res = 'replacement' then 'pending_replacement' else 'pending_refund' end, v_res,
    v_pickup, case when v_pickup then 'pending' else 'not_needed' end, v_door, o.customer_phone, v_addr,
    auth.uid(), public.acting_staff_name()
  ) returning id into v_case;

  insert into order_return_items (return_id, order_item_id, name, variant, qty, unit_price, amount_inr)
  select v_case, (l ->> 'order_item_id')::uuid, l ->> 'name', nullif(l ->> 'variant', ''), (l ->> 'qty')::int,
         (l ->> 'unit_price')::numeric, (l ->> 'amount')::numeric
    from jsonb_array_elements(v_lines) l;

  if v_res = 'replacement' then
    -- What to make again: the staff member's list, or the same items that came back.
    v_rep := p_replacement_items;
    if v_rep is null or jsonb_typeof(v_rep) <> 'array' or jsonb_array_length(v_rep) = 0 then
      select coalesce(jsonb_agg(jsonb_build_object('name', l ->> 'name', 'variant', l ->> 'variant', 'qty', (l ->> 'qty')::int)), '[]'::jsonb)
        into v_rep from jsonb_array_elements(v_lines) l;
    end if;

    insert into orders (
      customer_id, customer_name, customer_phone, customer_email, status, payment_status, payment_method,
      delivery_type, address_snapshot, notes, subtotal_inr, delivery_fee_inr, total_inr, paid_at,
      is_replacement, replacement_of_order_id
    ) values (
      o.customer_id, o.customer_name, o.customer_phone, o.customer_email, 'new', 'paid', 'cash',
      o.delivery_type, o.address_snapshot, 'REPLACEMENT for ' || o.order_number || ' (' || v_no || ')', 0, 0, 0, now(),
      true, o.id
    ) returning id, order_number into v_rep_id, v_rep_no;

    for e in select * from jsonb_array_elements(v_rep) loop
      if coalesce(btrim(e ->> 'name'), '') = '' then
        raise exception 'Please enter the name of each replacement item.' using errcode = 'P0001';
      end if;
      v_qty := coalesce((e ->> 'qty')::int, 0);
      if v_qty < 1 or v_qty > 50 then
        raise exception 'Replacement quantity must be between 1 and 50.' using errcode = 'P0001';
      end if;
      insert into order_items (order_id, name, variant, unit_price, qty, note)
      values (v_rep_id, btrim(e ->> 'name'), nullif(btrim(e ->> 'variant'), ''), 0, v_qty, 'Replacement');
    end loop;

    update order_returns set replacement_order_id = v_rep_id where id = v_case;
    return jsonb_build_object('case_id', v_case, 'case_number', v_no, 'status', 'pending_replacement', 'resolution', 'replacement',
                              'replacement_order_number', v_rep_no, 'pickup_required', v_pickup, 'amount', 0);
  end if;

  if p_refund_method is not null and btrim(p_refund_method) <> '' then
    v_paid := public.pay_return_refund(v_case, p_refund_method, p_refund_reference, null, 'business');
    return v_paid || jsonb_build_object('resolution', 'refund');
  end if;

  return jsonb_build_object('case_id', v_case, 'case_number', v_no, 'status', 'pending_refund', 'resolution', 'refund',
                            'pickup_required', v_pickup, 'refund_at_door', v_door, 'amount', v_amount);
end;
$$;
revoke all on function public.create_return_case(uuid, text, text, jsonb, numeric, text, text, text, boolean, boolean, jsonb) from public, anon;
grant execute on function public.create_return_case(uuid, text, text, jsonb, numeric, text, text, text, boolean, boolean, jsonb) to authenticated;


-- 8. Cancel a return that is not finished yet -----------------------------------------------------
create or replace function public.cancel_return_case(p_case_id uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  if not public.has_staff_role('manager', 'counter') then
    raise exception 'Only the owner, a manager or the counter can do this.' using errcode = '42501';
  end if;
  select * into r from order_returns where id = p_case_id for update;
  if not found then
    raise exception 'That return case was not found.' using errcode = 'P0001';
  end if;
  if r.status not in ('pending_refund', 'pending_replacement') then
    raise exception 'Only a refund or replacement that is not finished yet can be cancelled.' using errcode = 'P0001';
  end if;

  if r.status = 'pending_replacement' and r.replacement_order_id is not null then
    -- The replacement order is already with the kitchen: cancelling it needs a manager (same rule as any order).
    if not public.has_staff_role('manager') then
      raise exception 'Only a manager can cancel a replacement that has already been sent to the kitchen.' using errcode = '42501';
    end if;
    update orders set status = 'cancelled' where id = r.replacement_order_id and status = 'new';
  end if;

  update order_returns
     set status = 'cancelled', cancelled_at = now(), cancel_note = nullif(btrim(p_note), ''),
         pickup_status = case when pickup_status = 'pending' then 'not_needed' else pickup_status end
   where id = r.id;
end;
$$;
grant execute on function public.cancel_return_case(uuid, text) to authenticated;


-- 9. Delivery staff: pickup jobs, doing a pickup (with an optional refund at the door) -------------
create or replace function public.delivery_pickup_tasks()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_staff_role('delivery', 'manager') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    -- Jobs to show on their own: refunds waiting for a pickup, and replacements already delivered whose old item was not collected.
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'case_id', r.id, 'case_number', r.case_number, 'order_number', r.order_number,
        'customer_name', r.customer_name, 'customer_phone', r.customer_phone, 'address', r.pickup_address,
        'reason', r.reason, 'notes', r.notes, 'resolution', r.resolution, 'amount', r.amount_inr,
        'refund_at_door', r.refund_at_door, 'created_at', r.created_at,
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'variant', i.variant, 'qty', i.qty) order by i.name), '[]'::jsonb)
                    from order_return_items i where i.return_id = r.id)
      ) order by r.created_at)
        from order_returns r
       where r.pickup_status = 'pending'
         and ((r.resolution = 'refund' and r.status = 'pending_refund')
           or (r.resolution = 'replacement' and r.status = 'completed'))
    ), '[]'::jsonb),
    -- Replacements still on their way: the old item is collected when the replacement is handed over.
    'replacement_pickups', coalesce((
      select jsonb_agg(jsonb_build_object(
        'case_id', r.id, 'order_id', r.replacement_order_id, 'case_number', r.case_number,
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'variant', i.variant, 'qty', i.qty) order by i.name), '[]'::jsonb)
                    from order_return_items i where i.return_id = r.id)
      ))
        from order_returns r
       where r.pickup_status = 'pending' and r.resolution = 'replacement' and r.status = 'pending_replacement'
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.delivery_complete_pickup(
  p_case_id    uuid,
  p_refund_from text default null,   -- 'delivery_cash' | 'delivery_pocket' | 'delivery_upi' to pay the refund at the door
  p_reference  text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r      record;
  v_paid jsonb := null;
begin
  if not public.has_staff_role('delivery', 'manager') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select * into r from order_returns where id = p_case_id for update;
  if not found then
    raise exception 'That return case was not found.' using errcode = 'P0001';
  end if;
  if r.pickup_status <> 'pending' or r.status = 'cancelled' then
    raise exception 'This pickup is not waiting any more.' using errcode = 'P0001';
  end if;

  update order_returns
     set pickup_status = 'picked_up', pickup_by = auth.uid(), pickup_by_name = public.acting_staff_name(), pickup_at = now()
   where id = r.id;

  if p_refund_from is not null and btrim(p_refund_from) <> '' then
    if r.resolution <> 'refund' or r.status <> 'pending_refund' then
      raise exception 'There is no refund to pay for this pickup.' using errcode = 'P0001';
    end if;
    if p_refund_from not in ('delivery_cash', 'delivery_pocket', 'delivery_upi') then
      raise exception 'Please choose how you paid the refund.' using errcode = 'P0001';
    end if;
    v_paid := public.pay_return_refund(
      r.id, case when p_refund_from = 'delivery_upi' then 'upi' else 'cash' end,
      p_reference, 'Paid at the door', p_refund_from);
  end if;

  return jsonb_build_object('case_id', r.id, 'picked_up', true, 'refund', v_paid);
end;
$$;


-- 10. Settle-up with delivery staff ----------------------------------------------------------------
-- What the signed-in person is still owed / should deduct from the cash they hand in.
create or replace function public.my_refund_balance()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_staff_role('delivery', 'manager') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_build_object(
      'owed',           coalesce(sum(case when f.paid_from in ('delivery_pocket', 'delivery_upi') then f.amount_inr else 0 end), 0),
      'cash_to_deduct', coalesce(sum(case when f.paid_from = 'delivery_cash' then f.amount_inr else 0 end), 0),
      'count',          count(*))
      from order_refunds f
     where f.paid_by = auth.uid() and f.paid_from <> 'business' and f.settled_at is null
  ), jsonb_build_object('owed', 0, 'cash_to_deduct', 0, 'count', 0));
end;
$$;

-- Everyone's open balances (for the Owner, Manager and Counter).
create or replace function public.delivery_refund_balances()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_staff_role('manager', 'counter') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(x order by x ->> 'name') from (
      select jsonb_build_object(
        'user_id', f.paid_by,
        'name', max(f.paid_by_name),
        'owed',           sum(case when f.paid_from in ('delivery_pocket', 'delivery_upi') then f.amount_inr else 0 end),
        'cash_to_deduct', sum(case when f.paid_from = 'delivery_cash' then f.amount_inr else 0 end),
        'count', count(*),
        'since', min(f.paid_at)) as x
        from order_refunds f
       where f.paid_from <> 'business' and f.settled_at is null and f.paid_by is not null
       group by f.paid_by
    ) s
  ), '[]'::jsonb);
end;
$$;

-- Mark everything open for one delivery person as settled (with a note).
create or replace function public.settle_delivery_refunds(p_user_id uuid, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_sid   uuid;
  v_owed  numeric(12, 2);
  v_cash  numeric(12, 2);
  v_count int;
  v_name  text;
begin
  if not public.has_staff_role('manager', 'counter') then
    raise exception 'Only the owner, a manager or the counter can settle refunds.' using errcode = '42501';
  end if;

  select coalesce(sum(case when paid_from in ('delivery_pocket', 'delivery_upi') then amount_inr else 0 end), 0),
         coalesce(sum(case when paid_from = 'delivery_cash' then amount_inr else 0 end), 0),
         count(*), max(paid_by_name)
    into v_owed, v_cash, v_count, v_name
    from order_refunds
   where paid_by = p_user_id and paid_from <> 'business' and settled_at is null;

  if v_count = 0 then
    raise exception 'There is nothing to settle for this person.' using errcode = 'P0001';
  end if;

  insert into refund_settlements (delivery_user_id, delivery_name, owed_to_delivery, cash_to_deduct, refunds_count, note, settled_by, settled_by_name)
  values (p_user_id, v_name, v_owed, v_cash, v_count, nullif(btrim(p_note), ''), auth.uid(), public.acting_staff_name())
  returning id into v_sid;

  update order_refunds set settled_at = now(), settlement_id = v_sid
   where paid_by = p_user_id and paid_from <> 'business' and settled_at is null;

  return jsonb_build_object('settlement_id', v_sid, 'owed', v_owed, 'cash_to_deduct', v_cash, 'count', v_count);
end;
$$;

revoke all on function public.delivery_pickup_tasks()                          from public, anon;
revoke all on function public.delivery_complete_pickup(uuid, text, text)       from public, anon;
revoke all on function public.my_refund_balance()                              from public, anon;
revoke all on function public.delivery_refund_balances()                       from public, anon;
revoke all on function public.settle_delivery_refunds(uuid, text)              from public, anon;
grant execute on function public.delivery_pickup_tasks()                       to authenticated;
grant execute on function public.delivery_complete_pickup(uuid, text, text)    to authenticated;
grant execute on function public.my_refund_balance()                           to authenticated;
grant execute on function public.delivery_refund_balances()                    to authenticated;
grant execute on function public.settle_delivery_refunds(uuid, text)           to authenticated;
