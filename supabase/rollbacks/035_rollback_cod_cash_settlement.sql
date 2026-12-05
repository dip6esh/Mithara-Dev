-- Undo 035: remove COD cash settlement. Deletes the recorded collections and settlements (the orders themselves,
-- their payments and the refund settle-up from update 018 are not touched).
do $$
declare t text;
begin
  foreach t in array array['cod_collections', 'cod_settlements'] loop
    if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime drop table public.%I', t);
    end if;
  end loop;
end $$;

drop trigger if exists trg_04_orders_cod_collection on public.orders;
drop function if exists public.cod_track_collection();
drop function if exists public.settle_delivery_account(uuid, numeric, text);
drop function if exists public.cod_balances();
drop function if exists public.my_cod_balance();
drop function if exists public.set_cod_upi_destination(uuid, text);
drop table if exists public.cod_collections;
drop table if exists public.cod_settlements;
