-- Rollback for 040: stock goes back to one number per menu item.
-- The old item-level numbers were never changed, so they are used again. Whatever was typed per pack size is
-- forgotten when the columns are dropped at the end (comment that last block out to keep them for later).

drop trigger if exists trg_variants_notify_stock on public.product_variants;
drop function if exists public.trg_notify_variant_stock();

create or replace function public.trg_order_item_take_stock()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_pid     uuid;
  v_p       record;
  v_new_day boolean;
  v_left    int;
begin
  v_pid := coalesce(new.product_id, public.stock_product_for_name(new.name));
  if v_pid is null then
    return new;                          -- not a tracked menu item
  end if;

  -- Lock the item so two customers ordering at once cannot both take the last portion.
  select id, name, daily_stock, stock_remaining, stock_reset_at
    into v_p
    from products
   where id = v_pid
   for update;
  if not found or v_p.daily_stock is null then
    return new;                          -- unlimited item
  end if;

  v_new_day := v_p.stock_reset_at is null
            or (v_p.stock_reset_at at time zone 'Asia/Kolkata')::date
               < (now() at time zone 'Asia/Kolkata')::date;
  v_left := case when v_new_day then v_p.daily_stock
                 else coalesce(v_p.stock_remaining, v_p.daily_stock) end;

  if new.qty > v_left then
    if v_left <= 0 then
      raise exception 'Sorry, "%" is sold out for today.', v_p.name using errcode = 'P0001';
    end if;
    raise exception 'Sorry, only % of "%" left today. Please lower the quantity.', v_left, v_p.name
      using errcode = 'P0001';
  end if;

  update products
     set stock_remaining = v_left - new.qty,
         stock_reset_at  = case when v_new_day then now() else stock_reset_at end
   where id = v_pid;

  if new.product_id is null then
    new.product_id := v_pid;             -- remember it so a cancel gives back the right item
  end if;
  return new;
end;
$$;

create or replace function public.trg_order_stock_on_status()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r      record;
  v_pid  uuid;
begin
  -- Yesterday's orders never touch today's stock.
  if (new.created_at at time zone 'Asia/Kolkata')::date
     <> (now() at time zone 'Asia/Kolkata')::date then
    return new;
  end if;

  if old.status is distinct from 'cancelled' and new.status = 'cancelled' then
    -- "Food already made": the dishes exist but cannot be sold again, so they stay out of stock.
    if coalesce(current_setting('mithara.skip_stock_return', true), '') <> '1' then
      for r in select product_id, name, qty from order_items where order_id = new.id loop
        v_pid := coalesce(r.product_id, public.stock_product_for_name(r.name));
        if v_pid is not null then
          update products
             set stock_remaining = least(daily_stock, coalesce(stock_remaining, daily_stock) + r.qty)
           where id = v_pid and daily_stock is not null;
        end if;
      end loop;
    end if;
  elsif old.status = 'cancelled' and new.status is distinct from 'cancelled' then
    -- Restoring: take the stock out again, unless it was never given back ("food already made"),
    -- otherwise the same dishes would be counted out of stock twice.
    if not exists (select 1 from public.order_cancellations where order_id = new.id and food_made) then
      for r in select product_id, name, qty from order_items where order_id = new.id loop
        v_pid := coalesce(r.product_id, public.stock_product_for_name(r.name));
        if v_pid is not null then
          update products
             set stock_remaining = greatest(0, coalesce(stock_remaining, daily_stock) - r.qty)
           where id = v_pid and daily_stock is not null;
        end if;
      end loop;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.refresh_daily_stock()
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_count int;
begin
  update products
     set stock_remaining = daily_stock,
         stock_reset_at  = now()
   where daily_stock is not null
     and status <> 'deleted'
     and (stock_reset_at is null
          or (stock_reset_at at time zone 'Asia/Kolkata')::date
             < (now() at time zone 'Asia/Kolkata')::date);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

drop function if exists public.stock_adjust_line(uuid, text, text, uuid, int);
drop function if exists public.stock_variant_for_line(uuid, text, text);

alter table public.order_items drop column if exists stock_variant_id;
alter table public.product_variants
  drop column if exists daily_stock,
  drop column if exists stock_remaining,
  drop column if exists stock_reset_at,
  drop column if exists low_stock_alert_at;
