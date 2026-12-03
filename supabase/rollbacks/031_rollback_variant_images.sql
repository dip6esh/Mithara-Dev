-- Undo 031: variants go back to sharing the item's single photo. Variant photos saved in the database are lost
-- (the image files themselves stay in Storage > menu-images).
alter table public.product_variants drop column if exists image_alt;
alter table public.product_variants drop column if exists image_url;
