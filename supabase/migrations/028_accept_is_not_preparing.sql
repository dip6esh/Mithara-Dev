-- Mithara — 028: Accepting an order is NOT the same as starting to prepare it
-- Flow:  New (not accepted)  ->  kitchen accepts + enters a time (order STAYS in the kitchen's New tab, accepted)
--        ->  kitchen taps "Start preparing" when they really begin  ->  Preparing  ->  Ready.
-- Accepting now only sets prep_minutes (the app sends no kitchen_status); this trigger stamps the rest:
--   accepted_at  set the first time a time is entered; stays when the order moves between New / Preparing / Ready
--   ready_by     entered time + now; recalculated whenever the time is changed
-- Safe to run more than once. Needs migration 027. Replaces the trigger function from 027.

create or replace function public.orders_accept_times()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status <> 'new' then
    return new; -- handed over / cancelled / awaiting payment: nothing to do
  end if;

  if new.prep_minutes is not null and old.accepted_at is null then
    -- Just accepted: a time was entered on an order that was not accepted yet.
    new.accepted_at := now();
    new.ready_by := now() + make_interval(mins => new.prep_minutes);
  elsif new.prep_minutes is not null and new.prep_minutes is distinct from old.prep_minutes then
    -- The kitchen changed the time: it counts from now.
    new.ready_by := now() + make_interval(mins => new.prep_minutes);
  elsif new.prep_minutes is null and old.prep_minutes is not null then
    -- Time removed: the order is not accepted any more.
    new.accepted_at := null;
    new.ready_by := null;
  end if;
  return new;
end;
$$;

-- The trigger itself (from 027) already calls this function by name; nothing else to do.
