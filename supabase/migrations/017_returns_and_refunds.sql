-- ============================================================
-- Mithara — 017: Returns, refunds and credit notes (step 1)
--
-- WHAT THIS ADDS
--   • order_returns / order_return_items: a "return case" on a handed-over, paid order: why, which items,
--     how much, and its status (refund pending → completed, or cancelled).
--   • order_refunds: the actual payout (cash / UPI / bank transfer / card) with its reference number.
--   • credit_notes: a numbered credit note issued when a refund is paid. It reduces the sale WITHOUT
--     erasing the original invoice (the invoice stays exactly as issued).
--   • Functions the app calls to record a case, pay the refund, or cancel a pending case. They check
--     the rules (who may refund, how much is left to refund, no double refunds of the same item).
--
-- WHO CAN DO IT
--   Owner, Manager and Counter. Kitchen and Delivery cannot. Nobody writes to these tables directly:
--   only the functions below do, so every refund follows the same rules and leaves a record.
--
-- RULES
--   • Only orders that are PAID and HANDED OVER can be refunded.
--   • Items can never be refunded more times than they were ordered; the total can never exceed the order total.
--   • Returned food is not put back in stock (nothing here touches stock).
--
-- SAFE TO RUN ON A LIVE DATABASE
--   • Only adds new tables, functions and rules. Nothing existing is changed. Idempotent.
--   • Needs migration 014 (staff roles) first.
--   • Rollback: supabase/rollbacks/017_rollback_returns_and_refunds.sql
--
-- Run in: Supabase Dashboard → SQL Editor → New Query → Run
-- ============================================================

do $$
begin
  if to_regprocedure('public.has_staff_role(text[])') is null then
    raise exception 'Please run migration 014_staff_roles.sql first (it provides the staff roles this uses).';
  end if;
end $$;


-- 1. Tables ---------------------------------------------------------------------------------
create sequence if not exists public.return_case_seq start with 1;

create table if not exists public.order_returns (
  id              uuid primary key default gen_random_uuid(),
  case_number     text not null unique,
  order_id        uuid not null references public.orders (id) on delete cascade,
  order_number    text not null,
  customer_name   text not null,
  reason          text not null
    check (reason in ('wrong_item', 'damaged', 'quality', 'stale', 'contaminated', 'missing_item')),
  notes           text,
  amount_inr      numeric(12, 2) not null check (amount_inr > 0),
  status          text not null default 'pending_refund'
    check (status in ('pending_refund', 'completed', 'cancelled')),
  created_by      uuid,
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  completed_at    timestamptz,
  cancelled_at    timestamptz,
  cancel_note     text
);
create index if not exists order_returns_order_idx  on public.order_returns (order_id);
create index if not exists order_returns_status_idx on public.order_returns (status, created_at desc);

create table if not exists public.order_return_items (
  id            uuid primary key default gen_random_uuid(),
  return_id     uuid not null references public.order_returns (id) on delete cascade,
  order_item_id uuid references public.order_items (id) on delete set null,
  name          text not null,
  variant       text,
  qty           int not null check (qty > 0),
  unit_price    numeric(12, 2) not null,
  amount_inr    numeric(12, 2) not null
);
create index if not exists order_return_items_return_idx on public.order_return_items (return_id);
create index if not exists order_return_items_item_idx   on public.order_return_items (order_item_id);

create table if not exists public.order_refunds (
  id           uuid primary key default gen_random_uuid(),
  return_id    uuid not null references public.order_returns (id) on delete cascade,
  amount_inr   numeric(12, 2) not null check (amount_inr > 0),
  method       text not null check (method in ('cash', 'upi', 'bank_transfer', 'card')),
  reference    text,
  paid_by      uuid,
  paid_by_name text,
  paid_at      timestamptz not null default now(),
  notes        text
);
create index if not exists order_refunds_return_idx on public.order_refunds (return_id);
create index if not exists order_refunds_paid_idx   on public.order_refunds (paid_at desc);

create table if not exists public.credit_notes (
  id                 uuid primary key default gen_random_uuid(),
  credit_note_number text not null unique,
  return_id          uuid references public.order_returns (id) on delete set null,
  invoice_id         uuid references public.invoices (id) on delete set null,
  invoice_number     text,
  order_id           uuid references public.orders (id) on delete set null,
  order_number       text not null,
  customer_id        uuid,
  customer_name      text not null,
  is_test            boolean not null default false,
  total_inr          numeric(12, 2) not null,
  tax_inr            numeric(12, 2) not null default 0,
  issued_at          timestamptz not null default now(),
  data               jsonb not null,  -- frozen snapshot: seller, buyer, original invoice, items, amounts, refund
  created_at         timestamptz not null default now()
);
create index if not exists credit_notes_issued_idx on public.credit_notes (issued_at desc);
create index if not exists credit_notes_order_idx  on public.credit_notes (order_id);

