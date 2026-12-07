-- Mithara — 036: Orders taken by staff (phone / walk-in) from the menu, with source, needed-by time and discount
--
-- Until now the "create order" screen took one line of free text and a typed total. That order had no menu items,
-- no delivery fee or tax, no discount and no source, so it could not feed stock, the kitchen ticket, invoices
-- or reports. After this update:
--   * every order says where it came from: website, phone, or walk-in (old staff-made orders become "phone");
--   * an order can carry a "needed by" time (e.g. a phone pickup for 7 pm);
--   * an order can carry a discount (a rupee amount or a percentage) with a reason, taken off BEFORE tax;
--   * create_staff_order() builds the whole order on the server, from the real menu prices, delivery fee and tax
--     settings, so staff cannot type a wrong total, and stock and invoices work exactly as for website orders;
--   * the invoice shows the discount line, so the totals on paper add up.
-- Safe to run more than once. Needs migrations 007, 010, 014, 017, 018 and 035.

-- 1. New order columns ---------------------------------------------------------------------------------
alter table public.orders add column if not exists source text not null default 'website';
alter table public.orders drop constraint if exists orders_source_check;
alter table public.orders add constraint orders_source_check check (source in ('website', 'phone', 'walk_in'));
alter table public.orders add column if not exists needed_by timestamptz;
alter table public.orders add column if not exists discount_inr int not null default 0;
alter table public.orders drop constraint if exists orders_discount_check;
alter table public.orders add constraint orders_discount_check check (discount_inr >= 0);
alter table public.orders add column if not exists discount_reason text;
alter table public.orders add column if not exists created_by uuid;
alter table public.orders add column if not exists created_by_name text;

-- Orders made by staff before this update have no customer account: call them "phone" orders.
update public.orders set source = 'phone' where customer_id is null and source = 'website';

create index if not exists orders_source_idx on public.orders (source);

-- 2. The invoice shows the discount (and tax is worked out after it) ------------------------------------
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
    v_taxable := case when o.tax_inclusive then o.subtotal_inr - coalesce(o.discount_inr, 0) - v_tax else o.subtotal_inr - coalesce(o.discount_inr, 0) end;
  else
    v_doc  := 'bill_of_supply';
    v_tax  := 0;
    v_taxable := o.subtotal_inr - coalesce(o.discount_inr, 0);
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
    'discount',     coalesce(o.discount_inr, 0),
    'discount_reason', o.discount_reason,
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

