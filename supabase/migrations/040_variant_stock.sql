-- ============================================================
-- Mithara — 040: Stock is kept per pack size (variant), not per item
--
-- Before: one "daily stock" number per menu item was shared by all its pack sizes (6 pc, 12 pc ...).
-- Now:    every variant has its own daily stock, its own remaining count and its own low-stock alert.
--         An item with a single price is simply one variant, so it works the same way.
--
--   • Placing an order takes stock from the variant that was ordered, and is refused with a clear message
--     ("only 3 of "Kunafa" (6 pc) left today") when that variant has less left. Nothing is saved then.
--   • Cancelling an order gives stock back to that same variant (same-day only, and not when staff tick
--     "food already made"); un-cancelling takes it again. Exactly the rules of 010 / 033, per variant.
--   • Stock refills to each variant's daily limit every day at midnight IST.
--   • Low-stock / out-of-stock notifications now come from the variant, named like "Kunafa (6 pc)".
--
-- WHAT HAPPENS TO TODAY'S NUMBERS (one time, when this runs)
--   Every variant of an item that had a daily stock is given that item's old limit, remaining count and alert
--   number. Previously all sizes shared it, so now each size can sell up to the old number. Open Menu and set the
--   limit you want for each size.
--
-- SAFE TO RUN ON A LIVE DATABASE
--   • Only columns are added (nothing is dropped or retyped). The old item-level numbers are kept as they are,
--     and are still used for an old item that has no variants at all.
--   • Running it twice does nothing the second time (the one-time copy only happens when the columns are first added).
--   • place_order is NOT changed: the stock trigger works out the variant from the order line's name + pack size.
--   Rollback: supabase/rollbacks/040_rollback_variant_stock.sql
--
-- Run in: Supabase Dashboard → SQL Editor → New Query → Run
-- ============================================================

-- 1. Columns -------------------------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'product_variants' and column_name = 'daily_stock'
  ) then
    alter table public.product_variants
      add column daily_stock int check (daily_stock is null or daily_stock >= 0),
      add column stock_remaining int,
      add column stock_reset_at timestamptz,
      add column low_stock_alert_at int check (low_stock_alert_at is null or low_stock_alert_at >= 0);

    -- One-time copy: each variant starts from its item's old numbers (see the note above).
    -- (The item-level alert column only exists when migration 009 was run, so it is read only if it is there.)
    execute format($f$
      update public.product_variants v
         set daily_stock        = p.daily_stock,
             stock_remaining    = coalesce(p.stock_remaining, p.daily_stock),
             stock_reset_at     = p.stock_reset_at,
             low_stock_alert_at = %s
        from public.products p
       where p.daily_stock is not null
         and p.status <> 'deleted'
         and (
           v.product_id = p.id
           or (v.product_id is null
               and lower(btrim(v.item_name)) = lower(btrim(p.name))
               and lower(btrim(v.category)) = lower(btrim(p.category)))
         )
    $f$,
    case when exists (select 1 from information_schema.columns
                       where table_schema = 'public' and table_name = 'products' and column_name = 'low_stock_alert_at')
         then 'case when p.low_stock_alert_at is not null and p.low_stock_alert_at <= p.daily_stock then p.low_stock_alert_at end'
         else 'null' end);
  end if;
end $$;

-- The variant an order line took stock from, so a cancellation gives it back to the right one.
alter table public.order_items
  add column if not exists stock_variant_id uuid references public.product_variants(id) on delete set null;

