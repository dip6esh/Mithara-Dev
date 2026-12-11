-- Mithara — 039: an order cancelled AFTER it was delivered says so
--
-- Before: cancelling a delivered order just showed "Cancelled", the same as an order cancelled while it was still
-- being cooked. Nothing remembered that the customer already had the food (the delivery time is cleared on cancel).
-- Now: order_cancellations.was_delivered is set when the order was already Delivered / Collected at the moment it
-- was cancelled, so the Orders screen can say "Cancelled after delivery". Older cancellations stay false (unknown).
-- Safe to run more than once. Needs migration 033. Rollback: supabase/rollbacks/039_rollback_cancelled_after_delivery.sql

alter table public.order_cancellations add column if not exists was_delivered boolean not null default false;

create or replace function public.cancel_order(
  p_order_id    uuid,
  p_reason      text,
  p_note        text    default null,
  p_food_made   boolean default false,
  p_refund_now  boolean default false,
  p_method      text    default null,
  p_reference   text    default null
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  o       public.orders%rowtype;
  v_paid  boolean;
  v_amt   numeric(12, 2) := 0;
  v_name  text;
  v_state text := 'none';
  v_was_delivered boolean;
begin
  if not public.has_staff_role('manager') then
    raise exception 'Only the Owner or a Manager can cancel orders.' using errcode = '42501';
  end if;
  if p_reason is null or p_reason not in
     ('customer_changed_mind', 'kitchen_cannot_make', 'out_of_stock', 'payment_problem', 'duplicate_order', 'other') then
    raise exception 'Please choose a reason for cancelling.';
  end if;

  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status = 'cancelled' then raise exception 'This order is already cancelled.'; end if;

  v_was_delivered := o.status = 'completed'; -- it had already been handed over or collected
  v_paid := o.payment_status = 'paid';
  if v_paid then v_amt := o.total_inr; end if;

  if p_refund_now then
    if not v_paid then raise exception 'Nothing was paid on this order, so there is nothing to refund.'; end if;
    if p_method is null or p_method not in ('cash', 'upi', 'bank_transfer', 'card') then
      raise exception 'Choose how the refund was paid.';
    end if;
    v_state := 'paid';
  elsif v_paid then
    v_state := 'pending';
  end if;

  v_name := public.acting_staff_name();

  -- Tells the stock trigger (010) not to give the food back to stock for this one cancellation.
  if coalesce(p_food_made, false) then
    perform set_config('mithara.skip_stock_return', '1', true);
  end if;

  update public.orders set status = 'cancelled', updated_at = now() where id = p_order_id;

  insert into public.order_cancellations as c (
    order_id, order_number, customer_name, reason, note, food_made, cancelled_by, cancelled_by_name, cancelled_at,
    amount_paid_inr, refund_status, refund_method, refund_reference, refund_paid_at, refund_paid_by, refund_paid_by_name, updated_at,
    was_delivered
  ) values (
    o.id, o.order_number, o.customer_name, p_reason, nullif(trim(coalesce(p_note, '')), ''), coalesce(p_food_made, false),
    auth.uid(), v_name, now(), v_amt, v_state,
    case when v_state = 'paid' then p_method end,
    case when v_state = 'paid' then nullif(trim(coalesce(p_reference, '')), '') end,
    case when v_state = 'paid' then now() end,
    case when v_state = 'paid' then auth.uid() end,
    case when v_state = 'paid' then v_name end,
    now(),
    v_was_delivered
  )
  on conflict (order_id) do update set
    reason = excluded.reason, note = excluded.note, food_made = excluded.food_made,
    cancelled_by = excluded.cancelled_by, cancelled_by_name = excluded.cancelled_by_name, cancelled_at = excluded.cancelled_at,
    amount_paid_inr = excluded.amount_paid_inr, refund_status = excluded.refund_status,
    refund_method = excluded.refund_method, refund_reference = excluded.refund_reference,
    refund_notes = null, refund_paid_at = excluded.refund_paid_at,
    refund_paid_by = excluded.refund_paid_by, refund_paid_by_name = excluded.refund_paid_by_name,
    was_delivered = excluded.was_delivered,
    updated_at = now();

  return jsonb_build_object('order_id', o.id, 'refund_status', v_state, 'amount_paid_inr', v_amt);
end;
$$;
revoke all on function public.cancel_order(uuid, text, text, boolean, boolean, text, text) from public, anon;
grant execute on function public.cancel_order(uuid, text, text, boolean, boolean, text, text) to authenticated;
