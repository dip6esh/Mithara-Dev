-- Undo 033: back to a plain cancel (status only). Cancellation records are deleted; the Orders page falls back
-- to the old behaviour only after you also deploy the previous app version (the previous version of the app).
drop trigger if exists trg_orders_cancellation_on_restore on public.orders;
drop function if exists public.trg_order_cancellation_on_restore();
drop function if exists public.cancel_order(uuid, text, text, boolean, boolean, text, text);
drop function if exists public.pay_cancellation_refund(uuid, text, text, text);
drop table if exists public.order_cancellations;

-- Original stock trigger from 010 (always gives the food back on cancel).
create or replace function public.trg_order_stock_on_status()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r      record;
  v_pid  uuid;
begin
  if (new.created_at at time zone 'Asia/Kolkata')::date
     <> (now() at time zone 'Asia/Kolkata')::date then
    return new;
  end if;
  if old.status is distinct from 'cancelled' and new.status = 'cancelled' then
    for r in select product_id, name, qty from order_items where order_id = new.id loop
      v_pid := coalesce(r.product_id, public.stock_product_for_name(r.name));
      if v_pid is not null then
        update products
           set stock_remaining = least(daily_stock, coalesce(stock_remaining, daily_stock) + r.qty)
         where id = v_pid and daily_stock is not null;
      end if;
    end loop;
  elsif old.status = 'cancelled' and new.status is distinct from 'cancelled' then
    for r in select product_id, name, qty from order_items where order_id = new.id loop
      v_pid := coalesce(r.product_id, public.stock_product_for_name(r.name));
      if v_pid is not null then
        update products
           set stock_remaining = greatest(0, coalesce(stock_remaining, daily_stock) - r.qty)
         where id = v_pid and daily_stock is not null;
      end if;
    end loop;
  end if;
  return new;
end;
$$;

-- Original orders select policy from 020.
drop policy if exists "Staff view orders" on public.orders;
create policy "Staff view orders" on public.orders for select to authenticated
  using (
    (select public.staff_roles()) && array['manager', 'counter']
    or ((select public.staff_roles()) @> array['kitchen'] and status = 'new')
    or (
      (select public.staff_roles()) @> array['delivery']
      and delivery_type = 'delivery'
      and (status = 'new' or (status = 'completed' and updated_at > now() - interval '24 hours'))
    )
  );