-- 2. Which variant does an order line belong to? -----------------------------------------------------------
-- By the item and the pack-size name on the line ("6 pc"). A line with no pack size belongs to the item's
-- single / "std" variant.
create or replace function public.stock_variant_for_line(p_product_id uuid, p_name text, p_variant text)
returns uuid
language sql stable security definer set search_path = public as $$
  with cands as (
    select pv.id, pv.variant_id, pv.label, pv.is_available, count(*) over () as n
      from product_variants pv
     where pv.product_id = p_product_id
        or (pv.product_id is null and lower(btrim(pv.item_name)) = lower(btrim(p_name)))
  )
  select id
    from cands
   where lower(btrim(coalesce(label, ''))) = lower(btrim(coalesce(p_variant, '')))
      or lower(variant_id) = lower(btrim(coalesce(p_variant, '')))
      or (btrim(coalesce(p_variant, '')) = '' and (variant_id = 'std' or n = 1))
   order by (lower(btrim(coalesce(label, ''))) = lower(btrim(coalesce(p_variant, '')))) desc, is_available desc
   limit 1;
$$;

-- 3. Taking stock when an order line is saved ---------------------------------------------------------------
create or replace function public.trg_order_item_take_stock()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_pid     uuid;
  v_vid     uuid;
  v_p       record;
  v_v       record;
  v_new_day boolean;
  v_left    int;
  v_name    text;
begin
  v_pid := coalesce(new.product_id, public.stock_product_for_name(new.name));
  if v_pid is null then
    return new;                          -- not a tracked menu item
  end if;

  v_vid := public.stock_variant_for_line(v_pid, new.name, new.variant);

  -- A. The pack size has its own stock: use that.
  if v_vid is not null then
    -- Lock the variant so two customers ordering at once cannot both take the last portion.
    select id, item_name, label, variant_id, daily_stock, stock_remaining, stock_reset_at
      into v_v
      from product_variants
     where id = v_vid
     for update;
    new.stock_variant_id := v_vid;
    if new.product_id is null then
      new.product_id := v_pid;
    end if;
    if v_v.daily_stock is null then
      return new;                        -- this size is unlimited
    end if;

    v_new_day := v_v.stock_reset_at is null
              or (v_v.stock_reset_at at time zone 'Asia/Kolkata')::date
                 < (now() at time zone 'Asia/Kolkata')::date;
    v_left := case when v_new_day then v_v.daily_stock
                   else coalesce(v_v.stock_remaining, v_v.daily_stock) end;
    v_name := case when coalesce(btrim(v_v.label), '') = '' or v_v.variant_id = 'std'
                   then v_v.item_name
                   else v_v.item_name || ' (' || btrim(v_v.label) || ')' end;

    if new.qty > v_left then
      if v_left <= 0 then
        raise exception 'Sorry, "%" is sold out for today.', v_name using errcode = 'P0001';
      end if;
      raise exception 'Sorry, only % of "%" left today. Please lower the quantity.', v_left, v_name
        using errcode = 'P0001';
    end if;

    update product_variants
       set stock_remaining = v_left - new.qty,
           stock_reset_at  = case when v_new_day then now() else stock_reset_at end
     where id = v_vid;
    return new;
  end if;

  -- B. An old item with no variants at all: the item's own stock, exactly as before (migration 010).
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
    new.product_id := v_pid;
  end if;
  return new;
end;
$$;

