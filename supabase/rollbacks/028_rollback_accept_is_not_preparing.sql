-- Rollback for 028_accept_is_not_preparing.sql
-- Puts back the 027 behaviour: accepting = moving the order to Preparing with a time.
-- Put the app back to the version before this change too (zip number 35).

create or replace function public.orders_accept_times()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status <> 'new' then
    return new;
  end if;

  if new.kitchen_status = 'preparing' and old.kitchen_status is distinct from 'preparing'
     and old.kitchen_status is distinct from 'ready' then
    new.accepted_at := now();
    new.ready_by := case when new.prep_minutes is null then null else now() + make_interval(mins => new.prep_minutes) end;
  elsif new.kitchen_status = 'preparing' and new.prep_minutes is distinct from old.prep_minutes then
    new.ready_by := case when new.prep_minutes is null then null else now() + make_interval(mins => new.prep_minutes) end;
  elsif new.kitchen_status is null or new.kitchen_status = 'new' then
    new.accepted_at := null;
    new.prep_minutes := null;
    new.ready_by := null;
  end if;
  return new;
end;
$$;
