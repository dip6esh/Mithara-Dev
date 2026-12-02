-- 026: live updates for refunds and credit notes
-- Screens now refresh by themselves when a return, refund or credit note changes. Returns already refresh
-- through order_returns (update 017); this also publishes order_refunds and credit_notes so a paid refund or a new
-- credit note shows up everywhere at once. Safe to run twice. It changes no data. The app still works without it
-- (it falls back to refreshing every 30-45 seconds and whenever the window comes back into view).
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['order_returns', 'order_refunds', 'credit_notes'] loop
      if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = t)
         and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