-- 4. Giving stock back / taking it again, to the right variant ------------------------------------------------
-- p_delta > 0 gives portions back, < 0 takes them. Stays between 0 and the daily limit.
create or replace function public.stock_adjust_line(
  p_product_id uuid, p_name text, p_variant text, p_stock_variant_id uuid, p_delta int
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_pid uuid;
  v_vid uuid;
begin
  v_pid := coalesce(p_product_id, public.stock_product_for_name(p_name));
  v_vid := p_stock_variant_id;
  if v_vid is null and v_pid is not null then
    v_vid := public.stock_variant_for_line(v_pid, p_name, p_variant);
  end if;

  if v_vid is not null then
    update product_variants
       set stock_remaining = greatest(0, least(daily_stock, coalesce(stock_remaining, daily_stock) + p_delta))
     where id = v_vid and daily_stock is not null;
    return;
  end if;

  if v_pid is not null then
    update products
       set stock_remaining = greatest(0, least(daily_stock, coalesce(stock_remaining, daily_stock) + p_delta))
     where id = v_pid and daily_stock is not null;
  end if;
end;
$$;

create or replace function public.trg_order_stock_on_status()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  -- Yesterday's orders never touch today's stock.
  if (new.created_at at time zone 'Asia/Kolkata')::date
     <> (now() at time zone 'Asia/Kolkata')::date then
    return new;
  end if;

  if old.status is distinct from 'cancelled' and new.status = 'cancelled' then
    -- "Food already made": the dishes exist but cannot be sold again, so they stay out of stock.
    if coalesce(current_setting('mithara.skip_stock_return', true), '') <> '1' then
      for r in select product_id, name, variant, qty, stock_variant_id from order_items where order_id = new.id loop
        perform public.stock_adjust_line(r.product_id, r.name, r.variant, r.stock_variant_id, r.qty);
      end loop;
    end if;
  elsif old.status = 'cancelled' and new.status is distinct from 'cancelled' then
    -- Restoring: take the stock out again, unless it was never given back ("food already made"),
    -- otherwise the same dishes would be counted out of stock twice.
    if not exists (select 1 from public.order_cancellations where order_id = new.id and food_made) then
      for r in select product_id, name, variant, qty, stock_variant_id from order_items where order_id = new.id loop
        perform public.stock_adjust_line(r.product_id, r.name, r.variant, r.stock_variant_id, -r.qty);
      end loop;
    end if;
  end if;
  return new;
end;
$$;

-- 5. Daily refill (midnight IST) ---------------------------------------------------------------------------
create or replace function public.refresh_daily_stock()
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_count  int;
  v_count2 int;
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

  update product_variants
     set stock_remaining = daily_stock,
         stock_reset_at  = now()
   where daily_stock is not null
     and (stock_reset_at is null
          or (stock_reset_at at time zone 'Asia/Kolkata')::date
             < (now() at time zone 'Asia/Kolkata')::date);
  get diagnostics v_count2 = row_count;

  return v_count + v_count2;
end;
$$;

revoke all on function public.refresh_daily_stock() from public, anon;
grant execute on function public.refresh_daily_stock() to authenticated;

-- 6. Low / out of stock notifications, from the variant -------------------------------------------------------
create or replace function public.trg_notify_variant_stock()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_status text;
  v_label  text;
  v_old    text;
  v_new    text;
  v_left   int;
begin
  select status into v_status from products where id = new.product_id;
  v_label := new.item_name
             || case when coalesce(btrim(new.label), '') = '' or new.variant_id = 'std'
                     then '' else ' (' || btrim(new.label) || ')' end;

  v_old := public.stock_alert_level(coalesce(v_status, 'active'), old.daily_stock, old.stock_remaining, old.low_stock_alert_at);
  v_new := public.stock_alert_level(coalesce(v_status, 'active'), new.daily_stock, new.stock_remaining, new.low_stock_alert_at);

  -- Only when it gets worse: nothing -> low, nothing -> out, low -> out.
  if v_new is null or v_new is not distinct from v_old then return new; end if;
  if v_new = 'low' and v_old = 'out' then return new; end if;

  v_left := greatest(0, coalesce(new.stock_remaining, new.daily_stock));
  if v_new = 'out' then
    perform public.notify_admin('out_of_stock', v_label || ' is out of stock',
      'Sold out for today. Restock it in Menu Control.', coalesce(new.product_id, new.id));
  else
    perform public.notify_admin('low_stock', v_label || ' is running low',
      v_left::text || ' left today (alert set at ' || new.low_stock_alert_at::text || ').', coalesce(new.product_id, new.id));
  end if;
  return new;
end;
$$;

drop trigger if exists trg_variants_notify_stock on public.product_variants;
create trigger trg_variants_notify_stock
  after update of stock_remaining, daily_stock, low_stock_alert_at on public.product_variants
  for each row execute function public.trg_notify_variant_stock();
