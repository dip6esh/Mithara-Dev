-- Undo 032: deleting an item goes back to only marking it deleted (its price rows and slug are left as they were).
-- Price rows removed by 032, and slugs renamed to "...-deleted-...", are NOT restored.
drop trigger if exists trg_products_on_delete on public.products;
drop function if exists public.trg_products_on_delete();
