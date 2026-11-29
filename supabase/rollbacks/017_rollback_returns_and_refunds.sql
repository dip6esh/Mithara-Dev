-- ============================================================
-- Rollback for 017_returns_and_refunds.sql
-- Removes the return cases, refund records and credit notes, and the functions behind them.
-- WARNING: this deletes all refund / credit note records. Export them first if you need them.
-- Orders and invoices are not touched.
-- Run in: Supabase Dashboard → SQL Editor → New Query → Run
-- ============================================================

drop function if exists public.create_return_case(uuid, text, text, jsonb, numeric, text, text);
drop function if exists public.complete_return_refund(uuid, text, text, text);
drop function if exists public.cancel_return_case(uuid, text);
drop function if exists public.pay_return_refund(uuid, text, text, text);
drop function if exists public.issue_credit_note(uuid);
drop function if exists public.next_credit_note_number(boolean, timestamptz);
drop function if exists public.acting_staff_name();

drop table if exists public.credit_notes;
drop table if exists public.order_refunds;
drop table if exists public.order_return_items;
drop table if exists public.order_returns;
drop sequence if exists public.return_case_seq;

delete from public.invoice_counters where series in ('CN', 'TEST-CN');
