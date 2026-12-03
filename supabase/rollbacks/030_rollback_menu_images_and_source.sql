-- Undo 030: the website goes back to the menu written in its code and menu photos stop being managed here.
-- Photos already uploaded are NOT deleted (Storage refuses to drop a bucket that still holds files); remove them
-- from Supabase > Storage > menu-images first if you also want the bucket gone.

delete from public.site_settings where key = 'menu_source';

drop policy if exists "Manager can insert menu source" on public.site_settings;
drop policy if exists "Manager can update menu source" on public.site_settings;

drop policy if exists "Menu staff can remove menu images" on storage.objects;
drop policy if exists "Menu staff can replace menu images" on storage.objects;
drop policy if exists "Menu staff can add menu images" on storage.objects;
drop policy if exists "Public can view menu images" on storage.objects;

-- Only succeeds when the bucket is empty; otherwise leave it in place.
do $$
begin
  delete from storage.buckets where id = 'menu-images';
exception when others then
  raise notice 'menu-images bucket not removed (it still holds files).';
end $$;
