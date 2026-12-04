-- ============================================================
-- Mithara: reset the MENU only (fresh start before handing over to the business owner)
--
-- WARNING: permanently deletes every menu item (Kunafa, Baklava, Gelato, all statuses including
-- hidden / draft / old "deleted" ones) and all their price / pack-size rows (variants, with their
-- per-variant details and photo links). The website menu pages will show "being refreshed" until the
-- owner adds items in Admin > Menu (or imports the menu CSV).
--
-- Untouched: orders, invoices, returns, customers and addresses, staff logins, the Owner login,
-- settings (tax, delivery, opening hours...), enquiries, subscribers.
-- (Old orders keep their own copy of the item name and price; only the link to the menu item is
--  cleared, so past orders and invoices still read correctly. If you also want to clear orders,
--  run reset_orders_fresh_start.sql.)
--
-- Photos: the photo FILES live in Supabase Storage and cannot be deleted from SQL (Supabase blocks
-- that). After running this, empty them by hand: Dashboard > Storage > menu-images > open each
-- folder, select all > Delete. See the check queries at the bottom.
--
-- Run in: Supabase Dashboard > SQL Editor > New query > Run
-- ============================================================

begin;

-- 1. Price / pack-size rows first (they can point at items)
delete from public.product_variants;

-- 2. The menu items themselves. order_items.product_id is "on delete set null", so past orders are safe.
delete from public.products;

-- 3. Stock warnings about those items ("running low", "out of stock") from the admin bell.
--    New-order notifications are NOT touched here.
delete from public.admin_notifications
 where kind in ('low_stock', 'out_of_stock');

commit;

-- Checks: all three should show 0 (and the bucket should be empty after you clear it by hand).
-- select count(*) as menu_items    from public.products;
-- select count(*) as price_rows    from public.product_variants;
-- select count(*) as photo_files   from storage.objects where bucket_id = 'menu-images';
