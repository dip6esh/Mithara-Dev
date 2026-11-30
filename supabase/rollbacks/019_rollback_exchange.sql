-- ============================================================
-- Rollback for 019_exchange_and_replacement_cost.sql
-- Removes exchanges and replacement cost, and restores the 018 versions of the functions.
-- Cancel any open exchanges first. Completed exchanges are removed from the return records (their credit
-- notes and new orders stay, as ordinary documents).
-- Run in: Supabase Dashboard → SQL Editor → New Query → Run
-- ============================================================

drop function if exists public.complete_exchange(uuid, text, text, text);
drop function if exists public.create_return_case(uuid, text, text, jsonb, numeric, text, text, text, boolean, boolean, jsonb);

-- 018 versions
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


grant execute on function public.cancel_return_case(uuid, text) to authenticated;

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


-- 017 version of the credit note builder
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
begin
  select * into r from order_returns where id = p_return_id;
  if not found then return null; end if;
  select id into v_id from credit_notes where return_id = r.id;
  if found then return v_id; end if;

  select * into o  from orders where id = r.order_id;
  select * into inv from invoices where order_id = r.order_id order by (status = 'issued') desc, issued_at desc limit 1;
  select * into rf  from order_refunds where return_id = r.id order by paid_at desc limit 1;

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
    'refund', jsonb_build_object('method', rf.method, 'reference', rf.reference, 'paid_at', rf.paid_at));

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

delete from public.order_returns where resolution = 'exchange';
alter table public.order_returns drop constraint if exists order_returns_amount_inr_check;
alter table public.order_returns add constraint order_returns_amount_inr_check
  check ((resolution = 'refund' and amount_inr > 0) or (resolution = 'replacement' and amount_inr = 0));
alter table public.order_returns drop constraint if exists order_returns_status_check;
alter table public.order_returns add constraint order_returns_status_check
  check (status in ('pending_refund', 'pending_replacement', 'completed', 'cancelled'));
alter table public.order_returns drop constraint if exists order_returns_resolution_check;
alter table public.order_returns add constraint order_returns_resolution_check check (resolution in ('refund', 'replacement'));
alter table public.order_returns drop column if exists cost_inr, drop column if exists exchange_order_id,
  drop column if exists exchange_difference, drop column if exists exchange_method, drop column if exists exchange_reference,
  drop column if exists exchange_settled_by, drop column if exists exchange_settled_by_name, drop column if exists exchange_settled_at;
alter table public.orders drop column if exists exchange_of_order_id;
alter table public.orders drop column if exists is_exchange;
