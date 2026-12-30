-- Rollback of 043. Not recommended: re-opens two internal functions to the public key.
grant execute on function public.stock_adjust_line(uuid, text, text, uuid, integer) to public, anon, authenticated;
grant execute on function public.issue_missing_invoices() to public, anon;
notify pgrst, 'reload schema';
