-- ============================================================
-- Rollback for 018_returns_step2.sql
-- Removes replacement orders' flags, pickups, door refunds and settle-up, and restores the step-1 functions.
-- Any replacement orders already created stay as ordinary ₹0 orders (they would then count as orders and get
-- an invoice if re-saved), so use "Cancel" on open replacements before rolling back.
-- Run in: Supabase Dashboard → SQL Editor → New Query → Run
-- ============================================================

drop function if exists public.delivery_pickup_tasks();
drop function if exists public.delivery_complete_pickup(uuid, text, text);
drop function if exists public.my_refund_balance();
drop function if exists public.delivery_refund_balances();
drop function if exists public.settle_delivery_refunds(uuid, text);
drop trigger  if exists trg_orders_return_follow on public.orders;
drop function if exists public.order_returns_follow_replacement();

drop function if exists public.create_return_case(uuid, text, text, jsonb, numeric, text, text, text, boolean, boolean, jsonb);
drop function if exists public.pay_return_refund(uuid, text, text, text, text);

-- Step-1 versions
create or replace function public.pay_return_refund(p_case_id uuid, p_method text, p_reference text, p_notes text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r      record;
  v_cn   uuid;
  v_cnno text;
begin
  if p_method is null or p_method not in ('cash', 'upi', 'bank_transfer', 'card') then
    raise exception 'Please choose how the refund was paid.' using errcode = 'P0001';
  end if;
  if p_method in ('upi', 'bank_transfer') and coalesce(btrim(p_reference), '') = '' then
    raise exception 'Please enter the UPI / bank reference number for this refund.' using errcode = 'P0001';
  end if;

  select * into r from order_returns where id = p_case_id for update;
  if not found then
    raise exception 'That return case was not found.' using errcode = 'P0001';
  end if;
  if r.status <> 'pending_refund' then
    raise exception 'This refund is already %.', case r.status when 'completed' then 'paid' else 'cancelled' end
      using errcode = 'P0001';
  end if;

  insert into order_refunds (return_id, amount_inr, method, reference, paid_by, paid_by_name, notes)
  values (r.id, r.amount_inr, p_method, nullif(btrim(p_reference), ''), auth.uid(), public.acting_staff_name(), nullif(btrim(p_notes), ''));

  update order_returns set status = 'completed', completed_at = now() where id = r.id;

  v_cn := public.issue_credit_note(r.id);
  select credit_note_number into v_cnno from credit_notes where id = v_cn;

  return jsonb_build_object('case_id', r.id, 'case_number', r.case_number, 'status', 'completed',
                            'credit_note_id', v_cn, 'credit_note_number', v_cnno, 'amount', r.amount_inr);
end;
$$;
revoke all on function public.pay_return_refund(uuid, text, text, text) from public, anon, authenticated;

create or replace function public.create_return_case(
  p_order_id         uuid,
  p_reason           text,
  p_notes            text,
  p_items            jsonb,            -- [{ "order_item_id": "...", "qty": 1 }, ...]
  p_amount           numeric default null,
  p_refund_method    text    default null,
  p_refund_reference text    default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  o          record;
  it         record;
  e          jsonb;
  v_qty      int;
  v_done     int;
  v_sum      numeric(12, 2) := 0;
  v_factor   numeric := 1;
  v_amount   numeric(12, 2);
  v_left     numeric(12, 2);
  v_case     uuid;
  v_no       text;
  v_lines    jsonb := '[]'::jsonb;
  v_paid     jsonb;
begin
  if not public.has_staff_role('manager', 'counter') then
    raise exception 'Only the owner, a manager or the counter can record a refund.' using errcode = '42501';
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
  if o.status <> 'completed' or o.payment_status <> 'paid' then
    raise exception 'Only orders that are paid and handed over can be refunded.' using errcode = 'P0001';
  end if;

  -- Validate each item and collect its line.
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
      raise exception '"%" can be refunded at most % more time(s) (already refunded: % of %).',
        it.name, greatest(it.qty - v_done, 0), v_done, it.qty using errcode = 'P0001';
    end if;
    v_sum := v_sum + it.unit_price * v_qty;
    v_lines := v_lines || jsonb_build_object(
      'order_item_id', it.id, 'name', it.name, 'variant', it.variant, 'qty', v_qty,
      'unit_price', it.unit_price, 'amount', it.unit_price * v_qty);
  end loop;

  -- Amount: what the app suggested (item value, plus tax when tax was added on top), or the staff member's own figure.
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

  v_no := 'RET-' || lpad(nextval('public.return_case_seq')::text, 4, '0');
  insert into order_returns (case_number, order_id, order_number, customer_name, reason, notes, amount_inr, created_by, created_by_name)
  values (v_no, o.id, o.order_number, o.customer_name, p_reason, nullif(btrim(p_notes), ''), v_amount, auth.uid(), public.acting_staff_name())
  returning id into v_case;

  insert into order_return_items (return_id, order_item_id, name, variant, qty, unit_price, amount_inr)
  select v_case, (l ->> 'order_item_id')::uuid, l ->> 'name', nullif(l ->> 'variant', ''), (l ->> 'qty')::int,
         (l ->> 'unit_price')::numeric, (l ->> 'amount')::numeric
    from jsonb_array_elements(v_lines) l;

  if p_refund_method is not null and btrim(p_refund_method) <> '' then
    v_paid := public.pay_return_refund(v_case, p_refund_method, p_refund_reference, null);
    return v_paid;
  end if;

  return jsonb_build_object('case_id', v_case, 'case_number', v_no, 'status', 'pending_refund', 'amount', v_amount);
end;
$$;

revoke all on function public.create_return_case(uuid, text, text, jsonb, numeric, text, text) from public, anon;
grant execute on function public.create_return_case(uuid, text, text, jsonb, numeric, text, text) to authenticated;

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
  if r.status <> 'pending_refund' then
    raise exception 'Only a refund that has not been paid yet can be cancelled.' using errcode = 'P0001';
  end if;
  update order_returns
     set status = 'cancelled', cancelled_at = now(), cancel_note = nullif(btrim(p_note), '')
   where id = r.id;
end;
$$;


-- Original invoice function (008)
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

drop table if exists public.refund_settlements;
alter table public.order_refunds  drop column if exists settlement_id;
alter table public.order_refunds  drop column if exists settled_at;
alter table public.order_refunds  drop column if exists paid_from;
alter table public.order_returns  drop constraint if exists order_returns_amount_inr_check;
delete from public.order_returns where resolution = 'replacement';
alter table public.order_returns  add constraint order_returns_amount_inr_check check (amount_inr > 0);
alter table public.order_returns  drop constraint if exists order_returns_status_check;
alter table public.order_returns  add constraint order_returns_status_check check (status in ('pending_refund', 'completed', 'cancelled'));
alter table public.order_returns  drop constraint if exists order_returns_resolution_check;
alter table public.order_returns  drop constraint if exists order_returns_pickup_status_check;
alter table public.order_returns  drop column if exists resolution, drop column if exists pickup_required,
  drop column if exists pickup_status, drop column if exists pickup_by, drop column if exists pickup_by_name,
  drop column if exists pickup_at, drop column if exists refund_at_door, drop column if exists replacement_order_id,
  drop column if exists customer_phone, drop column if exists pickup_address;
alter table public.orders drop column if exists replacement_of_order_id;
alter table public.orders drop column if exists is_replacement;
