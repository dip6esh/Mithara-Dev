drop function if exists public.place_order_once(uuid, jsonb, text, uuid, text, text);
drop function if exists public.create_staff_order_once(uuid, jsonb);
drop function if exists public.create_return_case_once(uuid, uuid, text, text, jsonb, numeric, text, text, text, boolean, boolean, jsonb);
drop table if exists public.request_keys;
