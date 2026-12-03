-- 031: A photo for each variant (pack size) of a menu item.
-- Any item can have any number of variants; each has its own price (already) and now its own optional photo.
-- A variant with no photo simply shows the item's main photo. Safe to run more than once.
-- Undo with supabase/rollbacks/031_rollback_variant_images.sql.

alter table public.product_variants add column if not exists image_url text;
alter table public.product_variants add column if not exists image_alt text;
