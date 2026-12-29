-- 041: the same request sent twice (network error, retry) creates only one order / return case.
-- Adds one table and three functions. Nothing existing is changed. Safe to run twice.
-- Needs migrations up to 040. Rollback: supabase/rollbacks/041_rollback_request_keys.sql

create table if not exists public.request_keys (
  user_id    uuid        not null,
  request_id uuid        not null,
  action     text        not null,
  result     jsonb       not null,
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);
-- Only the functions below may read or write it.
alter table public.request_keys enable row level security;
revoke all on public.request_keys from anon, authenticated;

create or replace function public.place_order_once(
  p_request_id uuid,
  p_items jsonb,
  p_delivery_type text,
  p_address_id uuid,
  p_payment_method text,
  p_notes text
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v jsonb;
begin
  if auth.uid() is null or p_request_id is null then
    raise exception 'Please sign in to continue.' using errcode = 'P0001';
  end if;
  -- A second copy of the same request waits here until the first one has finished.
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_request_id::text, 0));
  select result into v from public.request_keys
   where user_id = auth.uid() and request_id = p_request_id and action = 'place_order';
  -- Already done: give back the first result. (If that one was cancelled since, make a new one.)
  if v is not null and not exists (select 1 from public.orders where id = (v ->> 'order_id')::uuid and status = 'cancelled') then
    return v;
  end if;
  v := public.place_order(p_items, p_delivery_type, p_address_id, p_payment_method, p_notes);
  insert into public.request_keys (user_id, request_id, action, result)
  values (auth.uid(), p_request_id, 'place_order', v)
  on conflict (user_id, request_id) do update set action = excluded.action, result = excluded.result, created_at = now();
  return v;
end;
$$;
revoke all on function public.place_order_once(uuid, jsonb, text, uuid, text, text) from public, anon;
grant execute on function public.place_order_once(uuid, jsonb, text, uuid, text, text) to authenticated;

create or replace function public.create_staff_order_once(
  p_request_id uuid,
  p jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v jsonb;
begin
  if auth.uid() is null or p_request_id is null then
    raise exception 'Please sign in to continue.' using errcode = 'P0001';
  end if;
  -- A second copy of the same request waits here until the first one has finished.
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_request_id::text, 0));
  select result into v from public.request_keys
   where user_id = auth.uid() and request_id = p_request_id and action = 'create_staff_order';
  -- Already done: give back the first result. (If that one was cancelled since, make a new one.)
  if v is not null and not exists (select 1 from public.orders where id = (v ->> 'order_id')::uuid and status = 'cancelled') then
    return v;
  end if;
  v := public.create_staff_order(p);
  insert into public.request_keys (user_id, request_id, action, result)
  values (auth.uid(), p_request_id, 'create_staff_order', v)
  on conflict (user_id, request_id) do update set action = excluded.action, result = excluded.result, created_at = now();
  return v;
end;
$$;
revoke all on function public.create_staff_order_once(uuid, jsonb) from public, anon;
grant execute on function public.create_staff_order_once(uuid, jsonb) to authenticated;

create or replace function public.create_return_case_once(
  p_request_id uuid,
  p_order_id uuid,
  p_reason text,
  p_notes text,
  p_items jsonb,
  p_amount numeric default null,
  p_refund_method text default null,
  p_refund_reference text default null,
  p_resolution text default 'refund',
  p_pickup boolean default false,
  p_refund_at_door boolean default false,
  p_exchange_items jsonb default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v jsonb;
begin
  if auth.uid() is null or p_request_id is null then
    raise exception 'Please sign in to continue.' using errcode = 'P0001';
  end if;
  -- A second copy of the same request waits here until the first one has finished.
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_request_id::text, 0));
  select result into v from public.request_keys
   where user_id = auth.uid() and request_id = p_request_id and action = 'create_return_case';
  -- Already done: give back the first result. (If that one was cancelled since, make a new one.)
  if v is not null and not exists (select 1 from public.order_returns where id = (v ->> 'case_id')::uuid and status = 'cancelled') then
    return v;
  end if;
  v := public.create_return_case(p_order_id, p_reason, p_notes, p_items, p_amount, p_refund_method, p_refund_reference, p_resolution, p_pickup, p_refund_at_door, p_exchange_items);
  insert into public.request_keys (user_id, request_id, action, result)
  values (auth.uid(), p_request_id, 'create_return_case', v)
  on conflict (user_id, request_id) do update set action = excluded.action, result = excluded.result, created_at = now();
  return v;
end;
$$;
revoke all on function public.create_return_case_once(uuid, uuid, text, text, jsonb, numeric, text, text, text, boolean, boolean, jsonb) from public, anon;
grant execute on function public.create_return_case_once(uuid, uuid, text, text, jsonb, numeric, text, text, text, boolean, boolean, jsonb) to authenticated;

notify pgrst, 'reload schema';
