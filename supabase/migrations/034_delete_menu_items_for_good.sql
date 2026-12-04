-- Mithara — 034: delete menu items (and their photos) for good, and per-variant details
--
-- 1. delete_menu_item(): one safe call that removes a menu item, its price/variant rows, and tells the app which
--    photo files to remove from storage. Owner / Manager only. Past orders, invoices and reports are NOT touched
--    (order lines keep their own copy of the name and price; only the link to the product is cleared).
-- 2. purge_deleted_menu_items(): the same for items that were deleted the old (soft) way and are still in the table.
-- 3. menu_photos_in_use(): given photo addresses, says which ones another item or variant still uses, so a shared
--    photo is never removed from storage by mistake.
-- 4. Each variant gets its own details: quantity, weight, ingredients, allergens and allergen notes.
-- 5. No two live items can have the same name in the same category (fixes "uploaded twice = item twice").
--    If your menu already has such duplicates, step 5 is skipped with a notice; rename or delete the duplicates,
--    then run just that block again.
-- Safe to run more than once. Rollback: supabase/rollbacks/034_rollback_delete_menu_items_for_good.sql

-- 4. Variant details ---------------------------------------------------------------------------------
alter table public.product_variants add column if not exists quantity_label text;
alter table public.product_variants add column if not exists weight         text;
alter table public.product_variants add column if not exists ingredients    text[];
alter table public.product_variants add column if not exists allergens      text[];
alter table public.product_variants add column if not exists allergen_notes text;

-- 3. Which photos are still in use ---------------------------------------------------------------------
create or replace function public.menu_photos_in_use(p_urls text[])
returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct u), '{}'::text[])
    from unnest(coalesce(p_urls, '{}'::text[])) as u
   where exists (select 1 from public.products p where p.image_url = u)
      or exists (select 1 from public.product_variants v where v.image_url = u);
$$;
revoke all on function public.menu_photos_in_use(text[]) from public, anon;
grant execute on function public.menu_photos_in_use(text[]) to authenticated;

-- 1. Delete one item ---------------------------------------------------------------------------------
create or replace function public.delete_menu_item(p_product_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p          public.products%rowtype;
  v_urls     text[] := '{}'::text[];
  v_variants int    := 0;
begin
  if not public.has_staff_role('manager') then
    raise exception 'Only the Owner or a Manager can delete menu items.' using errcode = '42501';
  end if;

  select * into p from public.products where id = p_product_id for update;
  if not found then raise exception 'This item no longer exists.'; end if;

  -- Its price rows: the ones linked to it, plus same-name rows with no link, unless another live item of that
  -- name and category still uses them.
  with mine as (
    select pv.id
      from public.product_variants pv
     where pv.product_id = p.id
        or (
          lower(pv.category) = lower(p.category)
          and lower(btrim(pv.item_name)) = lower(btrim(p.name))
          and not exists (
            select 1 from public.products o
             where o.id <> p.id and o.status <> 'deleted'
               and lower(o.category) = lower(p.category)
               and lower(btrim(o.name)) = lower(btrim(p.name)))
        )
  ), gone as (
    delete from public.product_variants where id in (select id from mine) returning image_url
  )
  select count(*), coalesce(array_agg(image_url) filter (where image_url is not null), '{}'::text[])
    into v_variants, v_urls
    from gone;

  if p.image_url is not null then v_urls := v_urls || p.image_url; end if;

  delete from public.products where id = p.id;

  return jsonb_build_object('name', p.name, 'variants', v_variants, 'photos', to_jsonb(v_urls));
end;
$$;
revoke all on function public.delete_menu_item(uuid) from public, anon;
grant execute on function public.delete_menu_item(uuid) to authenticated;

-- 2. Clear out items deleted the old way ---------------------------------------------------------------
create or replace function public.purge_deleted_menu_items()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r      record;
  v_res  jsonb;
  v_urls text[] := '{}'::text[];
  v_n    int    := 0;
begin
  if not public.has_staff_role('manager') then
    raise exception 'Only the Owner or a Manager can delete menu items.' using errcode = '42501';
  end if;
  for r in select id from public.products where status = 'deleted' loop
    v_res  := public.delete_menu_item(r.id);
    v_urls := v_urls || array(select jsonb_array_elements_text(v_res -> 'photos'));
    v_n    := v_n + 1;
  end loop;
  return jsonb_build_object('items', v_n, 'photos', to_jsonb(v_urls));
end;
$$;
revoke all on function public.purge_deleted_menu_items() from public, anon;
grant execute on function public.purge_deleted_menu_items() to authenticated;

-- 5. One item per name ---------------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from public.products
     where status <> 'deleted'
     group by lower(category), lower(btrim(name))
    having count(*) > 1
  ) then
    raise notice 'Skipped the "one item per name" rule: some items share a name in the same category. Rename or delete the duplicates, then run this block again.';
  else
    create unique index if not exists products_one_per_name_idx
      on public.products (lower(category), lower(btrim(name)))
      where status <> 'deleted';
  end if;
end $$;
