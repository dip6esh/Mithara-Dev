-- Mithara — 021: An order can only be handed over once the kitchen has marked it ready
-- Applies to every role (delivery, counter, manager, owner), every screen, and the exchange/replacement
-- flows. Moving an order from "received" to "handed over" is refused unless orders.kitchen_status = 'ready'.
-- Safe to run more than once. Needs migration 012 (kitchen_status).
--
-- Runs before the kitchen trigger (which clears kitchen_status on handover), so it still sees 'ready'.

create or replace function public.orders_require_ready_for_handover()
returns trigger language plpgsql as $$
begin
  if old.status = 'new'
     and new.status = 'completed'
     and old.kitchen_status is distinct from 'ready' then
    raise exception 'This order is not ready yet. The kitchen must mark it ready before it can be handed over.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_01_orders_require_ready on public.orders;
create trigger trg_01_orders_require_ready
  before update on public.orders
  for each row execute function public.orders_require_ready_for_handover();
