-- 030: Menu control from the admin dashboard.
--   1. A public storage bucket for menu photos (staff upload, everyone can view).
--   2. A site setting, menu_source, that decides which menu the website shows:
--        "builtin"  = the menu written into the website code (default, nothing changes until someone switches)
--        "database" = the live menu managed in Admin > Menu
--   3. Managers may change that one setting (the Owner already can change any setting).
-- Safe to run more than once. Undo with supabase/rollbacks/030_rollback_menu_images_and_source.sql.

-- 1. Photos --------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('menu-images', 'menu-images', true)
on conflict (id) do update set public = true;

drop policy if exists "Public can view menu images" on storage.objects;
create policy "Public can view menu images" on storage.objects for select to anon, authenticated
  using (bucket_id = 'menu-images');

drop policy if exists "Menu staff can add menu images" on storage.objects;
create policy "Menu staff can add menu images" on storage.objects for insert to authenticated
  with check (bucket_id = 'menu-images' and (public.is_owner() or (select public.staff_roles()) @> array['manager']));

drop policy if exists "Menu staff can replace menu images" on storage.objects;
create policy "Menu staff can replace menu images" on storage.objects for update to authenticated
  using (bucket_id = 'menu-images' and (public.is_owner() or (select public.staff_roles()) @> array['manager']))
  with check (bucket_id = 'menu-images' and (public.is_owner() or (select public.staff_roles()) @> array['manager']));

drop policy if exists "Menu staff can remove menu images" on storage.objects;
create policy "Menu staff can remove menu images" on storage.objects for delete to authenticated
  using (bucket_id = 'menu-images' and (public.is_owner() or (select public.staff_roles()) @> array['manager']));

-- 2. Which menu the website shows ----------------------------------------------
insert into public.site_settings (key, value) values ('menu_source', '"builtin"')
on conflict (key) do nothing;

-- 3. Managers can switch it (and only it) ---------------------------------------
drop policy if exists "Manager can insert menu source" on public.site_settings;
create policy "Manager can insert menu source" on public.site_settings for insert to authenticated
  with check (key = 'menu_source' and (select public.staff_roles()) @> array['manager']);

drop policy if exists "Manager can update menu source" on public.site_settings;
create policy "Manager can update menu source" on public.site_settings for update to authenticated
  using (key = 'menu_source' and (select public.staff_roles()) @> array['manager'])
  with check (key = 'menu_source' and (select public.staff_roles()) @> array['manager']);
