-- 042: order limits for customers, enforced by the database. Owner and staff are exempt. Safe to run twice.
-- Change the two numbers below to adjust. Rollback: supabase/rollbacks/042_rollback_order_limits.sql

create or replace function public.limit_customer_orders()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  max_open_cash constant int := 3;  -- unpaid cash orders still in progress
  max_in_10_min constant int := 5;  -- any orders placed in 10 minutes
begin
  -- Staff, the Owner and server jobs are not limited.
  if auth.uid() is null or public.is_owner() or coalesce(cardinality(public.staff_roles()), 0) > 0 then
    return new;
  end if;

  -- One order at a time per customer, so simultaneous requests cannot slip past the count.
  perform pg_advisory_xact_lock(hashtextextended('order-limit:' || auth.uid()::text, 0));

  if (select count(*) from public.orders
       where customer_id = auth.uid() and created_at > now() - interval '10 minutes') >= max_in_10_min then
    raise exception 'Too many orders in a short time. Please wait a few minutes, or call us.' using errcode = 'P0001';
  end if;

  if new.payment_method = 'cash' and
     (select count(*) from public.orders
       where customer_id = auth.uid() and payment_method = 'cash'
         and status = 'new' and payment_status is distinct from 'paid') >= max_open_cash then
    raise exception 'You already have % cash orders in progress. Please wait for one to be completed, or call us.', max_open_cash
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

revoke all on function public.limit_customer_orders() from public, anon, authenticated;

drop trigger if exists trg_limit_customer_orders on public.orders;
create trigger trg_limit_customer_orders before insert on public.orders
  for each row execute function public.limit_customer_orders();
