-- =============================================================================
-- Seating plan import (restoring a JSON backup from the editor).
--
-- Replaces the whole plan of the event in one transaction: all seats are
-- freed, tables and landmarks are recreated from the file (new ids), the room
-- size is overwritten and the seats from the file are assigned again.
--
--   p_room       { width, height }
--   p_tables     [{ id, name, shape, capacity, x, y, rotation, seat_config }]
--                id = the table's id in the file (any text key)
--   p_landmarks  [{ label, x, y, width, height, rotation }]   (order kept)
--   p_seats      [{ table_id, seat_number, guest_id }]        table_id = file key
--
-- Seats are skipped (counted in "skipped"), not errors, when the guest is not
-- in this event (deleted since the backup, or a file from another event - the
-- panel then sends no seats at all), the table key is unknown, the seat number
-- is out of range, or the seat / guest was already used by an earlier entry.
-- The published flag stays as it is.
--
-- SECURITY INVOKER like save_seating_layout(): ADMIN and EDITOR (RLS on
-- seating_* and guests). Limits as in save_seating_layout(); the rest
-- (names, shapes, capacity, room size) is enforced by the table constraints.
-- =============================================================================

create function public.import_seating_plan(
  p_event_id  uuid,
  p_room      jsonb,
  p_tables    jsonb,
  p_landmarks jsonb,
  p_seats     jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_table     jsonb;
  v_seat      jsonb;
  v_id        uuid;
  v_table_ids jsonb := '{}'::jsonb;
  v_capacity  integer;
  v_guest_id  uuid;
  v_seat_no   integer;
  v_seated    integer := 0;
  v_skipped   integer := 0;
begin
  if p_event_id is null
     or not public.has_event_role(p_event_id, array['ADMIN', 'EDITOR']::public.event_role[]) then
    raise exception 'Brak uprawnień do planu sali.' using errcode = 'PT403';
  end if;

  if jsonb_typeof(p_room) is distinct from 'object'
     or jsonb_typeof(p_tables) is distinct from 'array'
     or jsonb_typeof(p_landmarks) is distinct from 'array'
     or jsonb_typeof(p_seats) is distinct from 'array' then
    raise exception 'Nieprawidłowe dane planu.' using errcode = '22023';
  end if;

  if jsonb_array_length(p_tables) > 100 then
    raise exception 'Plan może mieć najwyżej 100 stołów.' using errcode = '22023';
  end if;

  if jsonb_array_length(p_landmarks) > 30 then
    raise exception 'Plan może mieć najwyżej 30 elementów tła.' using errcode = '22023';
  end if;

  if jsonb_array_length(p_seats) > 6000 then
    raise exception 'Za dużo miejsc w pliku.' using errcode = '22023';
  end if;

  -- same lock as save_seating_layout / assign_seat
  perform pg_advisory_xact_lock(hashtextextended('seating:' || p_event_id::text, 0));

  -- free all seats, drop the old layout
  update public.guests g
  set table_id = null, seat_number = null
  where g.event_id = p_event_id
    and g.table_id is not null;

  delete from public.seating_tables t where t.event_id = p_event_id;
  delete from public.seating_landmarks l where l.event_id = p_event_id;

  -- room
  insert into public.seating_rooms (event_id, width, height)
  values (p_event_id, (p_room ->> 'width')::integer, (p_room ->> 'height')::integer)
  on conflict (event_id) do update
  set width = excluded.width, height = excluded.height;

  -- tables
  for v_table in select * from jsonb_array_elements(p_tables)
  loop
    if coalesce(v_table ->> 'id', '') = '' or v_table_ids ? (v_table ->> 'id') then
      raise exception 'Nieprawidłowy identyfikator stołu w pliku.' using errcode = '22023';
    end if;

    insert into public.seating_tables (event_id, name, shape, capacity, x, y, rotation, seat_config)
    values (
      p_event_id,
      btrim(v_table ->> 'name'),
      (v_table ->> 'shape')::public.seating_table_shape,
      (v_table ->> 'capacity')::integer,
      (v_table ->> 'x')::numeric,
      (v_table ->> 'y')::numeric,
      coalesce((v_table ->> 'rotation')::numeric, 0),
      case when jsonb_typeof(v_table -> 'seat_config') = 'object' then v_table -> 'seat_config' else '{}'::jsonb end
    )
    returning id into v_id;

    v_table_ids := v_table_ids || jsonb_build_object(
      v_table ->> 'id',
      jsonb_build_object('id', v_id, 'capacity', (v_table ->> 'capacity')::integer)
    );
  end loop;

  -- landmarks
  insert into public.seating_landmarks (event_id, label, x, y, width, height, rotation, position)
  select
    p_event_id,
    btrim(e.value ->> 'label'),
    (e.value ->> 'x')::numeric,
    (e.value ->> 'y')::numeric,
    (e.value ->> 'width')::numeric,
    (e.value ->> 'height')::numeric,
    coalesce((e.value ->> 'rotation')::numeric, 0),
    (e.ordinality - 1)::integer
  from jsonb_array_elements(p_landmarks) with ordinality as e (value, ordinality);

  -- seats
  for v_seat in select * from jsonb_array_elements(p_seats)
  loop
    v_id := null;
    v_guest_id := null;
    v_seat_no := null;

    if jsonb_typeof(v_seat) = 'object' and v_table_ids ? (v_seat ->> 'table_id') then
      v_id := (v_table_ids -> (v_seat ->> 'table_id') ->> 'id')::uuid;
      v_capacity := (v_table_ids -> (v_seat ->> 'table_id') ->> 'capacity')::integer;
    end if;

    if v_seat ->> 'seat_number' ~ '^[0-9]{1,4}$' then
      v_seat_no := (v_seat ->> 'seat_number')::integer;
    end if;

    if v_seat ->> 'guest_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_guest_id := (v_seat ->> 'guest_id')::uuid;
    end if;

    if v_id is null or v_guest_id is null or v_seat_no is null
       or v_seat_no < 1 or v_seat_no > v_capacity
       or exists (select 1 from public.guests g where g.table_id = v_id and g.seat_number = v_seat_no) then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    update public.guests g
    set table_id = v_id, seat_number = v_seat_no
    where g.id = v_guest_id
      and g.event_id = p_event_id
      and g.table_id is null
    returning g.id into v_guest_id;

    if found then
      v_seated := v_seated + 1;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  return jsonb_build_object('seated', v_seated, 'skipped', v_skipped);
end;
$$;

revoke execute on function public.import_seating_plan(uuid, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant  execute on function public.import_seating_plan(uuid, jsonb, jsonb, jsonb, jsonb) to authenticated;
