-- =============================================================================
-- assign_seats - seats several guests at once (a whole family / group) in one
-- transaction: either everybody gets the seat or nothing changes.
--
--   * p_seats - [{"guest_id", "table_id", "seat_number"}, ...], 1-200 items.
--   * Only free seats: a seat taken by a guest from outside the list rejects
--     the whole call (PT409 - somebody changed the plan meanwhile). Unlike
--     assign_seat there is no swapping - nobody is moved out silently.
--   * Guests from the list may already have seats - they move (their old
--     seats are freed first, so they can also swap among themselves).
--   * Same rules as assign_seat: ADMIN / EDITOR, SECURITY INVOKER (RLS of
--     guests and seating_tables applies), the same per-event lock as
--     assign_seat / save_seating_layout / import_seating_plan.
-- =============================================================================

create function public.assign_seats(p_event_id uuid, p_seats jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_guest_ids    uuid[];
  v_table_ids    uuid[];
  v_seat_numbers integer[];
  v_count        integer;
begin
  if not public.has_event_role(p_event_id, array['ADMIN', 'EDITOR']::public.event_role[]) then
    raise exception 'Brak uprawnień do planu sali.' using errcode = 'PT403';
  end if;

  if p_seats is null or jsonb_typeof(p_seats) <> 'array'
     or jsonb_array_length(p_seats) = 0 or jsonb_array_length(p_seats) > 200 then
    raise exception 'Nieprawidłowa lista miejsc.' using errcode = '22023';
  end if;

  select
    array_agg((item ->> 'guest_id')::uuid),
    array_agg((item ->> 'table_id')::uuid),
    array_agg((item ->> 'seat_number')::integer)
  into v_guest_ids, v_table_ids, v_seat_numbers
  from jsonb_array_elements(p_seats) as item;

  v_count := cardinality(v_guest_ids);

  if array_position(v_guest_ids, null) is not null
     or array_position(v_table_ids, null) is not null
     or array_position(v_seat_numbers, null) is not null then
    raise exception 'Nieprawidłowa lista miejsc.' using errcode = '22023';
  end if;

  -- each guest once, each seat once
  if (select count(distinct g) from unnest(v_guest_ids) as g) <> v_count
     or (select count(distinct (t, s)) from unnest(v_table_ids, v_seat_numbers) as x(t, s)) <> v_count then
    raise exception 'Gość lub miejsce powtarza się na liście.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('seating:' || p_event_id::text, 0));

  if (select count(*) from public.guests g where g.event_id = p_event_id and g.id = any (v_guest_ids)) <> v_count then
    raise exception 'Nie znaleziono gościa.' using errcode = 'PT404';
  end if;

  if exists (
    select 1
    from unnest(v_table_ids) as x(table_id)
    where not exists (
      select 1 from public.seating_tables t where t.id = x.table_id and t.event_id = p_event_id
    )
  ) then
    raise exception 'Nie znaleziono stołu.' using errcode = 'PT404';
  end if;

  if exists (
    select 1
    from unnest(v_table_ids, v_seat_numbers) as x(table_id, seat_number)
    join public.seating_tables t on t.id = x.table_id
    where x.seat_number < 1 or x.seat_number > t.capacity
  ) then
    raise exception 'Nieprawidłowy numer miejsca.' using errcode = '22023';
  end if;

  if exists (
    select 1
    from unnest(v_table_ids, v_seat_numbers) as x(table_id, seat_number)
    join public.guests g on g.table_id = x.table_id and g.seat_number = x.seat_number
    where g.id <> all (v_guest_ids)
  ) then
    raise exception 'Któreś z miejsc jest już zajęte.' using errcode = 'PT409';
  end if;

  -- free the old seats first - (table_id, seat_number) is unique
  update public.guests g set table_id = null where g.id = any (v_guest_ids) and g.table_id is not null;

  update public.guests g
  set table_id    = x.table_id,
      seat_number = x.seat_number
  from unnest(v_guest_ids, v_table_ids, v_seat_numbers) as x(guest_id, table_id, seat_number)
  where g.id = x.guest_id;
end;
$$;

revoke execute on function public.assign_seats(uuid, jsonb) from public, anon;
grant  execute on function public.assign_seats(uuid, jsonb) to authenticated;
