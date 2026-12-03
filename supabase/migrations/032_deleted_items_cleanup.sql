-- 032: Deleting a menu item in Admin > Menu really removes it from ordering.
--
-- Admin "Delete" is a soft delete: the products row stays (status = 'deleted') so past records keep their names.
-- That left two problems:
--   1. The item's price rows (product_variants) stayed behind: they still showed in Admin > Menu > Prices and the
--      checkout still accepted them if someone had the item in their cart.
--   2. The deleted row kept its web name (slug), so a new item or a CSV import using the same slug failed with
--      a "duplicate key" error.
-- From now on, deleting an item removes its price rows and frees its slug. The block at the bottom does the same
-- once for items that were already deleted. Safe to run more than once.
-- Undo with supabase/rollbacks/032_rollback_deleted_items_cleanup.sql (price rows already removed cannot be brought back).

create or replace function public.trg_products_on_delete()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.slug := old.slug || '-deleted-' || to_char(clock_timestamp(), 'YYMMDDHH24MISSMS');

  -- Leave the prices alone if another live item of the same name and category still uses them.
  delete from public.product_variants pv
   where lower(pv.category) = lower(old.category)
     and lower(btrim(pv.item_name)) = lower(btrim(old.name))
     and not exists (
       select 1 from public.products o
        where o.id <> old.id
          and o.status <> 'deleted'
          and o.category = old.category
          and lower(btrim(o.name)) = lower(btrim(old.name)));
  return new;
end
$$;

drop trigger if exists trg_products_on_delete on public.products;
create trigger trg_products_on_delete
  before update of status on public.products
  for each row
  when (new.status = 'deleted' and old.status is distinct from 'deleted')
  execute function public.trg_products_on_delete();

-- One-time cleanup of items that were deleted before this migration -----------------------------------
delete from public.product_variants pv
 using public.products p
 where p.status = 'deleted'
   and lower(pv.category) = lower(p.category)
   and lower(btrim(pv.item_name)) = lower(btrim(p.name))
   and not exists (
     select 1 from public.products o
      where o.status <> 'deleted'
        and o.category = p.category
        and lower(btrim(o.name)) = lower(btrim(p.name)));

update public.products
   set slug = slug || '-deleted-' || substr(id::text, 1, 8)
 where status = 'deleted'
   and slug not like '%-deleted-%';