-- Live updates on the Returns page when another screen records or pays a refund.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'order_returns'
     ) then
    alter publication supabase_realtime add table public.order_returns;
  end if;
end $$;

drop trigger if exists trg_order_returns_updated_at on public.order_returns;
create trigger trg_order_returns_updated_at
  before update on public.order_returns
  for each row execute function public.set_updated_at();


-- 2. Who can read (nobody writes directly: only the functions below) -------------------------------
alter table public.order_returns      enable row level security;
alter table public.order_return_items enable row level security;
alter table public.order_refunds      enable row level security;
alter table public.credit_notes       enable row level security;

drop policy if exists "Staff read return cases" on public.order_returns;
create policy "Staff read return cases" on public.order_returns for select to authenticated
  using ((select public.has_staff_role('manager', 'counter')));

drop policy if exists "Staff read return items" on public.order_return_items;
create policy "Staff read return items" on public.order_return_items for select to authenticated
  using ((select public.has_staff_role('manager', 'counter')));

drop policy if exists "Staff read refunds" on public.order_refunds;
create policy "Staff read refunds" on public.order_refunds for select to authenticated
  using ((select public.has_staff_role('manager', 'counter')));

drop policy if exists "Staff read credit notes" on public.credit_notes;
create policy "Staff read credit notes" on public.credit_notes for select to authenticated
  using ((select public.has_staff_role('manager', 'counter')));

grant select on public.order_returns, public.order_return_items, public.order_refunds, public.credit_notes to authenticated;


-- 3. Helpers ---------------------------------------------------------------------------------
-- The name to record against an action: the staff member's name, else the Owner's name / email.
create or replace function public.acting_staff_name()
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select s.display_name from public.staff_members s where s.user_id = auth.uid()),
    nullif(auth.jwt() -> 'user_metadata' ->> 'display_name', ''),
    nullif(auth.jwt() ->> 'email', ''),
    'Staff'
  )
$$;
revoke all on function public.acting_staff_name() from public, anon;
grant execute on function public.acting_staff_name() to authenticated;

-- Credit note numbers: CN/26-27/0001 (and TEST-CN/... for simulated payments), gapless within a financial year.
create or replace function public.next_credit_note_number(p_is_test boolean, p_at timestamptz)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_ist    timestamp := p_at at time zone 'Asia/Kolkata';
  v_start  int := case when extract(month from v_ist) >= 4
                       then extract(year from v_ist)::int else extract(year from v_ist)::int - 1 end;
  v_fy     text := lpad((v_start % 100)::text, 2, '0') || '-' || lpad(((v_start + 1) % 100)::text, 2, '0');
  v_series text := case when p_is_test then 'TEST-CN' else 'CN' end;
  v_no     int;
begin
  insert into invoice_counters (series, fy, last_no) values (v_series, v_fy, 1)
  on conflict (series, fy) do update set last_no = invoice_counters.last_no + 1
  returning last_no into v_no;
  return v_series || '/' || v_fy || '/' || lpad(v_no::text, 4, '0');
end;
$$;
revoke all on function public.next_credit_note_number(boolean, timestamptz) from public, anon, authenticated;


-- 4. Build and store the credit note for one completed return case ---------------------------------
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


-- 5. Pay a refund (internal, shared by "refund now" and "mark refund paid") ----------------------------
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


-- 6. Functions the app calls ------------------------------------------------------------------
-- Record a return case. Give the refund method too to pay it straight away ("refund now"),
-- or leave it empty to pay later ("refund pending").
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

-- Mark a pending refund as paid (money sent), with how and the reference number.
create or replace function public.complete_return_refund(
  p_case_id   uuid,
  p_method    text,
  p_reference text default null,
  p_notes     text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.has_staff_role('manager', 'counter') then
    raise exception 'Only the owner, a manager or the counter can record a refund.' using errcode = '42501';
  end if;
  return public.pay_return_refund(p_case_id, p_method, p_reference, p_notes);
end;
$$;

-- Cancel a refund that has not been paid yet (for example the customer changed their mind).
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

revoke all on function public.create_return_case(uuid, text, text, jsonb, numeric, text, text) from public, anon;
revoke all on function public.complete_return_refund(uuid, text, text, text) from public, anon;
revoke all on function public.cancel_return_case(uuid, text) from public, anon;
grant execute on function public.create_return_case(uuid, text, text, jsonb, numeric, text, text) to authenticated;
grant execute on function public.complete_return_refund(uuid, text, text, text) to authenticated;
grant execute on function public.cancel_return_case(uuid, text) to authenticated;
