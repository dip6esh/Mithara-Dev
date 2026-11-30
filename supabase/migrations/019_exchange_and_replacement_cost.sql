-- ============================================================
-- Mithara — 019: Exchanges, and cost tracking for free replacements
--
-- EXCHANGE (the customer takes a DIFFERENT item instead of the one that came back)
--   • The returned item is credited with a credit note; a normal order + invoice is made for the new item
--     at its real price (tax worked out exactly like any other order).
--   • The price difference is ALWAYS settled: if the new item costs more the customer pays the difference;
--     if it costs less the shop refunds the difference. It is recorded (who, how, reference).
--   • The credit note is issued when the exchange is completed (new item handed over). Cancel the exchange
--     before that and nothing is credited.
--   • Item sales and revenue then reflect what the customer actually kept.
--
-- FREE REPLACEMENTS (same item, no charge) now record their COST (the selling price of what was made again),
--   so you can see what complaints cost you. A replacement is always the same item(s); a different item
--   is an exchange.
--
-- SAFE TO RUN ON A LIVE DATABASE
--   • Adds columns and functions; replaces the functions listed in the rollback file. Idempotent.
--   • Needs 014, 017 and 018 first. Rollback: supabase/rollbacks/019_rollback_exchange.sql
--
-- Run in: Supabase Dashboard → SQL Editor → New Query → Run
-- ============================================================

do $$
begin
  if to_regclass('public.order_returns') is null or to_regprocedure('public.delivery_pickup_tasks()') is null then
    raise exception 'Please run migrations 014, 017 and 018 first.';
  end if;
end $$;


-- 1. Columns -----------------------------------------------------------------------------------------
alter table public.orders add column if not exists is_exchange boolean not null default false;
alter table public.orders add column if not exists exchange_of_order_id uuid references public.orders (id) on delete set null;

alter table public.order_returns add column if not exists cost_inr numeric(12, 2) not null default 0;
alter table public.order_returns add column if not exists exchange_order_id uuid references public.orders (id) on delete set null;
alter table public.order_returns add column if not exists exchange_difference numeric(12, 2);   -- new minus credit: > 0 customer pays, < 0 shop pays back
alter table public.order_returns add column if not exists exchange_method text;
alter table public.order_returns add column if not exists exchange_reference text;
alter table public.order_returns add column if not exists exchange_settled_by uuid;
alter table public.order_returns add column if not exists exchange_settled_by_name text;
alter table public.order_returns add column if not exists exchange_settled_at timestamptz;

alter table public.order_returns drop constraint if exists order_returns_resolution_check;
alter table public.order_returns add constraint order_returns_resolution_check check (resolution in ('refund', 'replacement', 'exchange'));
alter table public.order_returns drop constraint if exists order_returns_status_check;
alter table public.order_returns add constraint order_returns_status_check
  check (status in ('pending_refund', 'pending_replacement', 'pending_exchange', 'completed', 'cancelled'));
alter table public.order_returns drop constraint if exists order_returns_amount_inr_check;
alter table public.order_returns add constraint order_returns_amount_inr_check
  check ((resolution in ('refund', 'exchange') and amount_inr > 0) or (resolution = 'replacement' and amount_inr = 0));

-- Existing replacements: cost = selling price of the items that were made again.
update public.order_returns r
   set cost_inr = coalesce((select sum(i.amount_inr) from public.order_return_items i where i.return_id = r.id), 0)
 where r.resolution = 'replacement' and r.cost_inr = 0;


