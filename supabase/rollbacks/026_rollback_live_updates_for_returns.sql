-- Undo 026: stop publishing refunds and credit notes to realtime. order_returns stays published (it came from 017).
do $$
declare t text;
begin
  foreach t in array array['order_refunds', 'credit_notes'] loop
    if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime drop table public.%I', t);
    end if;
  end loop;
end $$;
