-- Undo 034. The new variant detail columns are left in place (dropping them would delete what you typed);
-- nothing reads them once the app is rolled back.
drop index if exists public.products_one_per_name_idx;
drop function if exists public.purge_deleted_menu_items();
drop function if exists public.delete_menu_item(uuid);
drop function if exists public.menu_photos_in_use(text[]);