-- 2. Credit note: knows about exchanges -----------------------------------------------------------------
create or replace function public.issue_credit_note(p_return_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  r        record;
  o        record;
  inv      record;
  rf       record;
  v_id     uuid;
  v_test   boolean;
  v_tax_t  numeric(12, 2);
  v_tot_t  numeric(12, 2);
  v_tax    numeric(12, 2) := 0;
  v_cgst   numeric(12, 2) := 0;
  v_sgst   numeric(12, 2) := 0;
  v_items  jsonb;
  v_data   jsonb;
  ex       record;
  v_exinv  text;
begin
  select * into r from order_returns where id = p_return_id;
  if not found then return null; end if;
  select id into v_id from credit_notes where return_id = r.id;
  if found then return v_id; end if;

  select * into o  from orders where id = r.order_id;
  select * into inv from invoices where order_id = r.order_id order by (status = 'issued') desc, issued_at desc limit 1;
  select * into rf  from order_refunds where return_id = r.id order by paid_at desc limit 1;
  -- Always read (empty for non-exchanges) so the record is assigned.
  select * into ex from orders where id = r.exchange_order_id;
  select invoice_number into v_exinv from invoices where order_id = r.exchange_order_id and status = 'issued' order by issued_at desc limit 1;

  v_test  := coalesce(inv.is_test, (o.payment_mode = 'demo' and o.payment_method <> 'cash'), false);
  v_tax_t := coalesce(inv.tax_inr, o.tax_inr, 0);
  v_tot_t := coalesce(inv.total_inr, o.total_inr, 0);

  -- Tax share of this refund, in proportion to the original invoice.
  if v_tax_t > 0 and v_tot_t > 0 then
    v_tax  := round(v_tax_t * r.amount_inr / v_tot_t, 2);
    v_cgst := round(v_tax / 2, 2);
    v_sgst := v_tax - v_cgst;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'name', name, 'variant', variant, 'qty', qty, 'unit_price', unit_price, 'amount', amount_inr
         ) order by name), '[]'::jsonb)
    into v_items from order_return_items where return_id = r.id;

  v_data := jsonb_build_object(
    'case_number', r.case_number,
    'reason',      r.reason,
    'notes',       r.notes,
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
    'buyer', jsonb_build_object('name', o.customer_name, 'phone', o.customer_phone, 'email', o.customer_email),
    'original_invoice', jsonb_build_object(
      'number', inv.invoice_number, 'date', inv.issued_at, 'doc_type', inv.doc_type, 'total', coalesce(inv.total_inr, o.total_inr)),
    'items',  v_items,
    'amount', r.amount_inr,
    'tax', jsonb_build_object(
      'applied', v_tax > 0, 'label', coalesce(o.tax_label, 'GST'), 'rate', o.tax_rate, 'inclusive', o.tax_inclusive,
      'taxable_value', r.amount_inr - v_tax, 'cgst', v_cgst, 'sgst', v_sgst, 'total', v_tax),
    'refund', jsonb_build_object('method', rf.method, 'reference', rf.reference, 'paid_at', rf.paid_at),
    -- Exchange: this credit is adjusted against the new order instead of being paid out.
    'exchange', case when r.resolution = 'exchange' then jsonb_build_object(
        'new_order_number', ex.order_number, 'new_invoice_number', v_exinv, 'new_total', ex.total_inr,
        'difference', r.exchange_difference, 'method', r.exchange_method, 'reference', r.exchange_reference)
      else null end);

  insert into credit_notes (
    credit_note_number, return_id, invoice_id, invoice_number, order_id, order_number,
    customer_id, customer_name, is_test, total_inr, tax_inr, issued_at, data
  ) values (
    public.next_credit_note_number(v_test, now()), r.id, inv.id, inv.invoice_number, o.id, o.order_number,
    o.customer_id, o.customer_name, v_test, r.amount_inr, v_tax, now(), v_data
  ) returning id into v_id;

  return v_id;
end;
$$;
revoke all on function public.issue_credit_note(uuid) from public, anon, authenticated;


-- 3. Keep the case in step when an exchange order is cancelled -----------------------------------------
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
  elsif new.is_exchange then
    -- A finished exchange is completed by complete_exchange (it also records the money); only cancellation is followed here.
    if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
      update order_returns set status = 'cancelled', cancelled_at = now(), cancel_note = 'Exchange order was cancelled'
       where exchange_order_id = new.id and status = 'pending_exchange';
    end if;
  end if;
  return null;
end;
$$;