-- 3. Create an order for a phone or walk-in customer -------------------------------------------------------
-- p is one JSON object:
--   items            [{ category, name, variant_id, variant, qty, note }]   (priced from the menu, never from the app)
--   delivery_type    'pickup' | 'delivery'
--   source           'phone' | 'walk_in'
--   customer_name, customer_phone, customer_id (optional: an existing website customer)
--   address          { flat, building, street, area, city, pincode, instructions, label }   (delivery only)
--   notes, needed_by (optional time)
--   discount_kind    'amount' | 'percent' (optional), discount_value, discount_reason (required with a discount)
--   waive_delivery   true = no delivery fee on this order
--   pay_now          true = already paid; paid_via 'cash' | 'upi'
create or replace function public.create_staff_order(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_items      jsonb := coalesce(p -> 'items', '[]'::jsonb);
  v_dtype      text  := coalesce(p ->> 'delivery_type', '');
  v_source     text  := coalesce(nullif(p ->> 'source', ''), 'phone');
  v_name       text  := nullif(btrim(coalesce(p ->> 'customer_name', '')), '');
  v_phone      text  := nullif(btrim(coalesce(p ->> 'customer_phone', '')), '');
  v_cust       uuid  := nullif(p ->> 'customer_id', '')::uuid;
  v_email      text;
  v_addr       jsonb := p -> 'address';
  v_snapshot   jsonb := null;
  v_notes      text  := nullif(btrim(coalesce(p ->> 'notes', '')), '');
  v_needed     timestamptz := nullif(p ->> 'needed_by', '')::timestamptz;
  v_dkind      text  := nullif(p ->> 'discount_kind', '');
  v_dval       numeric := coalesce(nullif(p ->> 'discount_value', '')::numeric, 0);
  v_dreason    text  := nullif(btrim(coalesce(p ->> 'discount_reason', '')), '');
  v_pay_now    boolean := coalesce((p ->> 'pay_now')::boolean, false);
  v_via        text  := nullif(p ->> 'paid_via', '');
  v_waive      boolean := coalesce((p ->> 'waive_delivery')::boolean, false);
  v_item       jsonb;
  v_pv         record;
  v_qty        int;
  v_subtotal   int := 0;
  v_disc       int := 0;
  v_base       int := 0;
  v_fee        int;
  v_free_above int;
  v_delivery   int := 0;
  v_tax        int := 0;
  v_tax_on     boolean;
  v_tax_rate   numeric;
  v_tax_label  text;
  v_tax_incl   boolean;
  v_total      int;
  v_order_id   uuid;
  v_order_no   text;
begin
  if not public.has_staff_role('manager', 'counter') then
    raise exception 'Only the owner, a manager or the counter can create orders.' using errcode = '42501';
  end if;
  if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'Add at least one item.' using errcode = 'P0001';
  end if;
  if v_dtype not in ('pickup', 'delivery') then
    raise exception 'Choose pickup or delivery.' using errcode = 'P0001';
  end if;
  if v_source not in ('phone', 'walk_in') then
    raise exception 'Choose phone or walk-in.' using errcode = 'P0001';
  end if;
  if v_pay_now and coalesce(v_via, '') not in ('cash', 'upi') then
    raise exception 'Choose how it was paid: cash or UPI.' using errcode = 'P0001';
  end if;

  -- Contact details: a phone order needs a name and number; a walk-in can be anonymous.
  if v_source = 'phone' or v_dtype = 'delivery' then
    if v_name is null or v_phone is null then
      raise exception 'Enter the customer''s name and phone number.' using errcode = 'P0001';
    end if;
  end if;
  v_name  := coalesce(v_name, 'Walk-in customer');
  v_phone := coalesce(v_phone, '');

  -- An existing website customer links the order to their account.
  if v_cust is not null then
    if not exists (select 1 from customer_profiles where id = v_cust) then
      v_cust := null;
    else
      select email into v_email from auth.users where id = v_cust;
    end if;
  end if;

  if v_dtype = 'delivery' then
    if v_addr is null or jsonb_typeof(v_addr) <> 'object'
       or coalesce(nullif(btrim(coalesce(v_addr ->> 'street', '')), ''), nullif(btrim(coalesce(v_addr ->> 'flat', '')), ''),
                   nullif(btrim(coalesce(v_addr ->> 'building', '')), ''), nullif(btrim(coalesce(v_addr ->> 'area', '')), '')) is null then
      raise exception 'Enter the delivery address.' using errcode = 'P0001';
    end if;
    v_snapshot := v_addr;
  end if;

  -- Price every line from the menu.
  for v_item in select * from jsonb_array_elements(v_items) loop
    v_qty := greatest(1, coalesce((v_item ->> 'qty')::int, 1));
    select price_inr, is_available, item_name into v_pv
      from product_variants
     where lower(category)   = lower(coalesce(v_item ->> 'category', ''))
       and lower(item_name)  = lower(coalesce(v_item ->> 'name', ''))
       and lower(variant_id) = lower(coalesce(nullif(v_item ->> 'variant_id', ''), 'std'))
     limit 1;
    if not found then
      raise exception 'Sorry, "%" is not on the menu.', coalesce(v_item ->> 'name', 'that item') using errcode = 'P0001';
    end if;
    if not v_pv.is_available then
      raise exception 'Sorry, "%" is sold out.', v_pv.item_name using errcode = 'P0001';
    end if;
    v_subtotal := v_subtotal + (v_pv.price_inr * v_qty);
  end loop;

  -- Discount: taken off the items before tax. Never more than the items cost.
  if v_dkind is not null and v_dval > 0 then
    if v_dkind not in ('amount', 'percent') then
      raise exception 'Choose a rupee or percentage discount.' using errcode = 'P0001';
    end if;
    if v_dkind = 'percent' then
      if v_dval > 100 then raise exception 'A discount cannot be more than 100%%.' using errcode = 'P0001'; end if;
      v_disc := round(v_subtotal * v_dval / 100)::int;
    else
      v_disc := round(v_dval)::int;
    end if;
    v_disc := least(v_disc, v_subtotal);
    if v_disc > 0 and v_dreason is null then
      raise exception 'Add a reason for the discount.' using errcode = 'P0001';
    end if;
  end if;
  v_base := v_subtotal - v_disc;

  -- Delivery fee: the same rule as the website, unless staff waive it.
  v_fee        := round(public.setting_num('delivery_fee_flat', 0))::int;
  v_free_above := round(public.setting_num('free_delivery_above', 0))::int;
  if v_dtype = 'pickup' or v_waive then
    v_delivery := 0;
  elsif v_free_above > 0 and v_subtotal >= v_free_above then
    v_delivery := 0;
  else
    v_delivery := coalesce(v_fee, 0);
  end if;

  -- Tax: the same settings as the website, worked out on the items after the discount.
  v_tax_on    := public.setting_bool('tax_enabled', false);
  v_tax_rate  := greatest(0, least(100, public.setting_num('tax_rate_percent', 0)));
  v_tax_label := coalesce(nullif(public.setting_text('tax_label', 'GST'), ''), 'GST');
  v_tax_incl  := public.setting_bool('tax_inclusive', false);
  if v_tax_on and v_tax_rate > 0 then
    if v_tax_incl then
      v_tax   := round(v_base - (v_base / (1 + v_tax_rate / 100)))::int;
      v_total := v_base + v_delivery;
    else
      v_tax   := round(v_base * v_tax_rate / 100)::int;
      v_total := v_base + v_delivery + v_tax;
    end if;
  else
    v_total := v_base + v_delivery;
  end if;

  insert into orders (
    customer_id, customer_name, customer_phone, customer_email,
    delivery_type, address_snapshot, notes,
    subtotal_inr, delivery_fee_inr, tax_inr, tax_rate, tax_label, tax_inclusive, total_inr,
    discount_inr, discount_reason,
    status, payment_status, payment_method, payment_mode,
    source, needed_by, created_by, created_by_name
  ) values (
    v_cust, v_name, v_phone, v_email,
    v_dtype, v_snapshot, v_notes,
    v_subtotal, v_delivery, v_tax,
    case when v_tax > 0 then v_tax_rate else 0 end,
    case when v_tax > 0 then v_tax_label else null end,
    case when v_tax > 0 then v_tax_incl else false end,
    v_total,
    v_disc, case when v_disc > 0 then v_dreason else null end,
    'new', 'unpaid', 'cash', 'live',
    v_source, v_needed, auth.uid(), public.acting_staff_name()
  ) returning id, order_number into v_order_id, v_order_no;

  -- The order lines. The stock trigger refuses a sold-out item and rolls the whole order back.
  for v_item in select * from jsonb_array_elements(v_items) loop
    v_qty := greatest(1, coalesce((v_item ->> 'qty')::int, 1));
    select price_inr, item_name into v_pv
      from product_variants
     where lower(category)   = lower(coalesce(v_item ->> 'category', ''))
       and lower(item_name)  = lower(coalesce(v_item ->> 'name', ''))
       and lower(variant_id) = lower(coalesce(nullif(v_item ->> 'variant_id', ''), 'std'))
     limit 1;
    insert into order_items (order_id, product_id, name, variant, unit_price, qty, note)
    values (v_order_id, null, v_pv.item_name, nullif(coalesce(v_item ->> 'variant', ''), ''),
            v_pv.price_inr, v_qty, nullif(btrim(coalesce(v_item ->> 'note', '')), ''));
  end loop;

  -- Already paid at the counter: record it now (this also issues the invoice).
  if v_pay_now then
    update orders set payment_status = 'paid', paid_via = v_via where id = v_order_id;
  end if;

  return jsonb_build_object(
    'order_id', v_order_id, 'order_number', v_order_no,
    'subtotal_inr', v_subtotal, 'discount_inr', v_disc, 'delivery_fee_inr', v_delivery,
    'tax_inr', v_tax, 'total_inr', v_total, 'paid', v_pay_now);
end;
$$;

revoke all on function public.create_staff_order(jsonb) from public, anon;
grant execute on function public.create_staff_order(jsonb) to authenticated;
