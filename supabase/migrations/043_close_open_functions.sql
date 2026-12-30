-- 043: two internal functions could be called by anyone holding the public key. Safe to run twice.
-- The order triggers and functions that use them run as the database owner, so they keep working.
-- Rollback (not recommended): grant execute on these two functions to anon, authenticated.

-- Changes stock numbers, and never checked who was asking.
revoke execute on function public.stock_adjust_line(uuid, text, text, uuid, integer) from public, anon, authenticated;

-- Its staff check lets "not signed in" through (meant for the SQL editor).
revoke execute on function public.issue_missing_invoices() from public, anon;
grant execute on function public.issue_missing_invoices() to authenticated;

notify pgrst, 'reload schema';