-- 4. Record a return: refund, replacement (same item, free) or exchange (different item) -------------------
drop function if exists public.create_return_case(uuid, text, text, jsonb, numeric, text, text, text, boolean, boolean, jsonb);
create or replace function public.create_return_case(
  p_order_id         uuid,
  p_reason           text,
  p_notes            text,
  p_items            jsonb,            -- [{ "order_item_id": "...", "qty": 1 }, ...]  the items that came back
  p_amount           numeric default null,
  p_refund_method    text    default null,
  p_refund_reference text    default null,
  p_resolution       text    default 'refund',      -- 'refund' | 'replacement' | 'exchange'
  p_pickup           boolean default false,         -- collect the old item from the customer (delivery orders)
  p_refund_at_door   boolean default false,         -- refunds: the delivery person pays when they collect
  p_exchange_items   jsonb   default null           -- exchange: [{ "name", "variant", "qty", "unit_price" }]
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
  v_addr     text;
  v_paid     jsonb;
  v_new_id   uuid;
  v_new_no   text;
  v_price    int;
  v_new_sub  int := 0;
  v_tax_on   boolean;
  v_tax_rate numeric;
  v_tax_lbl  text;
  v_tax_incl boolean;
  v_tax      int := 0;
  v_new_tot  int;
  v_diff     numeric(12, 2);
begin
  if not public.has_staff_role('manager', 'counter') then
    raise exception 'Only the owner, a manager or the counter can record a refund, replacement or exchange.' using errcode = '42501';
  end if;
  if v_res not in ('refund', 'replacement', 'exchange') then
    raise exception 'Please choose refund, replacement or exchange.' using errcode = 'P0001';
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
  if o.status <> 'completed' or o.payment_status <> 'paid' or o.is_replacement or o.is_exchange then
    raise exception 'Only orders that are paid and handed over can be refunded, replaced or exchanged.' using errcode = 'P0001';
  end if;

  v_pickup := coalesce(p_pickup, false) and o.delivery_type = 'delivery';
  if v_res <> 'refund' and p_refund_method is not null and btrim(p_refund_method) <> '' then
    raise exception 'Only a refund is paid out when it is recorded.' using errcode = 'P0001';
  end if;
  if v_res = 'refund' then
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
      raise exception '"%" can be refunded, replaced or exchanged at most % more time(s) (already handled: % of %).',
        it.name, greatest(it.qty - v_done, 0), v_done, it.qty using errcode = 'P0001';
    end if;
    v_sum := v_sum + it.unit_price * v_qty;
    v_lines := v_lines || jsonb_build_object(
      'order_item_id', it.id, 'name', it.name, 'variant', it.variant, 'qty', v_qty,
      'unit_price', it.unit_price, 'amount', it.unit_price * v_qty);
  end loop;

  -- Money: refunds and exchanges credit the value of what came back (plus tax when tax was added on top).
  if v_res in ('refund', 'exchange') then
    if not (o.tax_inclusive or coalesce(o.tax_inr, 0) = 0) then
      v_factor := 1 + coalesce(o.tax_rate, 0) / 100;
    end if;
    v_amount := round(coalesce(p_amount, v_sum * v_factor), case when v_res = 'exchange' then 0 else 2 end);
    if v_amount <= 0 then
      raise exception 'The amount must be more than zero.' using errcode = 'P0001';
    end if;
    select o.total_inr - coalesce(sum(amount_inr), 0) into v_left
      from order_returns where order_id = o.id and status <> 'cancelled';
    if v_amount > v_left then
      raise exception 'The amount (₹%) is more than what is left to refund or credit on this order (₹%).', v_amount, v_left
        using errcode = 'P0001';
    end if;
  end if;

  a := o.address_snapshot;
  v_addr := nullif(btrim(concat_ws(', ', nullif(a ->> 'flat', ''), nullif(a ->> 'building', ''), nullif(a ->> 'street', ''),
                                    nullif(a ->> 'area', ''), nullif(a ->> 'city', ''), nullif(a ->> 'pincode', ''))), '');

  v_no := 'RET-' || lpad(nextval('public.return_case_seq')::text, 4, '0');
  insert into order_returns (
    case_number, order_id, order_number, customer_name, reason, notes, amount_inr, status, resolution,
    pickup_required, pickup_status, refund_at_door, customer_phone, pickup_address, cost_inr, created_by, created_by_name
  ) values (
    v_no, o.id, o.order_number, o.customer_name, p_reason, nullif(btrim(p_notes), ''), v_amount,
    case v_res when 'replacement' then 'pending_replacement' when 'exchange' then 'pending_exchange' else 'pending_refund' end, v_res,
    v_pickup, case when v_pickup then 'pending' else 'not_needed' end, v_door, o.customer_phone, v_addr,
    case when v_res = 'replacement' then v_sum else 0 end,       -- what a free replacement costs (selling price, before tax)
    auth.uid(), public.acting_staff_name()
  ) returning id into v_case;

  insert into order_return_items (return_id, order_item_id, name, variant, qty, unit_price, amount_inr)
  select v_case, (l ->> 'order_item_id')::uuid, l ->> 'name', nullif(l ->> 'variant', ''), (l ->> 'qty')::int,
         (l ->> 'unit_price')::numeric, (l ->> 'amount')::numeric
    from jsonb_array_elements(v_lines) l;

  -- REPLACEMENT: the same items again, free.
  if v_res = 'replacement' then
    insert into orders (
      customer_id, customer_name, customer_phone, customer_email, status, payment_status, payment_method,
      delivery_type, address_snapshot, notes, subtotal_inr, delivery_fee_inr, total_inr, paid_at,
      is_replacement, replacement_of_order_id
    ) values (
      o.customer_id, o.customer_name, o.customer_phone, o.customer_email, 'new', 'paid', 'cash',
      o.delivery_type, o.address_snapshot, 'REPLACEMENT for ' || o.order_number || ' (' || v_no || ')', 0, 0, 0, now(),
      true, o.id
    ) returning id, order_number into v_new_id, v_new_no;

    insert into order_items (order_id, name, variant, unit_price, qty, note)
    select v_new_id, l ->> 'name', nullif(l ->> 'variant', ''), 0, (l ->> 'qty')::int, 'Replacement'
      from jsonb_array_elements(v_lines) l;

    update order_returns set replacement_order_id = v_new_id where id = v_case;
    return jsonb_build_object('case_id', v_case, 'case_number', v_no, 'status', 'pending_replacement', 'resolution', 'replacement',
                              'replacement_order_number', v_new_no, 'pickup_required', v_pickup, 'amount', 0, 'cost', v_sum);
  end if;

  -- EXCHANGE: a different item at its real price; the difference is always settled.
  if v_res = 'exchange' then
    if p_exchange_items is null or jsonb_typeof(p_exchange_items) <> 'array' or jsonb_array_length(p_exchange_items) = 0 then
      raise exception 'Choose the item(s) the customer is taking instead.' using errcode = 'P0001';
    end if;
    for e in select * from jsonb_array_elements(p_exchange_items) loop
      if coalesce(btrim(e ->> 'name'), '') = '' then
        raise exception 'Please choose each new item.' using errcode = 'P0001';
      end if;
      v_qty := coalesce((e ->> 'qty')::int, 0);
      if v_qty < 1 or v_qty > 50 then
        raise exception 'New item quantity must be between 1 and 50.' using errcode = 'P0001';
      end if;
      v_price := round(coalesce((e ->> 'unit_price')::numeric, -1))::int;
      if v_price < 0 then
        raise exception 'Each new item needs a price.' using errcode = 'P0001';
      end if;
      v_new_sub := v_new_sub + v_price * v_qty;
    end loop;

    -- Tax on the new items: same rules as any order (settings), delivery fee none.
    v_tax_on   := public.setting_bool('tax_enabled', false);
    v_tax_rate := greatest(0, least(100, public.setting_num('tax_rate_percent', 0)));
    v_tax_lbl  := coalesce(nullif(public.setting_text('tax_label', 'GST'), ''), 'GST');
    v_tax_incl := public.setting_bool('tax_inclusive', false);
    if v_tax_on and v_tax_rate > 0 and v_new_sub > 0 then
      if v_tax_incl then
        v_tax := round(v_new_sub - (v_new_sub / (1 + v_tax_rate / 100)))::int;
      else
        v_tax := round(v_new_sub * v_tax_rate / 100)::int;
      end if;
    end if;
    v_new_tot := v_new_sub + case when v_tax_incl then 0 else v_tax end;
    v_diff := v_new_tot - v_amount;

    insert into orders (
      customer_id, customer_name, customer_phone, customer_email, status, payment_status, payment_method,
      delivery_type, address_snapshot, notes, subtotal_inr, delivery_fee_inr, tax_inr, tax_rate, tax_label, tax_inclusive,
      total_inr, paid_at, is_exchange, exchange_of_order_id
    ) values (
      o.customer_id, o.customer_name, o.customer_phone, o.customer_email, 'new', 'paid', 'cash',
      o.delivery_type, o.address_snapshot, 'EXCHANGE for ' || o.order_number || ' (' || v_no || ')', v_new_sub, 0, v_tax,
      case when v_tax > 0 then v_tax_rate else 0 end, case when v_tax > 0 then v_tax_lbl else null end,
      case when v_tax > 0 then v_tax_incl else false end, v_new_tot, now(), true, o.id
    ) returning id, order_number into v_new_id, v_new_no;

    insert into order_items (order_id, name, variant, unit_price, qty, note)
    select v_new_id, btrim(x ->> 'name'), nullif(btrim(x ->> 'variant'), ''), round((x ->> 'unit_price')::numeric)::int,
           (x ->> 'qty')::int, 'Exchange'
      from jsonb_array_elements(p_exchange_items) x;

    -- The new order gets its invoice now (it is fully accounted for: credit from the returned item + the difference).
    perform public.create_invoice_for_order(v_new_id);

    update order_returns set exchange_order_id = v_new_id, exchange_difference = v_diff where id = v_case;
    return jsonb_build_object('case_id', v_case, 'case_number', v_no, 'status', 'pending_exchange', 'resolution', 'exchange',
                              'exchange_order_number', v_new_no, 'credit_amount', v_amount, 'new_total', v_new_tot,
                              'difference', v_diff, 'pickup_required', v_pickup, 'amount', v_amount);
  end if;

  -- REFUND (unchanged)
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


-- 5. Finish an exchange: record the difference, hand the new order over, issue the credit note -------------
create or replace function public.complete_exchange(
  p_case_id   uuid,
  p_method    text default null,         -- how the difference was collected (customer pays) or paid back (shop pays)
  p_reference text default null,
  p_paid_from text default 'business'    -- when paying a customer back at the door: 'delivery_cash' | 'delivery_pocket' | 'delivery_upi'
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r      record;
  ex     record;
  v_diff numeric(12, 2);
  v_cn   uuid;
  v_cnno text;
begin
  if not public.has_staff_role('manager', 'counter', 'delivery') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select * into r from order_returns where id = p_case_id for update;
  if not found then
    raise exception 'That return case was not found.' using errcode = 'P0001';
  end if;
  if r.resolution <> 'exchange' then
    raise exception 'This case is not an exchange.' using errcode = 'P0001';
  end if;
  if r.status <> 'pending_exchange' then
    raise exception 'This exchange is already %.', case r.status when 'completed' then 'finished' else 'cancelled' end
      using errcode = 'P0001';
  end if;
  select * into ex from orders where id = r.exchange_order_id for update;
  if not found or ex.status = 'cancelled' then
    raise exception 'The new order for this exchange was cancelled.' using errcode = 'P0001';
  end if;

  v_diff := coalesce(r.exchange_difference, 0);
  if p_paid_from is null or p_paid_from not in ('business', 'delivery_cash', 'delivery_pocket', 'delivery_upi') then
    raise exception 'Unknown payment source.' using errcode = 'P0001';
  end if;

  if v_diff <> 0 then
    if p_method is null or p_method not in ('cash', 'upi', 'bank_transfer', 'card') then
      raise exception 'Please choose how the difference of ₹% was settled.', abs(v_diff) using errcode = 'P0001';
    end if;
    if v_diff < 0 then
      -- The shop pays the customer back the difference.
      if p_paid_from = 'business' and p_method in ('upi', 'bank_transfer') and coalesce(btrim(p_reference), '') = '' then
        raise exception 'Please enter the UPI / bank reference number for this refund.' using errcode = 'P0001';
      end if;
      insert into order_refunds (return_id, amount_inr, method, reference, paid_by, paid_by_name, notes, paid_from)
      values (r.id, abs(v_diff), p_method, nullif(btrim(p_reference), ''), auth.uid(), public.acting_staff_name(),
              'Price difference on exchange', p_paid_from);
    end if;
  end if;

  update order_returns
     set exchange_method = case when v_diff <> 0 then p_method else null end,
         exchange_reference = nullif(btrim(p_reference), ''),
         exchange_settled_by = auth.uid(), exchange_settled_by_name = public.acting_staff_name(), exchange_settled_at = now()
   where id = r.id;

  -- Hand the new order over if it is still waiting.
  if ex.status = 'new' then
    update orders set status = 'completed' where id = ex.id;
  end if;

  update order_returns set status = 'completed', completed_at = now() where id = r.id;
  v_cn := public.issue_credit_note(r.id);
  select credit_note_number into v_cnno from credit_notes where id = v_cn;

  return jsonb_build_object('case_id', r.id, 'case_number', r.case_number, 'status', 'completed', 'difference', v_diff,
                            'credit_note_id', v_cn, 'credit_note_number', v_cnno);
end;
$$;
revoke all on function public.complete_exchange(uuid, text, text, text) from public, anon;
grant execute on function public.complete_exchange(uuid, text, text, text) to authenticated;


-- 6. Cancel: also a pending exchange --------------------------------------------------------------------
create or replace function public.cancel_return_case(p_case_id uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  r         record;
  v_order   uuid;
begin
  if not public.has_staff_role('manager', 'counter') then
    raise exception 'Only the owner, a manager or the counter can do this.' using errcode = '42501';
  end if;
  select * into r from order_returns where id = p_case_id for update;
  if not found then
    raise exception 'That return case was not found.' using errcode = 'P0001';
  end if;
  if r.status not in ('pending_refund', 'pending_replacement', 'pending_exchange') then
    raise exception 'Only something that is not finished yet can be cancelled.' using errcode = 'P0001';
  end if;

  v_order := case r.status when 'pending_replacement' then r.replacement_order_id when 'pending_exchange' then r.exchange_order_id else null end;
  if v_order is not null then
    -- The new order is already with the kitchen: cancelling it needs a manager (same rule as any order).
    if not public.has_staff_role('manager') then
      raise exception 'Only a manager can cancel this once the new order has been sent to the kitchen.' using errcode = '42501';
    end if;
    update orders set status = 'cancelled' where id = v_order and status = 'new';
  end if;

  update order_returns
     set status = 'cancelled', cancelled_at = now(), cancel_note = nullif(btrim(p_note), ''),
         pickup_status = case when pickup_status = 'pending' then 'not_needed' else pickup_status end
   where id = r.id;
end;
$$;
grant execute on function public.cancel_return_case(uuid, text) to authenticated;


-- 7. Delivery jobs: exchanges too ------------------------------------------------------------------------
create or replace function public.delivery_pickup_tasks()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_staff_role('delivery', 'manager') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    -- Jobs shown on their own: refunds waiting for a pickup, and replacements / exchanges already delivered whose old item was not collected.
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
           or (r.resolution in ('replacement', 'exchange') and r.status = 'completed'))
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
    ), '[]'::jsonb),
    -- Exchanges still on their way: the difference is settled, and the old item collected, when it is handed over.
    'exchanges', coalesce((
      select jsonb_agg(jsonb_build_object(
        'case_id', r.id, 'order_id', r.exchange_order_id, 'case_number', r.case_number,
        'difference', r.exchange_difference, 'credit_amount', r.amount_inr, 'pickup_pending', (r.pickup_status = 'pending'),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'variant', i.variant, 'qty', i.qty) order by i.name), '[]'::jsonb)
                    from order_return_items i where i.return_id = r.id)
      ))
        from order_returns r
       where r.resolution = 'exchange' and r.status = 'pending_exchange'
    ), '[]'::jsonb)
  );
end;
$$;
