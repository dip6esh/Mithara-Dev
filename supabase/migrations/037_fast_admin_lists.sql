-- Mithara — 037: Fast Customers page
--
-- The Customers page used to download EVERY order ever placed, with every item, and build the customer list in
-- the browser. That gets slower with each order, and Supabase silently stops at 1,000 rows, so older customers
-- would eventually disappear from the list. These two functions let the database do the grouping and send back
-- one small row per customer, and a customer's order history only when you open that customer.
--   * One customer = one phone number (last 10 digits), so website, phone and walk-in orders join up.
--   * Orders with no phone number and no account (anonymous walk-ins) are not customers and are left out.
-- Safe to run more than once. Needs migrations 014 and 036 (the "source" column).

-- The same grouping key the functions use, indexed so a customer's orders are found instantly.
create index if not exists orders_phone_key_idx
  on public.orders ((right(regexp_replace(coalesce(customer_phone, ''), '\D', '', 'g'), 10)));

-- One row per customer, newest activity first.
create or replace function public.admin_customer_summaries()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_staff_role('manager') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(x order by x ->> 'last_order_at' desc)
    from (
      select jsonb_build_object(
        'key',          k,
        'id',           (array_agg(customer_id order by created_at desc) filter (where customer_id is not null))[1],
        'name',         (array_agg(customer_name order by created_at desc))[1],
        'phone',        (array_agg(customer_phone order by created_at desc))[1],
        'email',        (array_agg(customer_email order by created_at desc) filter (where customer_email is not null))[1],
        'order_count',  count(*),
        'total_spent',  coalesce(sum(total_inr) filter (where status in ('new', 'completed')), 0),
        'last_order_at', max(created_at),
        'sources', jsonb_build_object(
          'website', count(*) filter (where src = 'website'),
          'phone',   count(*) filter (where src = 'phone'),
          'walk_in', count(*) filter (where src = 'walk_in'))
      ) as x
      from (
        select customer_id, customer_name, customer_phone, customer_email, status, total_inr, created_at,
               coalesce(source, 'website') as src,
               coalesce(nullif(right(regexp_replace(coalesce(customer_phone, ''), '\D', '', 'g'), 10), ''), customer_id::text) as k
          from public.orders
         where nullif(regexp_replace(coalesce(customer_phone, ''), '\D', '', 'g'), '') is not null or customer_id is not null
      ) o
      group by k
    ) s
  ), '[]'::jsonb);
end;
$$;

-- One customer's order history (newest 200), loaded when their card is opened.
create or replace function public.admin_customer_orders(p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_staff_role('manager') then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(r) order by r.created_at desc)
    from (
      select id, order_number, status, total_inr, delivery_type, created_at, coalesce(source, 'website') as source
        from public.orders
       where (nullif(right(regexp_replace(coalesce(customer_phone, ''), '\D', '', 'g'), 10), '') = p_key)
          or (customer_id::text = p_key)
       order by created_at desc
       limit 200
    ) r
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_customer_summaries() from public, anon;
revoke all on function public.admin_customer_orders(text) from public, anon;
grant execute on function public.admin_customer_summaries() to authenticated;
grant execute on function public.admin_customer_orders(text) to authenticated;
